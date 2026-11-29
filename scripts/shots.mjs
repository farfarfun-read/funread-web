/**
 * 截 B 端管理台界面图，给 README 用。
 *
 *   node scripts/shots.mjs [输出目录]        默认 docs/snapshots
 *
 * 前提：`pnpm build` 出过 dist/，并且有个静态服务伺服它（CI 里是 `pnpm preview`）。
 * 地址用 SHOTS_BASE 覆盖，默认 http://localhost:8811。
 */

import { mkdir, writeFile } from "node:fs/promises";
import { argv, env, exit } from "node:process";

import { chromium } from "playwright";

const BASE = env.SHOTS_BASE || "http://localhost:8811";
const OUT = argv[2] || "docs/snapshots";
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

const ago = (hours) =>
  new Date(Date.now() - hours * 3600_000)
    .toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" })
    .replace(" ", "T");

const SESSION = {
  auth_required: true,
  admin: true,
  reader_public: false,
  register_open: false,
  authenticated: true,
  user_id: 1,
  username: "bingtao",
  local: false,
  role: "admin",
};

const SOURCES = [
  ["https://example.invalid/legado/shuyuan-a.json", "book", 412, 0, true],
  ["https://example.invalid/legado/shuyuan-b.json", "book", 268, 0, true],
  ["https://example.invalid/legado/合集-2026.json", "book", 1530, 2, true],
  ["https://example.invalid/legado/archive.txt", "book", 96, 0, false],
  ["https://example.invalid/rss/daily.json", "rss", 48, 0, true],
  ["https://example.invalid/rss/weekly.json", "rss", 21, 7, true],
];

const ROUTES = [
  ["/auth/me", SESSION],
  ["/sources/supported", ["book", "rss"]],
  [
    "/sources",
    {
      items: SOURCES.map(([url, source_type, source_count, fails, enabled], i) => ({
        id: i + 1,
        url,
        source_type,
        source_count,
        enabled,
        consecutive_failures: fails,
        last_error: fails ? "连接超时" : null,
        last_success_at: fails ? ago(96) : ago(2),
        increment_start: null,
        increment_stop: null,
        last_queried_at: ago(2),
        created_at: ago(24 * 46),
        updated_at: ago(2),
      })),
      total: SOURCES.length,
      limit: 50,
      offset: 0,
    },
  ],
];

function body(path) {
  for (const [prefix, data] of ROUTES) if (path.startsWith(prefix)) return data;
  return path.endsWith("s") ? [] : {};
}

async function shoot(browser, { file, path, viewport, dark, wait }) {
  const context = await browser.newContext({
    ...viewport,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    reducedMotion: "reduce",
  });

  await context.addInitScript(
    ([theme]) => {
      localStorage.setItem("funread.theme", theme);
    },
    [dark ? "dark" : "light"],
  );

  const page = await context.newPage();

  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body(url.pathname.replace(/^\/api\/v1/, ""))),
    });
  });

  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  if (wait) await page.waitForSelector(wait, { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);

  await page.screenshot({ path: `${OUT}/${file}.png` });
  console.log(`  ${OUT}/${file}.png`);
  await context.close();
}

const SHOTS = [
  { file: "admin", path: "/admin/sources", viewport: DESKTOP, wait: "text=shuyuan-a.json" },
];

const browser = await chromium.launch();
await mkdir(OUT, { recursive: true });
try {
  for (const shot of SHOTS) {
    for (const dark of [false, true]) {
      await shoot(browser, { ...shot, dark, file: `${shot.file}-${dark ? "dark" : "light"}` });
    }
  }
} catch (err) {
  console.error(`截图失败：${err.message}`);
  await browser.close();
  exit(1);
}
await browser.close();

await writeFile(
  `${OUT}/README.md`,
  [
    "# 界面截图",
    "",
    "`scripts/shots.mjs` 自动生成，**不要手改** —— 下次发版会被覆盖。",
    "",
    ...SHOTS.map((s) => `- \`${s.file}-light.png\` / \`${s.file}-dark.png\` — ${s.path}`),
    "",
  ].join("\n"),
);
console.log("完成");
