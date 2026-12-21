# Tauri 桌面客户端移植准备

> 日期：2026-12-19
> 状态：**仅完成调研、方案与环境核对；尚未创建 `src-tauri/`，未写业务代码/测试，未安装依赖，未构建。**
> 目标：保留 Cloudflare Workers 作为网页端，另做一个 Tauri 2 桌面客户端，并针对本地教室大屏场景做优化。

## 1. 目标与边界

- **网页端不变**：`public/` 继续由 Workers 静态资源托管，`/api/*`、D1、`npm run deploy`、现有 `npm test` 流程全部保留。
- **桌面端新增**：Tauri 2 客户端，直接复用同一套 `public/index.html`、`public/edit.html`，不引入前端打包器，不改写现有页面结构。
- **离线优先**：教室电脑无网络时也能完成任务展示、编辑、日期切换、计时、分贝检测与每日金句展示；联网只作为外部链接、可选的“从一言服务器获取”开关等能力（默认使用随项目内置的本地句子库，不联网）。
- **一套前端、两个平台**：所有“取数 / 存设置 / 全屏 / 页面跳转 / 刷新通知”的差异收口到薄平台适配层，避免复制出第二套页面导致功能漂移。
- **本轮不做**：不建 Tauri 工程、不装 crate/npm 包、不生成图标、不构建、不写实现与测试；明天从 M0 开始。

## 2. 当前耦合点盘点（移植依据）

### 2.1 页面与后端依赖

| 页面 | 当前调用 | 说明 |
| --- | --- | --- |
| `public/index.html`（大屏） | `GET /api/tasks`；开启云端一言时 `GET /api/quote?source=cloud&types=` | 任务只读展示 + 页面内临时编辑（不写回）；本地一言读取 `public/hitokoto-data.js` 即时筛选；设置写 Cookie `zaodu_settings` |
| `public/edit.html`（编辑页） | `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/session`、`GET /api/tasks?date=`、`PUT /api/tasks`、`GET /api/task-dates` | 所有请求统一走各自页面的 `apiRequest()` |
| 两页共用 | `document.cookie`、HTML Fullscreen API、`<a href="/edit">`、`<a href="/">`、Google Fonts、`AudioContext`/`getUserMedia` | 都是桌面端需要适配或替换的点 |

- 两页所有网络请求都集中在各自的 `apiRequest(path, options)`，这是最小改动接入桌面端的关键。
- Worker 里还保留 `POST /api/tasks`、`PUT /api/tasks/:id`、`DELETE /api/tasks/:id` 等旧单条接口，但当前编辑页只用整体 `PUT /api/tasks`；桌面 MVP 不必实现旧单条接口。
- 响应结构（桌面端必须保持同形）：
  - `GET /api/tasks?date=` → `{date, today, tasks:[{id,content,position,updatedAt}]}`
  - `PUT /api/tasks`（body `{date, tasks:[{content}]}`）→ `{date, tasks, expiresAt}`
  - `GET /api/task-dates` → `{today, dates:[{date,count}], expiresAt}`
  - 登录/会话 → `{ok, authenticated, teacher:{id,username,displayName}, expiresAt}` / `{authenticated:false,teacher:null,expiresAt:null}`
  - `GET /api/quote`（`source=local|cloud`、`types=a,b,...`）→ `{quote:{text,from,fromWho,uuid}}`
  - 错误 → JSON `{error, code}` + HTTP 风格状态码

### 2.2 数据与约束

- D1 表：`tasks`（`plan_date`、`content`、`position`、`active`、`updated_at`、`updated_by`）、`teachers`、`login_limits`；索引 `idx_tasks_active_position`、`idx_tasks_date_position`、`idx_tasks_active_date`。
- 业务规则：每天 1–6 条有效任务、每条 1–200 字符（trim 后）、`date` 为 `YYYY-MM-DD`、日期按 Asia/Shanghai（UTC+8）计算、保存时整日软删除后重建。
- 网页设置只在前端 Cookie，不入 D1；桌面端不能依赖 `document.cookie` 跨启动持久化（自定义协议下行为不稳定），必须换成本机持久化。

### 2.3 外部依赖

- Google Fonts CDN：离线时会退回本地字体，但桌面端应尽量内置字体或明确只用系统字体。
- 一言句子库（本地）：项目内置 `data/hitokoto/{a..l}.json`（12 类），页面端由 `public/hitokoto-data.js` 即时读取（Worker 也可按 `types` 从 JSON 返回）；默认不请求外部网络。桌面端复用同一份数据即可。若支持可选的“从一言服务器获取”开关，仅在开启时请求 `v1.hitokoto.cn`，失败回退本地句子库（不强制缓存）。
- 麦克风：页面本地 Web Audio，不上传；桌面 WebView 的 `getUserMedia` 权限与可用性是最大技术风险（见第 8 节）。

## 3. 推荐桌面架构

### 3.1 方案选择

| 方案 | 做法 | 评价 |
| --- | --- | --- |
| **A. Tauri IPC + Rust 本地后端（推荐）** | 页面通过 `window.__TAURI__.core.invoke` 调一个 `api_request` 命令；Rust 用 SQLite（rusqlite）实现与 Worker 相同的 JSON 协议 | 无端口、无防火墙弹窗、无局域网暴露；离线可靠；无需前端构建 |
| B. 内嵌本地 HTTP 服务（axum）+ 原页面不改 | Tauri 启动 127.0.0.1 随机端口 HTTP 服务托管 `public/` 和 `/api/*` | 页面几乎不改，但端口/防火墙、Cookie/Origin/CSP、与 Worker 逻辑重复；后续若要做“局域网老师手机端编辑”才值得考虑 |

**MVP 采用方案 A**。B 方案留作后续可选的“局域网编辑模式”，不在本轮实现。

### 3.2 目录规划（明天创建）

```text
docs/
  tauri-preparation.md        # 本文件
public/                       # Web 与 Tauri 共用，唯一前端源
  platform.js                 # 新增：平台适配层（Web fetch / Tauri invoke）
  fonts/                      # 视决定新增：离线字体（OFL 字体）
  index.html
  edit.html
src-tauri/                    # 明天新建
  Cargo.toml
  Cargo.lock                  # 可执行程序，需提交
  build.rs
  tauri.conf.json
  capabilities/default.json
  icons/
  src/main.rs                 # 入口、窗口、快捷键/窗口状态
  src/lib.rs                  # Tauri builder、命令注册、插件
  src/db.rs                   # SQLite 连接、迁移、任务/设置
  src/api.rs                  # api_request 路由与参数校验（与 Worker 对齐）
  src/quote.rs                # 本地一言按类型随机返回；可选云端请求与回退（复用 data/hitokoto）
  tests/                      # Rust 单元/契约测试
```

### 3.3 前端平台适配层（`public/platform.js`）

在 `index.html`、`edit.html` 的 inline script 之前引入 `<script src="/platform.js"></script>`（CSP 已允许 `'self'`）。它提供统一接口，内部判断 `window.__TAURI__?.core?.invoke` 是否存在：

- `request(path, options)`：
  - Web：直接调用现有 `fetch(path, {credentials:'same-origin', ...})`；
  - 桌面：`invoke('api_request', {method, path, body})`，把 `{status, body}` 包装成与 `fetch Response` 兼容的对象（`ok`、`status`、`text()`）。
  - 两页各自的 `apiRequest()` 只把 `fetch(...)` 替换为适配层调用，其余错误处理/JSON 解析/业务代码不动。
- `settings.load()/save(settings)`：Web 仍写 Cookie `zaodu_settings`（保持现状）；桌面走 `invoke('load_settings'/'save_settings')` 持久化到 SQLite `app_settings`。
  - 界面提示文案里的“本机 Cookie”需按平台显示为“本机”或“Cookie”。
- `fullscreen.toggle()/state()/onChange(cb)`：Web 用现有 Fullscreen API；桌面用 Tauri 原生窗口全屏，解决 WebView 内 Fullscreen API 表现不一致问题。
- `openEdit()/openDashboard()`：Web 跳 `/edit`、`/`；桌面跳 `edit.html` / `index.html`（或后续改成独立编辑窗口）。
- `onTasksUpdated(cb)`：Web 空实现；桌面监听 Tauri 事件 `tasks-updated`，编辑保存后通知大屏立即刷新（不再等定时器）。
- 外部链接：`about` 页的 GitHub / 一言链接由 Rust `on_navigation` 拦截，用系统浏览器打开（`tauri-plugin-opener` 白名单），防止 WebView 直接跳走。

### 3.4 Tauri 配置要点（明天验证）

- Tauri 2；`identifier` 建议 `cn.dyf189.zaodu`（避免以 `.app` 结尾），`productName` 可叫 `晨读时光`。
- `build.frontendDist: "../public"`，不设前端构建命令（纯静态）；`app.withGlobalTauri: true` 让无打包器的页面拿到 `window.__TAURI__`。
- 主窗口 16:9，默认 1280×720 或 1366×768，最小 960×540；隐藏默认菜单栏；记录/恢复上次窗口尺寸。
- `app.security.csp`：参考网页 `_headers`，只允许 `'self'`、内联脚本/样式、`data:` 图片；**移除 Google Fonts 外域**（改用本地字体）；按 Tauri 2 文档补齐 IPC 所需来源（`ipc:` / `http://ipc.localhost`，M0 实测）。
- `capabilities/default.json`：只授必要权限（`core:default`；如用 opener 插件仅白名单两个外链）。所有自定义命令在 Rust 内做参数校验，不把 SQL 暴露给前端。
- 打包：Windows 教室电脑可能无 WebView2，安装包需选择离线/嵌入模式（`offlineInstaller` 或 `embedBootstrapper`），并接受相应体积增加；当前 Linux 开发环境先跑 `tauri dev`，Windows 安装包后续在 Windows 机器或 CI `windows-latest` 构建（Linux 不做 Windows 交叉打包）。

## 4. 本地客户端针对性优化清单

按优先级排列，标注 MVP / 后续：

**P0（MVP 必做）**

1. **离线 SQLite 数据库**：放在系统应用数据目录（`app_data_dir()/zaodu.db`），开启 WAL、`busy_timeout`；完全离线读写任务与日期。
2. **本地设置持久化**：`app_settings` 表保存 `quoteSource`、`quoteFromCloud`、`quoteTypes`、`taskSide`、`decibelSyncTimer`；不再依赖 Cookie；保留网页与桌面同构设置项。
3. **本地模式编辑**：桌面默认免登录（本地老师身份），编辑页直接可用；`/api/auth/session` 返回本地老师，`/api/auth/logout` 仅返回大屏、不锁本地数据（是否要本地 PIN 见第 9 节待确认）。
4. **字体离线化**：将页面用到的字体改为本地 woff2 或系统字体回退，去掉运行时对 Google Fonts 的依赖；网页继续保留现有 CDN 方案（或同样切换本地，M0 对比体积后决定）。
5. **一言本地句子库与可选云端**：桌面端内置 `data/hitokoto/{a..l}.json`（可编译进二进制或放资源目录），`src/quote.rs` 按 `quoteTypes` 随机返回与 Worker 相同结构的 `{quote:{text,from,fromWho,uuid}}`；默认不请求 `v1.hitokoto.cn`，仅在 `quoteFromCloud` 开启时可选请求并回退本地，保持各来源与“混合”（完全随机抽取来源与句子）逻辑不变。
6. **编辑后大屏即时刷新**：保存任务后 Rust `emit("tasks-updated")`，大屏监听后重载当前日期任务，替代等待定时器/手动刷新。

**P1（MVP 尽量做）**

7. **原生全屏**：桌面全屏按钮调用 Tauri 窗口全屏，`Esc`/全屏变化事件同步图标与提示。
8. **课堂大屏体验**：记住上次全屏/窗口状态；可选“防息屏”（保持屏幕常亮，`tauri-plugin-prevent-default` 或对应 keepawake 插件）；可选开机自启（`tauri-plugin-autostart`）。
9. **数据备份/导出导入**：导出全部任务为 JSON（与 `/api/tasks` 兼容结构）、导入恢复；启动/每日自动在本机保留最近 N 份备份，防止教室电脑误删。
10. **麦克风可用性兜底**：先验证 WebView `getUserMedia`；若 Linux WebKitGTK 或部分 Windows 机器不可用，启用 Rust 采集（`cpal`）计算 RMS/FFT 后通过事件推给前端，保持相同分贝球/频谱阈值。**该兜底只在 M0 验证失败时实现。**

**P2（后续可选）**

11. 与 Workers/D1 的可选云同步（登录老师账号，按日期双向同步，冲突按 `updatedAt` 处理，需设计清楚再做）。
12. 局域网编辑模式：桌面端按需启动本地 HTTP 服务，老师手机扫码/输入配对码编辑；需要额外鉴权与网络暴露评估。
13. 多老师本地账号/PIN 锁、托盘常驻等。

## 5. 本地数据结构（SQLite）

任务表字段与 D1 保持完全一致，便于导出格式与后续同步：

```sql
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_date TEXT NOT NULL CHECK (length(plan_date) = 10),
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 200),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_tasks_date_position ON tasks (active, plan_date, position, id);
CREATE INDEX IF NOT EXISTS idx_tasks_active_date ON tasks (active, plan_date);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

```

- 用 `PRAGMA user_version` 做迁移版本；初始版可在 Rust 内建表，或直接复用 `migrations/0001/0002` 的 SQL（SQLite 语法兼容，后续需补 `app_settings`）。保持与 D1 migration 同步，契约测试防止字段漂移。
- 任务校验在 Rust 内复刻 Worker：`trim` 后 1–200 个 Unicode 字符、1–6 条、日期合法；错误结构与前端现有 `code` 对齐（`INVALID_DATE`、`INVALID_TASKS`、`INVALID_CONTENT` 等）。
- 固定按 UTC+8 计算“今天”，不依赖操作系统时区。
- 首次启动是否插入网页同款 3 条示例任务（“前两单元四篇课文…”）：待确认，倾向沿用，方便首次展示。

## 6. 明天实施顺序（里程碑）

- **M0 技术验证（先做，最小范围）**
  - 准备 Tauri CLI（npm devDependency `@tauri-apps/cli@^2` 或 cargo 安装，二选一），补 Linux 缺失依赖；创建 `src-tauri` 最小窗口加载 `public/index.html`。
  - 验证：`/edit` 与 `edit.html` 资源路由、`withGlobalTauri` 下 `invoke`、CSP + IPC、本地字体、麦克风 `getUserMedia` 权限弹窗、原生全屏、外链拦截打开系统浏览器、`document.cookie` 在自定义协议下的表现（预期不可依赖）。
  - 产出结论：确定是否启用 Rust 麦克风兜底。
- **M1 本地后端与适配层**：`platform.js` + `api_request` + SQLite 任务/日期 + 编辑页与首页打通离线读写；编辑保存事件刷新大屏。
- **M2 设置、金句、本地模式**：`app_settings` 迁移、本地一言句子库与类型筛选/可选云端接入、本地编辑身份与退出逻辑、`about` 外链处理。
- **M3 体验优化**：原生全屏、防息屏/窗口记忆、备份导出导入、离线字体收尾。
- **M4 测试与打包**：补齐 Rust 测试与适配层测试；Windows 安装包通过 CI 或 Windows 机器构建验证。

## 7. 测试计划（明天写）

- **Rust 单元测试**：数据库初始化/版本迁移；任务校验边界（空白、超 200 字、7 条、日期非法）；按日期整日替换（旧记录 `active=0`、排序正确）；`task-dates` 分组；UTC+8 日期；设置读写；一言 12 类句子库、类型过滤与云端回退。
- **契约测试**：用相同 fixture 校验桌面 `api_request` 与 Worker 响应字段、错误码一致；旧 JSON 导出可重新导入。
- **前端适配层测试**：Node 下 mock `window.__TAURI__` 验证 `request` 包装、路径分派；确保 Web 分支仍走原 `fetch` 行为。
- **Web 回归**：`npm test`、`npm run test:smoke`（如可跑）、无头浏览器大屏/设置/编辑流程不被 `platform.js` 引入破坏。
- **桌面手动/冒烟**：断网启动、新建/修改/删除/按日期保存、重启后数据仍在、设置跨重启保留、一言类型勾选与本地即时切换、云端开关失败回退、分贝球真实麦克风（有/无权限）、停止检测、全屏进出、外链在系统浏览器打开、编辑保存后大屏立即变化。
- **不引入**：不为测试方便而把 SQL 暴露给前端；不在前端保存明文密码。

## 8. 环境核对结果（2026-12-19，仅检查未安装）

已具备：

- Debian 13 (trixie) x86_64，内核 6.12。
- Node.js `v22.22.2`、npm `10.9.7`（满足 `wrangler` 的 `>=22.19.0`）。
- `rustc 1.99.1`、`cargo 1.99.1`、`rustup 1.29.2`、`pkg-config` 可用。
- Tauri 2 Linux 运行/编译所需库大多已装：WebKitGTK `4.1` `2.54.3`、GTK3 `3.24.49`、libsoup3 `3.6.5`、JavaScriptCoreGTK `4.1` `2.54.3`、librsvg `2.60.0`、OpenSSL `3.5.10`、ayatana-appindicator3 `0.5.94`；WebKit 头文件在 `/usr/include/webkitgtk-4.1/`。

尚缺/待办（明天再处理）：

- Tauri CLI 未安装（`cargo-tauri` 不在 PATH，`node_modules/@tauri-apps` 不存在）。
- `pkg-config libxdo` 缺失（Tauri Linux 官方依赖列表含 `libxdo-dev`，可能需 `sudo apt install libxdo-dev`；如实际不需要再定）。
- 仓库尚无应用图标（`src-tauri/icons/`）：明天用 `tauri icon` 或手绘 SVG/PNG 生成 Windows `.ico`、Linux PNG 等。
- 无 `src-tauri/`、无 Rust 依赖缓存版本锁定；明天固定 `tauri = "2"` 等版本并提交 `Cargo.lock`。
- Windows 打包工具链不在本机；Windows 安装包需另行在 Windows/CI 构建。
- 用户实际教室电脑的操作系统版本、是否已装 WebView2 尚未知（影响安装包模式与麦克风验证优先级）。

## 9. 待确认决策（开始写代码前）

1. **发布目标系统**：推荐优先 Windows 教室电脑（Linux 仅作开发/验证环境）；若教室是 Linux/麒麟/统信等，请告知，会影响 WebView 版本与打包方式。
2. **本地编辑是否需要登录/PIN**：推荐 MVP 免登录本地模式；如共用设备需要防误操作，M3 加本地 PIN。
3. **是否需要与 Workers 云端同步**：推荐 MVP 纯本地 + JSON 导入导出，云同步放后续；如果必须联网同步同一批任务，需要追加冲突处理与登录设计。
4. **首次启动初始任务**：推荐沿用网页的 3 条示例任务；也可改为空白提示。
5. **离线字体方案**：推荐桌面端内置字体（体积会增加几 MB）；如果更在意安装包体积，可改为只用系统字体回退。
6. **是否需要局域网手机编辑/局域网大屏访问**：推荐暂不做，若需要则重新评估方案 B 与安全边界。

## 10. 主要风险与应对

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| Tauri WebView 的 `getUserMedia` 权限/兼容性（尤其 Linux WebKitGTK、Windows WebView2） | 分贝检测不可用 | M0 第一天优先验证；失败则走 Rust `cpal` 原生采集兜底，保留现有 UI 与映射逻辑 |
| 自定义协议下 Cookie 不可靠、`/edit` 路由映射不确定 | 设置丢失/跳转失败 | 设置改 SQLite；页面跳转显式用 `edit.html`/`index.html` 或独立编辑窗口，M0 验证 |
| Web 与桌面两套后端逻辑漂移 | 行为不一致 | 共用前端与接口契约 fixture；SQLite 表与 D1 对齐；改接口时同步 Worker 与 Rust |
| 外链在 WebView 内直接导航离开应用 | 回不到大屏 | 配置 `on_navigation` 拦截并用系统浏览器打开白名单 URL |
| Windows 无 WebView2 / 无网络安装失败 | 装不上 | 使用离线/嵌入 WebView2 安装模式并实测 |
| 桌面打包需要 Windows 环境 | 交付延迟 | 优先 Linux 开发验证，Windows 用 CI `windows-latest` 或教室同款机器构建 |
| 麦克风占用/断开、无权限 | 检测异常 | 复用已修复的 `ended`、`stopBtn`、去抖逻辑；桌面权限一次性授权并提示 |

## 11. 明确不做的事（本轮）

- 不改动 Worker 路由、D1 migration、认证与现有网页部署。
- 不在本轮新增 `src-tauri/`、Rust 代码、JS 平台代码或测试。
- 不安装 Tauri CLI / Rust crate / 字体资源，不执行 `tauri build` 或任何构建命令。
