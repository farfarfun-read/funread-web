/**
 * 轻量契约校验脚本：校验 B 端 `src/api/client.ts` 中调用的全部 `/api/v1/...` 路径
 * 是否均存在于同级 `apps/funread-api/src/funread_api/v1/` 路由定义中，防止前后端接口漂移。
 *
 * 零外部依赖；独立仓库检出（无同级 funread-api）时自动跳过。
 * 用法：`pnpm run check:contract`
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API_V1_DIR = path.resolve(WEB_ROOT, "../funread-api/src/funread_api/v1");
const CLIENT_PATH = path.join(WEB_ROOT, "src/api/client.ts");

function normalizePath(raw) {
  return raw
    .split("?")[0]
    .replace(/\$\{[^}]+\}/g, "{}")
    .replace(/\{[^}]+\}/g, "{}")
    .replace(/\/+$/, "") || "/";
}

function extractApiRoutes(v1Dir) {
  const initPath = path.join(v1Dir, "__init__.py");
  if (!fs.existsSync(initPath)) return null;

  const initText = fs.readFileSync(initPath, "utf8");
  const modulePrefixes = new Map();
  // 匹配 include_router(xxx.router, prefix="/sources")
  for (const match of initText.matchAll(
    /include_router\(\s*([a-zA-Z0-9_]+)\.router\s*,\s*prefix\s*=\s*["']([^"']+)["']/g,
  )) {
    modulePrefixes.set(match[1], match[2]);
  }
  // 同时兼容 APIRouter(prefix="/...") 直接写在模块内的写法
  const routes = new Set();
  for (const entry of fs.readdirSync(v1Dir)) {
    if (!entry.endsWith(".py") || entry.startsWith("_")) continue;
    const modName = entry.slice(0, -3);
    const text = fs.readFileSync(path.join(v1Dir, entry), "utf8");
    const internalPrefixMatch = /APIRouter\(\s*prefix\s*=\s*["']([^"']+)["']/.exec(text);
    const basePrefix = `${modulePrefixes.get(modName) ?? ""}${internalPrefixMatch?.[1] ?? ""}`;
    if (!basePrefix) continue;

    for (const m of text.matchAll(
      /@router\.(?:get|post|put|patch|delete)\(\s*["']([^"']*)["']/g,
    )) {
      const full = `${basePrefix}${m[1]}`;
      routes.add(normalizePath(full));
    }
  }
  return routes;
}

const apiRoutes = extractApiRoutes(API_V1_DIR);
if (!apiRoutes) {
  console.log("未找到同级 funread-api 源码（独立仓库模式），跳过契约检查。");
  process.exit(0);
}

const clientSource = fs.readFileSync(CLIENT_PATH, "utf8");
const clientPaths = new Set();
for (const match of clientSource.matchAll(/request(?:<[^>]*>)?\(\s*[`"'](\/[^`"']+)[`"']/g)) {
  clientPaths.add(normalizePath(match[1]));
}

const missing = [];
for (const p of clientPaths) {
  if (!apiRoutes.has(p)) missing.push(p);
}

if (missing.length) {
  console.error("以下前端 B 端调用路径未出现在 funread-api v1 路由中：");
  for (const p of missing) console.error(`  - ${p}`);
  process.exit(1);
}

console.log(
  `契约校验通过：已核对 ${clientPaths.size} 条 B 端请求路径（funread-api 共含 ${apiRoutes.size} 条路由）。`,
);
