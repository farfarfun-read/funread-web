# funread-web

[funread-api](https://github.com/farfarfun-read/funread-api)（依赖 [funread](https://github.com/farfarfun-read/funread) 核心库）的 **B 端书源采集与运维管理台**（Vue 3 + Naive UI）。

> **职责边界**：`funread-web` 仅负责 **B 端管理**（`/admin`：采集源登记与调度、候选源池测速/启停/规则编辑、人员与角色管理）。  
> **C 端阅读器**（含 **Web 浏览器阅读端**、Android、iOS、Windows、macOS、Linux）统一由 **[funread-client](https://github.com/farfarfun-read/funread-client)** 提供；单机离线 Android 阅读器请前往 **[funread-app](https://github.com/farfarfun-read/funread-app)**。

<p align="center">
  <img src="docs/snapshots/admin-dark.png" alt="采集源管理（深色）" width="720">
</p>

## 服务与端口

| 组件 | 默认地址 | 说明 |
| --- | --- | --- |
| `funread-web`（B 端静态页面 + `/api` 反代） | `http://127.0.0.1:8811/admin` | 根路径 `/` 自动跳转到 `/admin` |
| `funread-api` 后端 | `http://127.0.0.1:18811` | REST API 与规则执行引擎 |

生产态 Web 服务默认只监听本机。需要局域网运维访问时，请先在后端创建管理员账号（`funread-api accounts create-admin <用户名>`），再在 Web 服务配置中设置 `[server] host = "0.0.0.0"`。

## 功能概览

- **采集源管理（`/admin/sources`）**：书源 / RSS 源 URL 登记、筛选、排序、分页、启停、立即采集、重置增量游标、单条/批量删除与操作队列反馈
- **候选源池（`/admin/pool`）**：批量扫描、并发可用性测速、按最近测速结果一键启停、权重调节、规则 JSON 编辑器与 RSS 规则优化
- **人员管理（`/admin/users`）**：账号角色（管理员 / 读者）切换与启停管理，支持本地账号口令或 Casdoor OIDC 单点登录

## 快速开始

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
- 生产态（`funread-web server run`）：通过 `--backend` 参数或 `~/.farfarfun/funread/web/config.toml` 的 `[server] backend` 指定

## 构建与测试

```bash
pnpm run build   # TypeScript 校验 + Vite 构建到 dist/
pnpm test        # 静态伺服 / 反代 / 产物约束测试
```

---

## 关于 farfarfun

[farfarfun](https://github.com/farfarfun) 是一个专注于实用工具库的开源组织，涵盖云存储、数据处理、AI、多媒体与开发工具链等方向。

- 🏠 组织主页：<https://github.com/farfarfun>
- 📚 阅读生态：<https://github.com/farfarfun-read>
- 📧 联系：farfarfun@qq.com

本项目基于 [MIT](LICENSE) 协议开源。
