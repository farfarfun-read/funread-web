# funread-web

[funread-api](https://github.com/farfarfun-read/funread-api)（依赖 [funread](https://github.com/farfarfun-read/funread) 核心库）的 **B 端书源采集与运维管理台**（Vue 3 + Naive UI），同时支持作为**可选单端口网关**一键挂载 C 端 Web 阅读器。

> **职责边界（B/C 分离）**：
> - **`funread-web`（本仓库）**：**B 端管理台**（`/admin`：采集源登记、候选源池调试/导入/测速、人员与设备凭据管理）+ `/api` 同源反代。
> - **[`funread-client`](https://github.com/farfarfun-read/funread-client)**：统一 **C 端阅读器**（含 **Web 浏览器阅读端**、Android、iOS、Windows、macOS、Linux）。
> - **[`funread-app`](https://github.com/farfarfun-read/funread-app)**：纯本地**单机离线 Android 阅读器**（无需部署后端服务器）。

<p align="center">
  <img src="docs/snapshots/admin-dark.png" alt="采集源管理（深色）" width="720">
</p>

## 核心功能

- **采集源管理（`/admin/sources`）**：书源 / RSS 源 URL 登记、筛选、排序、分页、启停、立即采集、重置增量游标、单条/批量操作队列反馈。
- **合并中心（`/admin/merge`）**：
  - **L0 语义去重与保护**：采集自动剥离注释/时间戳噪声并保留同站多版本候选，已实测通过或人工锁定的生效规则绝不被盲目覆盖；
  - **L1 并发实测赛马 & 一键批量自动收敛**：并排字段级 Diff 对比，支持单站并发赛马或后台批量自动收敛（自动跳过人工锁定站点、自动 L2 补全并忽略失败候选）；
  - **L2 安全字段补全合并**：以可用版本为基准，仅安全补齐缺失的发现页与展示元数据字段，支持合并前实测验收与一键回滚；
  - **L3 诊断式 AI 合并（强制实测门禁）**：在后端配置 `[llm]` 后，将多候选规则与 L1 探测诊断日志喂给大模型取长补短，并通过域名防篡改与全链路实测门禁后才允许晋升。
- **候选源池（`/admin/pool`）**：
  - **直接导入 JSON**：支持粘贴或上传本地 Legado 书源 / RSS 源 JSON（单次最多 2000 条）并自动扫描；
  - **单源全链路调试**：内置 `搜索 → 书籍详情 → 目录解析 → 正文抽取` 四步实时调试面板，精确定位失效环节与耗时；
  - **批量测速与治理**：并发可用性测速、按最近测速结果一键启停、权重调节、规则 JSON 编辑与 RSS 规则 AI 优化。
- **发布中心（`/admin/publish`）**：
  - **静态分桶发布到 GitHub**：直接从治理后的 `reader_source_prefs` 按质量分桶切片（精选实测 / 人工锁定 / 发现 / 全量 / RSS），基于 SHA256 增量推送至 `farfarfun-read/funread-cache/dist/`；
  - **永久订阅入口与自更新**：生成固定 `sourceUrl` 的 `entry.json`、纯 JSONPath 频道清单与双端兼容（`funread://` + `legado://`）移动端导入页，内置手机扫码导入二维码与版本过期自更新提示。
- **首次初始化与认证闭环（`/admin/login`）**：空库部署支持在浏览器直接验证 `[auth] password` 并创建首个管理员账号；同时支持本地账号与 Casdoor OIDC 单点登录。
- **人员与设备凭据（`/admin/users`、`/admin/devices`）**：管理员角色切换与账号启停；支持为 `funread-client`（含 OIDC 模式）签发和吊销长期 Bearer 设备 Token。

## 服务与单端口部署（可选挂载 C 端 Web）

| 组件 | 默认地址 | 说明 |
| --- | --- | --- |
| `funread-web`（B 端静态页面 + `/api` 反代） | `http://127.0.0.1:8811/admin` | 未配置 `client_dir` 时，根路径 `/` 自动 302 跳转 `/admin` |
| `funread-api` 后端 | `http://127.0.0.1:18811` | REST API 与规则执行引擎 |

### 单端口一键全栈（零 Nginx、零 CORS）

若已构建或下载了 [`funread-client`](https://github.com/farfarfun-read/funread-client) 的 Flutter Web 静态产物（`build/web` 或 Release 中的 `funread-client-web.tar.gz` 解压目录），可通过 `--client-dir` 或 `~/.farfarfun/funread/web/config.toml` 直接挂载到本服务的根路径 `/`：

```toml
# ~/.farfarfun/funread/web/config.toml
[server]
host = "0.0.0.0"
port = 8811
backend = "http://127.0.0.1:18811"
client_dir = "/path/to/funread-client/build/web"
```

挂载后，**单一端口 `:8811` 同时提供**：
- `/` → C 端 Flutter Web 阅读器（同源 `/api/v1`，免 CORS 配置）
- `/admin` → B 端管理台（独立 `/admin-assets/*` 静态资源前缀，与 Flutter Web 的 `/assets/*` 零冲突）
- `/api/**`、`/healthz` → 反代至 `funread-api`

## 快速开发

```bash
# 终端 A：启动后端 API
cd ../funread-api
uv run funread-api server run

# 终端 B：启动 B 端管理台
cd ../funread-web
pnpm install
pnpm dev
```

浏览器仅请求同源 `/api`；开发态 Vite 默认转发到 `127.0.0.1:18811`。后端地址不同时：
- 开发态（`pnpm dev`）：在 `.env.local` 中设置 `FUNREAD_API_BASE_URL`
- 生产态（`funread-web server run`）：通过 `--backend` 参数或 `config.toml` 的 `[server] backend` 指定

## 构建、契约校验与测试

```bash
pnpm run build          # TypeScript 校验 + Vite 构建到 dist/
pnpm run check:contract # 校验 B 端 API 调用路径与 funread-api 路由一致
pnpm test               # 静态伺服 / 反代 / 单端口网关 / 配置解析 / 产物测试
```

---

## 关于 farfarfun

[farfarfun](https://github.com/farfarfun) 是一个专注于实用工具库的开源组织，涵盖云存储、数据处理、AI、多媒体与开发工具链等方向。

- 🏠 组织主页：<https://github.com/farfarfun>
- 📚 阅读生态：<https://github.com/farfarfun-read>
- 📧 联系：farfarfun@qq.com

本项目基于 [MIT](LICENSE) 协议开源。
