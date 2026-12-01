/**
 * The funread-web production server (B-side admin console + optional C-side Web gateway).
 *
 * It handles up to three things on a single port (:8811):
 *   - reverse-proxies /api/** and /healthz to funread-api
 *   - serves the B-side Vite build output under /admin (and /admin-assets/*)
 *   - optionally serves funread-client's Flutter Web build output at / when `clientRoot` is configured
 *
 * Node standard library only: no express, no http-proxy.
 */

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import zlib from "node:zlib";

import { PROXY_PREFIXES } from "./config.js";

/** Base paths the B-side SPA owns. When `clientRoot` is unset, `/` redirects to the first one. */
export const APP_BASES = ["/admin"];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".bin": "application/octet-stream",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const COMPRESSIBLE_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
  ".wasm",
  ".webmanifest",
  ".txt",
  ".map",
]);

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function isProxyPath(pathname) {
  return PROXY_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function send(response, status, body, headers = {}) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "text/plain; charset=utf-8",
    ...headers,
  });
  response.end(body);
}

function proxy(request, response, backend) {
  const target = new URL(backend);
  const headers = { ...request.headers };
  // Rewrite Host to the backend's, and record the original for the backend's benefit.
  headers.host = target.host;
  headers["x-forwarded-host"] = request.headers.host ?? "";
  headers["x-forwarded-proto"] = request.headers["x-forwarded-proto"] || "http";

  const upstream = (target.protocol === "https:" ? https : http).request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === "https:" ? 443 : 80),
      method: request.method,
      path: request.url,
      headers,
      timeout: 60_000,
    },
    (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    },
  );

  upstream.on("timeout", () => {
    if (!upstream.destroyed) upstream.destroy(new Error("upstream timeout"));
    if (!response.destroyed && !response.writableEnded && !response.headersSent) {
      send(response, 504, `backend ${backend} timed out\n`);
    }
  });

  // 客户端提前断开时立刻销毁上游连接，避免慢搜索/长查询在后端继续空跑
  const abortUpstream = () => {
    if (!upstream.destroyed) upstream.destroy();
  };
  request.on("aborted", abortUpstream);
  response.on("close", () => {
    if (!response.writableEnded) abortUpstream();
  });

  upstream.on("error", (error) => {
    if (response.destroyed || response.writableEnded) return;
    if (response.headersSent) {
      response.destroy();
      return;
    }
    send(response, 502, `backend ${backend} unreachable: ${error.message}\n`);
  });

  request.pipe(upstream);
}

function resolveStatic(root, pathname) {
  // Reject anything that escapes the root after normalisation, including the
  // encoded forms -- decodeURIComponent happens before this check.
  const relative = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const candidate = path.join(root, relative);
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  // 必须带路径分隔符校验，避免同前缀兄弟目录（如 /dist-secret）绕过
  if (
    resolvedCandidate !== resolvedRoot &&
    !resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    return null;
  }
  return resolvedCandidate;
}

function selectEncoding(request, extension, size) {
  if (size < 256 || !COMPRESSIBLE_EXTENSIONS.has(extension)) return null;
  const accept = String(request.headers["accept-encoding"] || "").toLowerCase();
  if (/\bbr\b/.test(accept)) return "br";
  if (/\bgzip\b/.test(accept)) return "gzip";
  return null;
}

function makeEtag(stats) {
  return `W/"${stats.size.toString(16)}-${Math.trunc(stats.mtimeMs).toString(16)}"`;
}

function serveFile(request, response, filePath, stats, { immutable = false } = {}) {
  const extension = path.extname(filePath).toLowerCase();
  const etag = makeEtag(stats);
  const cacheControl = immutable ? "public, max-age=31536000, immutable" : "no-cache";
  const baseHeaders = {
    ...SECURITY_HEADERS,
    "Content-Type": MIME_TYPES[extension] ?? "application/octet-stream",
    "Cache-Control": cacheControl,
    ETag: etag,
    Vary: "Accept-Encoding",
  };

  if (request.headers["if-none-match"] === etag) {
    response.writeHead(304, baseHeaders);
    response.end();
    return;
  }

  const encoding = selectEncoding(request, extension, stats.size);
  const headers = encoding
    ? { ...baseHeaders, "Content-Encoding": encoding }
    : { ...baseHeaders, "Content-Length": String(stats.size) };

  if (request.method === "HEAD") {
    response.writeHead(200, headers);
    response.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on("open", () => {
    response.writeHead(200, headers);
    if (encoding === "br") {
      stream.pipe(zlib.createBrotliCompress()).pipe(response);
    } else if (encoding === "gzip") {
      stream.pipe(zlib.createGzip()).pipe(response);
    } else {
      stream.pipe(response);
    }
  });
  stream.on("error", () => {
    if (!response.headersSent) send(response, 404, "not found\n");
    else response.destroy();
  });
}

function safeStat(filePath) {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

function isImmutableAdminAsset(pathname) {
  return pathname.startsWith("/admin-assets/") || pathname.startsWith("/assets/");
}

function hasFileExtension(pathname) {
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return Boolean(last && path.extname(last));
}

/**
 * @param {{root: string, backend: string, clientRoot?: string | null}} options
 */
export function createRequestHandler({ root, backend, clientRoot = null }) {
  const indexPath = path.join(root, "index.html");
  const clientIndexPath = clientRoot ? path.join(clientRoot, "index.html") : null;

  return function handle(request, response) {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    } catch {
      send(response, 400, "bad request\n");
      return;
    }

    // 1. Backend paths. Checked first so no SPA fallback can ever shadow them.
    if (isProxyPath(pathname)) {
      proxy(request, response, backend);
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      send(response, 405, "method not allowed\n", { Allow: "GET, HEAD" });
      return;
    }

    // 2. The service's own liveness, distinct from the backend's /healthz.
    if (pathname === "/readyz") {
      const adminReady = fs.existsSync(indexPath);
      const clientReady = !clientIndexPath || fs.existsSync(clientIndexPath);
      const ready = adminReady && clientReady;
      send(response, ready ? 200 : 503, ready ? "ok\n" : "build output missing\n");
      return;
    }

    // 3. B-side /admin routes ALWAYS go to the admin SPA (even when clientRoot is configured).
    const base = APP_BASES.find((b) => pathname === b || pathname.startsWith(`${b}/`));
    if (base) {
      const indexStats = safeStat(indexPath);
      if (!indexStats?.isFile()) {
        send(response, 503, "build output missing; run `pnpm build`\n");
        return;
      }
      serveFile(request, response, indexPath, indexStats);
      return;
    }

    // 4. B-side dedicated fingerprinted asset directory never collides with Flutter Web's /assets/.
    if (pathname.startsWith("/admin-assets/")) {
      const adminAsset = resolveStatic(root, pathname);
      if (adminAsset === null) {
        send(response, 403, "forbidden\n");
        return;
      }
      const assetStats = safeStat(adminAsset);
      if (assetStats?.isFile()) {
        serveFile(request, response, adminAsset, assetStats, { immutable: true });
        return;
      }
      send(response, 404, "not found\n");
      return;
    }

    // 5. Optional single-port C-side Web reader mode (funread-client Flutter Web build).
    if (clientRoot) {
      if (pathname === "/") {
        const stats = safeStat(clientIndexPath);
        if (!stats?.isFile()) {
          send(response, 503, "client build output missing; run `flutter build web --release`\n");
          return;
        }
        serveFile(request, response, clientIndexPath, stats);
        return;
      }

      // 5a. Real file in C-side Flutter Web directory wins.
      const clientCandidate = resolveStatic(clientRoot, pathname);
      if (clientCandidate === null) {
        send(response, 403, "forbidden\n");
        return;
      }
      const clientStats = safeStat(clientCandidate);
      if (clientStats?.isFile()) {
        serveFile(request, response, clientCandidate, clientStats, {
          immutable: pathname.startsWith("/canvaskit/"),
        });
        return;
      }

      // 5b. Fall back to real files in B-side root (e.g. /icon.svg, /manifest.webmanifest).
      const adminCandidate = resolveStatic(root, pathname);
      if (adminCandidate !== null) {
        const adminStats = safeStat(adminCandidate);
        if (adminStats?.isFile()) {
          serveFile(request, response, adminCandidate, adminStats, {
            immutable: isImmutableAdminAsset(pathname),
          });
          return;
        }
      }

      // 5c. Extensionless paths fall back to C-side SPA index.html; missing files 404.
      if (!hasFileExtension(pathname)) {
        const stats = safeStat(clientIndexPath);
        if (!stats?.isFile()) {
          send(response, 503, "client build output missing; run `flutter build web --release`\n");
          return;
        }
        serveFile(request, response, clientIndexPath, stats);
        return;
      }

      send(response, 404, "not found\n");
      return;
    }

    // 6. Pure B-side mode: bare root redirects to /admin.
    if (pathname === "/") {
      send(response, 302, "", { Location: APP_BASES[0] });
      return;
    }

    // 7. A real file on disk in B-side dist wins.
    const candidate = resolveStatic(root, pathname);
    if (candidate === null) {
      send(response, 403, "forbidden\n");
      return;
    }
    const stats = safeStat(candidate);
    if (stats?.isFile()) {
      serveFile(request, response, candidate, stats, {
        immutable: isImmutableAdminAsset(pathname),
      });
      return;
    }

    send(response, 404, "not found\n");
  };
}

/**
 * Start listening. Resolves once bound, rejects on a bind error so the caller
 * can report it instead of hanging.
 *
 * @returns {Promise<import("node:http").Server>}
 */
export function listen({ root, clientRoot = null, backend, host, port }) {
  const server = http.createServer(createRequestHandler({ root, clientRoot, backend }));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}
