import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(ROOT, "dist", "admin-assets");

function chunks() {
  if (!fs.existsSync(ASSETS)) return null;
  return fs
    .readdirSync(ASSETS)
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({ name, text: fs.readFileSync(path.join(ASSETS, name), "utf8") }));
}

describe("B 端管理台构建产物", () => {
  const built = chunks();
  const skip = built ? false : "dist/ 还没构建，先跑 pnpm run build";

  it("不带跨站 Bearer 认证逻辑：管理台走同源反代 + cookie", { skip }, () => {
    for (const chunk of built) {
      assert.ok(
        !chunk.text.includes("funread.packaged"),
        `${chunk.name} 里出现了遗留的 funread.packaged.* 键`,
      );
    }
  });

  it("API 基址仍然是同源 /api/v1", { skip }, () => {
    assert.ok(
      built.some((chunk) => chunk.text.includes("/api/v1")),
      "一个 chunk 里都找不到 /api/v1，管理台无法请求后端",
    );
  });
});
