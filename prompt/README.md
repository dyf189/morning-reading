# 全校早读任务 / 分贝检测页面

面向“班级大屏展示 + 几位老师按日期布置早读任务”的应用，部署在 Cloudflare Workers Free。

- 大屏页面：`public/index.html`，展示 **今天（Asia/Shanghai）** 的任务，根路径 `/`；任务文字可在页面内临时修改（不写 D1，刷新或点“恢复默认”还原）。
- 编辑页面：`public/edit.html`，入口 `/edit`（静态资源托管会自动把 `/edit.html` 跳到 `/edit`）。登录后**左边任务、右边日期**，按日期保存并布置任务。
- 后端：原生 Worker（`src/index.js`），不引入 Hono 等框架，减少依赖和 CPU 开销。
- 数据：Cloudflare D1，`tasks` 带 `plan_date`（`YYYY-MM-DD`），另有 `teachers` 和仅作限流兜底的 `login_limits`。
- 登录：管理员手动建号，无公开注册；PBKDF2 密码哈希 + AES-GCM 加密 Cookie。
- 会话：默认 30 分钟不活动过期（每次鉴权成功滑动续期），无 KV、无 Session 表。
- 限流：优先 Workers Rate Limiting Binding；两个绑定都缺失时自动改用 D1 失败计数兜底。
- 分贝检测：浏览器 Web Audio API 本地完成，音频不上传；Worker 不接收音频。
- 每日金句：支持“一言API / 人民日报 / 英文金句 / 混合”四种来源，设置无需登录，保存在本机 Cookie；一言默认从项目内置、经筛选的本地句子库（`data/hitokoto/`，覆盖一言 a–l 全部 12 类）即时读取，无网络延迟；可在设置中勾选金句类型（默认文学/诗词/哲学）并按需开启“从一言服务器获取”（默认关闭），开启后由 Worker `/api/quote?source=cloud` 代理请求 `v1.hitokoto.cn`，失败自动回退本地句子库；英文金句内置在页面中，附中文翻译与出处。
- 大屏设置：右下角提供全屏按钮与设置弹层；设置含“个性化”（每日金句来源、一言API 云端开关与金句类型、分贝检测栏与早读任务栏左右位置）和“关于”（开源仓库、一言句子库来源链接，注明本网页由 AI 生成）。
- 桌面客户端（规划中）：计划基于 Tauri 2 提供离线本地客户端，Cloudflare Workers 继续作为网页端；准备调研、推荐架构、本地优化项、环境核对与待确认决策见 [`docs/tauri-preparation.md`](../docs/tauri-preparation.md)（尚未创建桌面工程与编写实现）。

## 当前线上状态（2026-12-17）

- 线上地址：**https://zaodu.251273640.workers.dev**
- Worker：`zaodu`；D1：`zaodu-db`，`database_id` 已写入 `wrangler.jsonc`，主区域 WNAM。
- 线上 migration：`0001_init.sql`、`0002_task_dates.sql` 均已成功执行。
- `SESSION_SECRET` 已通过 Wrangler Secret 配置（值未写入仓库/文档）。
- 初始老师账号：`admin`（显示名“早读管理员”，PBKDF2 5000 次）。一次性密码在本机 `.wrangler/production/admin-teacher.txt`，账号 SQL 在 `.wrangler/production-sql/create-admin.sql`；这些文件被 Git 忽略，请勿提交或外发。
- 线上验证：`/`、`/edit`、登录、按日期保存/读取/删除、日期隔离、退出后旧 Cookie 失效全部通过；验收用的 `2099-11-30` 数据已清理；PBKDF2 测试账号 `test5k`、`test10k`、`test20k` 已删除。
- PBKDF2 线上实测后，运行时上限和创建脚本范围统一收紧为 **5000**，保留约 4ms CPU 余量；10k 实测最高 9ms，不采用。
- 当前线上只有初始账号 `admin`，尚未配置自定义域名。
- 本次部署使用本机 Wrangler OAuth 登录完成，未设置 `CLOUDFLARE_API_TOKEN` 环境变量。

## 重要：Node.js 版本要求

`package.json` 的 `engines` 是 `>=22.19.0`，因为当前 `wrangler@latest` 安装到的是 **4.174.0**，其自身要求 Node.js `>=22.19.0`。当前环境为 Node 22.23.3，满足要求。

原始需求写的“Node.js 至少 16.17.0”和“安装 `wrangler@latest`”不能同时成立：最新的 Wrangler 已不支持 Node 16。如果必须用 Node 16，需要锁旧版 Wrangler，但那就不再是 `wrangler@latest`，也不建议作为新项目基线。

## 目录结构

```text
早读/
├─ public/
│  ├─ index.html          # 大屏：只读展示今天的任务 + 分贝检测
│  ├─ hitokoto-data.js    # 生成文件：本地一言句子库（12 类，供页面即时读取）
│  ├─ edit.html           # 编辑页：登录后左侧任务、右侧日期；按日期保存
│  ├─ _headers            # 静态资源配置的安全响应头/CSP
│  └─ .assetsignore       # 防止未来误把 node_modules/.git/*.md 上传
├─ src/
│  ├─ index.js            # Worker 路由、D1、按日期任务 API、本地一言、登录限流
│  └─ auth.js             # PBKDF2、会话加密、Cookie 工具
├─ migrations/
│  ├─ 0001_init.sql       # teachers / tasks / login_limits + 初始三条任务
│  └─ 0002_task_dates.sql # tasks 重建为按日期存储，并创建日期索引
├─ data/
│  └─ hitokoto/
│     └─ a.json ~ l.json  # 本地一言句子库：12 类（已筛选；a 动画…l 抖机灵）
├─ scripts/
│  ├─ create-teacher.mjs  # 管理员创建/重置老师账号
│  ├─ build-quote-data.mjs # 由 data/hitokoto/*.json 生成 public/hitokoto-data.js
│  └─ smoke-test.mjs      # 本地 API 冒烟测试（仅 localhost）
├─ test/
│  ├─ auth.test.mjs       # Node 内置测试
│  └─ quote.test.mjs      # 本地一言接口、类型筛选与云端代理测试
├─ wrangler.jsonc
├─ .dev.vars.example
├─ package.json
├─ package-lock.json
└─ README.md
```

旧版原始静态文件仍在本地备份：`.wrangler/backup/早读.original.html`（`.wrangler/` 被忽略，不参与部署；确认不需要后可删除）。

## 本地运行

前提：Node.js 22.19+、npm。

```bash
npm ci

# 本地会话密钥（不打印到终端）。当前机器已经存在 .dev.vars，可跳过这步。
node --input-type=module <<'NODE'
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
writeFileSync(
  ".dev.vars",
  `SESSION_SECRET=${randomBytes(32).toString("base64url")}\nSESSION_TTL_MINUTES=30\nPBKDF2_MAX_ITERATIONS=5000\n`,
  { mode: 0o600 },
);
NODE

npm run db:migrate:local

# 创建本地老师账号，终端会打印一次性随机密码
npm run teacher:new -- --username demo --name "测试老师" --iterations 5000

# 按上一条命令打印的路径执行生成的 SQL
npx wrangler d1 execute zaodu-db --local --file=.wrangler/teacher-sql/create-demo.sql

npm run dev
# 大屏：http://127.0.0.1:8787/
# 编辑：http://127.0.0.1:8787/edit
```

本机已有本地测试账号 `demo`，密码在 `.wrangler/local-demo-teacher.txt`（完整输出文件，已被 `.gitignore` 忽略，仅用于本地）。如果本地状态丢失，按上面的 `teacher:new` 流程重新生成即可。

修改 `data/hitokoto/*.json` 后运行 `npm run quotes:build`，重新生成页面即时读取的 `public/hitokoto-data.js`。

本机运行 `wrangler` 时如果遇到 `~/.config/.wrangler` 不可写，可把日志目录重定向到可写位置（不影响项目文件）：

```bash
XDG_CONFIG_HOME="$PWD/.wrangler-config" npm run dev
```

## 页面与操作流程

### 大屏 `/`

- 展示今天的任务，任务数据来自 D1，页面不写 D1。
- 临时修改：每条任务文字都是可直接点击编辑的文本框（最多 200 字），修改只保存在当前页面内存中，用于课堂临时调整，不会提交到服务器；有临时修改时标题栏显示“已临时修改”，“恢复默认”按钮高亮。
- 右上角“恢复默认”按钮：放弃大屏上的临时修改，重新读取老师今天已布置的任务（纯读取，不写入、不修改 D1）；刷新页面也会回到 D1 中的任务。
- 右下角三个图标：全屏（进入/退出浏览器全屏，不支持 Fullscreen API 的浏览器会禁用并提示）、设置（打开设置弹层，无需登录）和老师登录入口（跳转 `/edit`）。
- 设置弹层：左侧包含“个性化”与“关于”两个页面（`role=tablist`，支持点击与 ↑/↓ 方向键切换，弹层内可用 `Esc` 关闭）。
  - “个性化”包含以下设置，修改后立即生效并保存到本机 Cookie `zaodu_settings`（一年有效，HTTPS 下带 `Secure`），不写入 D1、不需要登录：
    - “每日金句来源设置”：可选“一言API”“人民日报”“英文金句”“混合”（默认人民日报）。人民日报为内置中文励志金句；一言API 从页面内置的本地句子库即时随机获取（无需联网、无加载等待）；英文金句为内置英文名言（控制在高中有用词汇量内），展示英文原句、中文翻译及作者/出处；混合为“一言API → 英文金句 → 人民日报”循环交替展示（每次切换来源后从一言API开始），一言不可用时回退到人民日报并标注“一言暂不可用”，下一次轮到英文金句。
    - “从一言服务器获取”：默认关闭，关闭时从页面内置本地句子库即时获取；开启后由 Worker `/api/quote?source=cloud` 请求 `v1.hitokoto.cn` 并带上所选类型，获取失败时自动回退本地句子库。
    - “一言金句类型”：可多选一言全部 12 类——动画 a、漫画 b、游戏 c、文学 d、原创 e、网络 f、其他 g、影视 h、诗词 i、网易云 j、哲学 k、抖机灵 l；默认勾选文学、诗词、哲学，至少保留一种。仅当每日金句来源为“一言API”或“混合”时生效。
    - “分贝检测栏与早读任务栏位置”：可选“早读任务栏在左”（默认）或“早读任务栏在右”，控制两栏左右布局，切换后立即重排。
  - “关于”页面：展示项目说明、开源仓库链接 `https://github.com/dyf189/morning-reading`、一言句子库来源链接 `https://hitokoto.cn/`（均 `target=_blank` + `rel=noopener noreferrer`），并注明“本网页由 AI 生成”。
- 大屏不会弹出登录框，不展示“退出登录”。退出登录在编辑页完成，退出后回到大屏。
- 页面每分钟检查一次北京时间日期；跨过零点后自动读取新一天的任务（不刷新整页）。
- 原来页面里的三条默认任务是 migration 的初始数据；现在每个日期独立，未布置的日期大屏会显示“老师今天还没有布置早读任务”。

### 编辑页 `/edit`

- 如果当前已有有效会话，会自动进入编辑状态；没有会话或会话过期则显示登录页。
- 登录后上左是任务编辑区，右边是日期区；默认选中今天。
- 左侧：
  - 每条任务一个文本框，最多 6 条，每条最多 200 字符。
  - “＋ 添加一条”；每条右侧 `×` 删除（至少保留一行）。
  - “保存并布置”会把当前日期的任务整体替换为左侧内容（空行自动忽略，至少需要一条）。
  - “恢复默认”会放弃未保存修改，重新读取**当前日期已保存**的任务，不会恢复成初始三条硬编码默认值。
- 右侧：
  - 日期输入框可跳到任意日期。
  - 日期列表默认显示今天起 14 天，并追加所有其他已经布置过任务的日期；已布置的日期显示任务条数，今天带“今天”标记。
- 切换日期、退出登录时如果有未保存修改会要求确认；关闭/离开页面时浏览器会提示未保存。
- 会话过期时会出现登录层，正在编辑的内容仍保留在页面上；重新登录后可继续保存。
- 退出登录会清除 Cookie、递增该老师的 `session_version`，然后返回大屏。
- 页面登录表单设置 `autocomplete="off"`；共用大屏浏览器仍建议关闭“保存密码”。

## 老师账号管理

不开放公开注册。管理员在本机生成 SQL，再写入目标 D1：

```bash
npm run teacher:new -- --username liu --name "刘老师" --iterations 5000
# 终端只显示一次密码；SQL 文件只含 PBKDF2 哈希，不含明文密码
npx wrangler d1 execute zaodu-db --remote --file=.wrangler/teacher-sql/create-liu.sql
```

- 用户名：3-32 位，小写字母、数字、`.`、`_`、`-`，首字符为字母或数字。
- 迭代次数：默认 `5000`，可用 `--iterations` 配置，允许范围 `1000-5000`；详见下文 PBKDF2 说明。
- 重新对同一用户名运行脚本会重置密码，并递增 `session_version`，使该老师已有会话立即失效。
- 删除老师（同时使其会话立即失效）：

```bash
npx wrangler d1 execute zaodu-db --remote --command "DELETE FROM teachers WHERE username='liu';"
```

## D1 结构

`migrations/0001_init.sql`：

- `teachers`：`id`、`username`（唯一）、`display_name`、`password_hash`、`session_version`、`created_at`、`updated_at`。
- `tasks`：最初版本只有任务内容；由 0002 重建为按日期存储。
- `login_limits`：仅当两个 Rate Limiting Binding 都没有时，作为 D1 固定窗口失败计数表的兜底。

`migrations/0002_task_dates.sql`：

- `tasks` 增加 `plan_date TEXT NOT NULL CHECK (length(plan_date) = 10)`。
- 迁移前已有的任务（含 inactive 行）统一归到 migration 执行当天（Asia/Shanghai，UTC+8）。
- 新索引：
  - `idx_tasks_date_position (active, plan_date, position, id)`：大屏/编辑页按日期读取。
  - `idx_tasks_active_date (active, plan_date)`：编辑页右侧日期列表。
- 删除任务仍采用软删除（`active = 0`），因此历史行和 `updated_by` 保留。
- 因为日期在 SQL 中按 `date('now','+8 hours')` 计算，部署当天执行 migration 会把初始三条任务放到部署日；之后需要老师在编辑页给其他日期布置任务。

`session_version` 属于 `teachers` 表，不是 Session 表；它只用于让该老师的旧 Cookie 立即失效。没有保存每个会话记录，也没有引入 KV。

migration：

```bash
npm run db:migrate:local     # wrangler d1 migrations apply zaodu-db --local
npm run db:migrate:remote    # wrangler d1 migrations apply zaodu-db --remote
```

## API

所有写接口（POST/PUT/DELETE）除登录/退出外都要求有效的老师会话；未登录统一返回 `401`。浏览器写请求还校验 `Origin` 必须同源，并以 `Content-Type: application/json` 发送。

| 方法 | 路径 | 是否需要登录 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/tasks` | 否 | 读取今天（Asia/Shanghai）的任务，返回 `{date, today, tasks}` |
| `GET` | `/api/tasks?date=YYYY-MM-DD` | 否 | 读取指定日期任务；无任务返回空数组 |
| `PUT` | `/api/tasks` | 是 | 按日期整体保存：`{date, tasks:[{content}]}`，替换该日期全部 active 任务，不影响其他日期 |
| `POST` | `/api/tasks` | 是 | 新建任务：`{date, content}`；同一天最多 6 条 |
| `PUT` | `/api/tasks/:id` | 是 | 单条更新内容 |
| `DELETE` | `/api/tasks/:id` | 是 | 软删除任务 |
| `GET` | `/api/task-dates` | 是 | 返回 `{today, dates:[{date,count}]}`，供编辑页右侧日期区使用 |
| `GET` | `/api/quote` | 否 | 查询参数 `source=local`（默认）或 `cloud`，`types=a,b,...`（可选 a–l，默认 d,i,k）。`local` 从项目内置句子库（`data/hitokoto/`）按类型筛选后随机返回 `{quote:{text,from,fromWho,uuid}}`；`cloud` 代理请求 `v1.hitokoto.cn` 并透传所选 `c` 类型。非法参数 400，云端异常 502，本地无可用句子 503 |
| `POST` | `/api/auth/login` | 否 | 用户名密码登录，成功后设置会话 Cookie；有 IP/用户名限流 |
| `GET` | `/api/auth/session` | Cookie | 读取当前会话；有效时滑动续期；编辑页启动时用它判断是否自动进入 |
| `POST` | `/api/auth/logout` | Cookie | 清除 Cookie，并递增该老师的 `session_version` 使所有旧会话失效 |

日期格式严格为 `YYYY-MM-DD`，非法日期返回 400。`PUT /api/tasks` 替换后行 ID 会变化，编辑页以响应中的新任务为准。以前版本的 `POST /api/tasks/reset`（硬编码恢复默认）已移除；“恢复默认”现在由前端重新读取当前日期已保存的任务。

示例（登录、给某日期布置任务）：

```bash
curl -i -c /tmp/zaodu.cookies -X POST http://127.0.0.1:8787/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"demo","password":"<本地账号密码>"}'

# 保存 2026-12-18 的三条任务
curl -sS -b /tmp/zaodu.cookies -X PUT http://127.0.0.1:8787/api/tasks \
  -H 'Content-Type: application/json' \
  -d '{"date":"2026-12-18","tasks":[{"content":"任务一"},{"content":"任务二"},{"content":"任务三"}]}'

curl -sS http://127.0.0.1:8787/api/tasks?date=2026-12-18
```

## 部署到 Cloudflare

当前账号的部署已于 2026-12-17 完成，上方“当前线上状态”即为本次结果。以下步骤保留，供重建环境或以后重新部署参考。本次使用本机已登录的 Wrangler OAuth 凭证（`wrangler whoami`），未使用 `CLOUDFLARE_API_TOKEN` 环境变量；换机器/换账号时可任选 OAuth 或 API Token，凭证只放环境变量，不要提交或贴到聊天里：

```bash
export CLOUDFLARE_API_TOKEN='...'
export CLOUDFLARE_ACCOUNT_ID='...'
npx wrangler whoami
```

如果浏览器 `wrangler login` 可用，也可以用它登录；不可用时优先使用环境变量。

1. 创建 D1 并把真实 ID 写入 `wrangler.jsonc`（本次已完成：`zaodu-db` 的 `database_id` 为 `976a28f9-e79d-4e05-bb5b-fd62673bba63`）：

   ```bash
   npx wrangler d1 create zaodu-db
   ```

   新环境把返回的 `database_id` 替换掉 `wrangler.jsonc` 中的全零占位符；当前配置已经是真实 ID。

2. 远程执行 migration（0001、0002 都要执行；本次已完成）：

   ```bash
   npm run db:migrate:remote
   ```

3. 设置会话密钥（不要写进 `wrangler.jsonc`、不要提交；本次已完成）：

   ```bash
   node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' \
     | npx wrangler secret put SESSION_SECRET
   ```

   上面的管道写法不会把密钥打印到终端。`secret put` 后线上可能需要几秒传播；如果马上请求登录仍返回 503 “服务器尚未配置会话密钥”，等几秒再试。

4. 创建并写入线上老师账号（初始 `admin` 已在本次部署创建）：

   ```bash
   npm run teacher:new -- --username liu --name "刘老师" --iterations 5000
   npx wrangler d1 execute zaodu-db --remote --file=.wrangler/teacher-sql/create-liu.sql
   ```

5. 部署（静态资源 + Worker；本次已完成）：

   ```bash
   npm run deploy
   ```

6. 部署后验证：

   ```bash
   curl -sS https://zaodu.251273640.workers.dev/api/tasks
   # 浏览器打开 https://zaodu.251273640.workers.dev/ ：只读大屏
   # 点右下角登录图标进入 /edit；登录后左任务右日期
   ```

`workers.dev` 若在国内网络被 DNS 污染，不必阻塞开发；先把 `workers.dev` 跑通。后续如已有托管在 Cloudflare 的域名，可在控制台 **Workers & Pages → zaodu → Settings → Domains & Routes → Add Custom Domain** 添加自定义域名，或在 `wrangler.jsonc` 增加 routes 配置（本项目默认不启用，以免引入额外前提）。

`dsh` 环境若提供 `dsh-plugin-deploy`，可用其 account 模式替代手工部署；当前环境未找到该插件，本项目本身也不依赖它。

Cloudflare Access 只在未来已有账号体系/教育邮箱时作为额外保护，不是本方案前提。

## 安全设计与取舍

### 1. PBKDF2 密码哈希

格式固定为：

```text
pbkdf2$迭代次数$salt$hash
```

- 算法：PBKDF2-HMAC-SHA-256；salt 16 字节；输出 32 字节；salt/hash 用 base64url 编码。
- 默认 `5000` 次迭代；当前允许范围 `1000-5000`。Worker 运行时 `PBKDF2_MAX_ITERATIONS`（当前 `5000`）限制单次校验的最高迭代次数，避免异常数据或因误配高迭代而撑爆 CPU。
- 为什么不是 OWASP 常见的高迭代：免费版单请求硬限制是 10ms CPU。高迭代会直接触发 1102；降低迭代的同时，用**256 位随机密码**补足离线猜测成本。密码是 32 随机字节的 base64url（43 个字符），即使哈希校验只有少量迭代，穷举密码本身也不可行。
- 为什么默认 5000：免费版单请求硬限制是 10ms CPU。本机 `wrangler dev` 的 PBKDF2 耗时样本（仅参考，噪声较大）为：1k≈4ms、5k≈4-7ms、10k≈38ms、20k≈67ms。因此实际选择必须用线上 Workers 数据确认；本次线上实测结果见下。
- **2026-12-17 线上实测结果**：创建 `test5k`、`test10k`、`test20k` 三个测试账号，各登录 2 次，共 6 次全部返回 HTTP 200；`wrangler tail` 抓到其中 5 条调用事件：
  - 5000 次：CPU 时间 2ms、6ms；
  - 10000 次：CPU 时间 5ms、9ms；
  - 20000 次：抓到 1 条 8ms（另一次请求返回 200 但 tail 本次未抓到事件）。
  - 没有出现 1102。考虑 10ms 硬限制，10k 最高 9ms 只剩约 1ms 余量，20k 样本也只剩约 2ms；按稳定优先原则最终选择 **5000**，并已把运行时上限与账号生成范围收紧到 5000。测试账号已删除，线上初始 `admin` 账号为 5000 次迭代。
  - 线上 `pbkdf2_verify` 日志里的 `durationMs` 在 Workers 中可能显示为 0，不能替代 Cloudflare 的 `cpuTime`。
- `--iterations 1000` 仅作为线上连 5k 都触发 CPU 超限时的应急选项，仍需实测；平时不要低于 5k。
- 迭代次数写在哈希格式里，所以“验证”使用账号自己的迭代次数。修改默认值或脚本参数只影响之后创建的账号；要让已有老师改用新迭代次数，重新运行 `teacher:new` 重置密码即可。

#### 复测流程（当前上限已收紧为 5000）

当前 `PBKDF2_MAX_ITERATIONS=5000`，所以创建 10k/20k 账号会被脚本拒绝，Worker 也会拒绝验证更高迭代的哈希。如果以后需要重新比较，按以下流程临时放宽并重新验证：

1. **临时放宽上限**：同时把 `src/auth.js` 中的 `PBKDF2_MAX_ITERATIONS` 和 `wrangler.jsonc` 中的同名变量改为 `20000`，然后重新部署；否则测试账号的迭代次数无法超过 5000。

2. 创建并写入 3 个测试账号（迭代分别为 5000/10000/20000），不要用真实老师账号做测试：

   ```bash
   npm run teacher:new -- --username test5k  --name "迭代测试" --iterations 5000  --out .wrangler/teacher-sql/test5k.sql
   npm run teacher:new -- --username test10k --name "迭代测试" --iterations 10000 --out .wrangler/teacher-sql/test10k.sql
   npm run teacher:new -- --username test20k --name "迭代测试" --iterations 20000 --out .wrangler/teacher-sql/test20k.sql
   npx wrangler d1 execute zaodu-db --remote --file=.wrangler/teacher-sql/test5k.sql
   npx wrangler d1 execute zaodu-db --remote --file=.wrangler/teacher-sql/test10k.sql
   npx wrangler d1 execute zaodu-db --remote --file=.wrangler/teacher-sql/test20k.sql
   ```

3. 一个终端持续看 Worker 的线上调用：

   ```bash
   npx wrangler tail --format json
   ```

   每次登录会看到日志 `{"event":"pbkdf2_verify","iterations":...,"durationMs":...}`。调用事件还会带 `cpuTime`（毫秒）和 `outcome`；**以 `cpuTime` / Workers Metrics 为准**。当前本机环境中 `wrangler tail` 建立连接约需 20 秒，建议启动 tail 后等 20 秒再发登录请求；tail 的 JSON 输出是依次拼接的 JSON 对象，可用脚本提取 `cpuTime`、`outcome`、`logs`。

4. 通过 `/edit` 登录页分别登录测试账号。登录有限流：每 IP 约 10 次/分钟、每用户名约 5 次/分钟（每 Cloudflare 节点近似计数），必要时等 60 秒再继续。

5. 选择上限的标准：多次登录的 `cpuTime` **明显低于 10ms**（至少留 2-3ms 余量），并且没有 `outcome` 为 CPU 超限的请求。不要只看单次最低值；在免费版上稳定可用比堆迭代次数重要。

6. 测完后，把 `src/auth.js` 与 `wrangler.jsonc` 的 `PBKDF2_MAX_ITERATIONS` 改回最终选定的上限并重新部署；删除测试账号：

   ```bash
   npx wrangler d1 execute zaodu-db --remote --command "DELETE FROM teachers WHERE username IN ('test5k','test10k','test20k');"
   ```

7. 如果连 5k 都出现 1102，可降到 `1000` 再实测；不要因此放开密码强度要求。

### 2. 会话：加密 Cookie + 版本校验

- Cookie 名 `zaodu_session`，值格式 `v1.<iv>.<ciphertext>`，AES-256-GCM 加密并带认证标签，明文包含老师 id、用户名、会话版本、签发时间、过期时间。明文不可被客户端读取（HttpOnly）也不可被篡改（GCM 校验）。
- 属性：`HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=1800`。HTTPS 下带 `Secure`，本地 HTTP 开发时不带，便于本地浏览器登录。
- 会话密钥来自 Worker Secret `SESSION_SECRET`，最少 32 字符；推荐 `crypto.randomBytes(32).toString("base64url")`。缺失时登录/会话接口返回 503，静态页和公开任务列表仍只读可用。
- `SESSION_TTL_MINUTES` 默认 30，允许范围 5-60。每次成功的会话校验/写入都会重新签发 Cookie，实现滑动不活动续期。公开 `GET /api/tasks` 不续期；编辑页启动时通过 `/api/auth/session` 自动恢复会话。
- 没有 Session 表或 KV。`teachers.session_version` 会在退出登录、重置密码时递增；每次鉴权还会查一次 teachers 表，版本不匹配即拒绝。因此退出后旧 Cookie 服务端也不可用，而不仅仅是浏览器删掉 Cookie。
- 取舍：退出会使用该老师的所有会话失效（而不是只退出当前设备），实现简单，不需要会话清单；代价是老师在别处也要重新登录。也可以删除老师行立即让其会话失效。
- 由于无状态签名本质上仍可能被复制，Cookie 泄露的窗口最长是当前会话剩余 TTL；`HttpOnly`、`Secure`、短 TTL 和退出即版本递增共同缩小这个窗口。
- 编辑页前端有本地计时器，到期会弹出登录层并锁定编辑，未保存草稿仍留在页面上；最终判定始终以服务端 `exp` 和数据库版本校验为准。客户端时钟偏差可能导致界面早/晚锁定，不会造成未授权写入。刷新页面会重新检查 `/api/auth/session`，过期后必须重新输入密码。

### 3. 登录防爆破

- 首选 Workers Rate Limiting Binding：
  - `LOGIN_IP_LIMITER`：每 IP 每 60 秒 10 次；
  - `LOGIN_USER_LIMITER`：每用户名每 60 秒 5 次；
  - 每个 Cloudflare 节点独立、近似计数，不是全局严格锁。登录失败和成功都会消耗计数。
- 这是按登录频率极低、密码为 256 位随机的场景设计的；若学校多台设备共享出口 IP，10 次/分钟仍足够日常使用，但不适合高并发登录。
- 如果当前账号/计划不提供该 Binding：删除 `wrangler.jsonc` 的 `ratelimits` 配置后，代码会在两个绑定都不存在时自动改用 `login_limits` 表：
  - 每 IP 15 分钟内最多 10 次失败；
  - 每用户名 15 分钟内最多 5 次失败；
  - 失败后写入 D1，成功登录会清理该用户名计数。代价是每次失败多写 D1，CPU/写入额度高于 Binding，因此仅在 Binding 不可用时使用。
- 登录错误统一返回“用户名或密码错误”，不返回账号是否存在；但未对不存在的用户名做等时 PBKDF2 假校验，以节省免费版 CPU。用户名不被当作秘密，密码为高熵随机值。
- 密码不由老师自行选择，管理员脚本生成 43 字符随机密码，只在终端打印一次，SQL 文件只存哈希。通过私密渠道交付，建议用密码管理器或一次性纸条；共用大屏浏览器不要保存密码。

### 4. CSRF、CSP 与 XSS

- 所有变更请求先验证登录（需要登录的路由）再验证同源 `Origin`；由浏览器跨站发起的写请求会被拒绝。登录和退出也检查同源。
- Cookie 使用 `SameSite=Lax`；登录请求要求 JSON。
- `public/_headers` 设置了 `X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy` 和 CSP；`/edit` 同样受这些响应头保护。
- 由于原页面是单文件内联脚本/样式，CSP 里保留了 `'unsafe-inline'`（脚本仅本站与内联，样式内联 + Google Fonts）；这不如完全 nonce-based CSP 严格，但页面没有使用 `innerHTML`/`eval` 等注入点，D1 内容都用 `textContent` 渲染，编辑页的 textarea 也通过 `.value` 设置。
- 没有引入 CORS；浏览器只能从本站同源调用 API。
- 外部 Google Fonts 如被网络阻断，页面会自动退回本地字体；不影响登录/任务/分贝功能。

### 5. 班级共用大屏

- 大屏页面始终不写 D1，登录只发生在独立编辑页；大屏里的行内编辑只是当前页面的临时修改，不会保存，点击“恢复默认”或刷新页面即恢复为 D1 中老师布置的任务，因此不会出现“登录后行内可保存”的状态。
- 老师在编辑页登录，完成后通过红色“退出登录”返回大屏并清除 Cookie/递增会话版本。大屏页本身不显示退出按钮，也不主动检查会话。
- 编辑页在页面刷新时如发现有效会话会直接恢复编辑；所以**离开共用设备前仍必须主动退出登录**。会话默认 30 分钟不活动过期，退出后旧 Cookie 立刻失效。
- “恢复默认”在大屏是放弃临时修改并重新读取今天的已保存任务；在编辑页是重新读取当前日期已保存的任务，两者都不写入固定默认文本。
- 未登录时编辑页不会显示任务编辑界面；无公开注册。编辑页的日期切换、保存、恢复默认和退出登录都有忙碌状态，避免并发误操作。
- 右下角设置齿轮打开设置弹层，设置项（每日金句来源、一言API 云端开关与金句类型、两栏左右位置）保存在本机 Cookie，不写入 D1、不需要登录；只影响当前浏览器的大屏展示。弹层“关于”页仅展示说明与外部链接，不发起网络请求、不写数据。全屏按钮只调用浏览器 Fullscreen API，不写入任何数据，按 `Esc` 退出全屏时图标与提示会同步恢复。
- 一言金句默认由页面从本地 `public/hitokoto-data.js` 即时随机返回（无网络延迟、无加载占位）；只有开启“从一言服务器获取”时才经 Worker `/api/quote?source=cloud` 请求外部服务，失败回退本地句子库。本地数据也不可用时前端使用内置“人民日报”金句回退。

## 分贝检测

- 仍由原有 `AudioContext` + `AnalyserNode` 在浏览器本地计算 RMS/dB 与频谱动画；没有上传音频的 API，Worker 也不接收/保存音频。
- 页面不再提供“开启麦克风”按钮：初次进入时分贝球区域显示“开始”按钮；点击“开始”自动申请麦克风权限，授权成功后隐藏“开始”并显示、启动分贝球。
- 检测中（麦克风或演示模式）标题栏显示“停止检测”，点击后停止动画并释放麦克风轨道；麦克风被拔出或系统收回权限时通过轨道 `ended` 事件自动停止并提示重新开始。
- 创建 `AudioContext` 后若状态为 `suspended` 会先 `resume()` 再取数据，避免部分浏览器（尤其 Safari）异步授权后分析结果恒为 0。
- 频谱柱高度按容器高度百分比渲染（约 2%–100%），随容器自适应；音量平滑、峰值保持与 35/55/75 分档阈值逻辑不变。
- 权限被拒、无设备或被占用时保留“开始”按钮供重试，并在状态栏给出对应提示；“演示模式”仍可独立开启，演示时同样显示分贝球。
- 麦克风要求安全上下文：HTTPS 或 localhost。页面会分别提示：非 HTTPS、浏览器不支持 Web Audio、无麦克风/麦克风被拒、设备被占用、其他失败；演示模式不依赖麦克风权限。
- 编辑任务、按日期保存、退出登录不影响分贝演示模式；音频功能不写 D1。

## 免费额度与错误排查

以 Cloudflare 当前免费计划为准（截至本文编写时官方文档）：

- Workers Free：每天 100,000 次 Worker 请求；每次调用 10ms CPU；静态资源请求免费且不计入这 100k（动态 API 才计数）。D1 免费计划包含每天 5,000,000 行读取、100,000 行写入。具体数值以控制台为准。
- 登录频率低只降低每日总请求量，**不会放宽单次请求 10ms CPU 硬限制**。所以 PBKDF2 迭代次数必须按单次调用实测，而不是按月总量估算。
- 错误 `1102`：Worker 超过 CPU 或内存等资源限制。若出现在登录附近，优先怀疑 PBKDF2 迭代过高；也可能是异常数据/循环。用 `wrangler tail --format json` 看 `outcome`、`cpuTime` 与 `pbkdf2_verify` 日志，或在控制台 **Workers & Pages → zaodu → Metrics** 看 Invocation Statuses 的 Exceeded resources。
- 错误 `1027`：Workers 免费版每日请求配额超限。它不是 PBKDF2 迭代导致的 CPU 问题。检查请求量、爬虫/扫描请求和 API 调用次数；静态大屏页的静态资源请求不计入 Worker 请求。若确为异常流量，可再在 Cloudflare 上配置规则，但优先保持简单、不要因此升级付费。
- 本地 CPU 监控可用 `wrangler dev` 日志和 Node 性能分析；线上以 Workers Metrics 和 `wrangler tail` 为准。本次已通过本机 Wrangler OAuth 登录使用 `wrangler tail --format json` 获取线上 `cpuTime`，见 PBKDF2 实测结果。

## 测试与验收

本地已执行的命令与结果：

```bash
npm test
# 6 项通过：哈希格式/迭代/错误密钥/篡改/过期限制等

# 需要先 npm run dev；本机可直接用已有的本地测试账号输出文件
SMOKE_USERNAME=demo SMOKE_PASSWORD_FILE=.wrangler/local-demo-teacher.txt npm run test:smoke
# 已通过：大屏、/edit、GET /api/tasks、非法日期 400、
# 未登录写入/新建/读取日期列表 401、错误密码 401、登录 Cookie 属性、
# 会话续期、日期列表、按日期保存/读取、日期隔离、
# 新建/单条更新/删除、日期列表计数、测试日期清理、
# 退出后旧 Cookie 401

XDG_CONFIG_HOME="$PWD/.wrangler-config" npx wrangler deploy --dry-run --outdir .wrangler/dry-run-out
# 通过：读取 4 个静态资源，Worker 打包约 30.87 KiB（gzip 7.68 KiB）

# 在全新 SQLite 数据库顺序执行 0001_init.sql + 0002_task_dates.sql
# 已通过：初始三条任务落在当天，两个日期索引都存在
```

浏览器验收（本地 Chromium，Playwright 为临时工具，未加入项目依赖）：

- 大屏不写 D1、任务可临时修改并“恢复默认”重新读取今天任务；全屏仅切换本地显示；设置弹层（金句来源、两栏位置）保存到 Cookie；“关于”页展示开源仓库与一言句子库来源链接，并注明本网页由 AI 生成。
- 从大屏登录图标进入 `/edit`，未登录时显示登录页。
- 登录后左侧任务、右侧日期；今天默认选中；日期列表可切换；日期输入可指定远期日期。
- 为测试日期保存、读取、右侧数量更新；“恢复默认”恢复该日期已保存任务；删除和清理测试任务。
- 编辑页添加/删除任务、过滤空白任务行、按日期保存均正常。
- 修改今天任务并退出后，大屏立即展示新内容；重新登录后可恢复。
- 有效会话下刷新编辑页自动进入；会话过期时锁屏并保留草稿；重新登录后草稿仍在并可继续保存。
- 浏览器 page error / console error 均为 0。

截图位于 `.wrangler/screenshots/`（仅本地，不参与部署），包括 `main-readonly-date.png`、`edit-login.png`、`edit-today.png`、`edit-future-date.png`、`edit-session-expired.png`、`main-updated-date.png` 等。

### 线上验收（2026-12-17）

对 **https://zaodu.251273640.workers.dev** 执行：

- `/` 返回 200，`/edit` 返回 200。
- `GET /api/tasks` 返回 200（初始 3 条任务）。
- 未登录 `PUT /api/tasks` 返回 401。
- 初始管理员 `admin` 登录返回 200，Cookie 带 `Secure`；`/api/auth/session`、`/api/task-dates` 均返回 200。
- 给 `2099-11-30` 保存 2 条任务，读取结果正确；当天任务保持不变；删除测试任务后该日期任务数为 0；退出后旧 Cookie 写入返回 401。
- PBKDF2 测试：`test5k/test10k/test20k` 用 `wrangler tail` 实测，结果见上；测试账号已删除。
- 验收用 `2099-11-30` 的数据已清理。

验收对照（最终）：

- `/` 静态页：线上 200，只读。
- `/edit` 编辑页：线上 200，未登录时显示登录页；有效会话自动进入。
- `GET /api/tasks`：线上 200，按日期返回。
- 未登录写接口：`PUT /api/tasks`、`POST /api/tasks`、`GET /api/task-dates` 等返回 401。
- 登录后可写：线上通过。
- 退出后会话失效：旧 Cookie 再写返回 401（服务端版本校验）。
- D1 migration：本地和远程 0001 + 0002 均成功。
- `wrangler dev`：本地可跑通；线上已部署。

## 已知限制与取舍

- 原页面 `localStorage` 里的旧任务不会自动迁移；D1 从 migration 当天的三条初始任务开始，之后按日期布置。
- `GET /api/tasks?date=...` 是公开读取接口，便于以后扩展“大屏看指定日期”；任务内容不应放入敏感信息。
- 退出登录会让该老师的全部会话失效（版本递增机制的结果），不是只退出当前浏览器。
- 编辑页刷新/关闭时如果有未保存修改会尽量提示；浏览器自身的刷新/关闭提示不可被网页完全控制。
- “恢复默认”只重新读取 D1 中该日期已保存的任务；该日期从未保存过任务时会回到空白编辑页。
- 大屏跨日切换依赖浏览器定时器和北京时间日期；浏览器标签被长时间挂起时，下次定时器触发或刷新后才会切换。
- 分贝值是把浏览器麦克风 RMS 映射到 0–100 的估算相对值（-60～0 dBFS 线性映射），不是经校准的声级计；不同设备/增益下读数可能不同，35/55/75 分档阈值可按教室环境调整。
- “峰值”为本次检测开始以来的最大值，不会自动衰减，停止检测后清零。
- “人民日报”“英文金句”与“一言API”本地句子库均为页面/Worker 内置数据；英文金句附中文翻译与作者/出处，出处中的 `Proverb` 表示英语谚语。本地一言句子库取自 `hitokoto-osc/sentences-bundle` 的全部 12 类（a–l，约 7700 条），经关键词与作品来源筛选后随项目放在 `data/hitokoto/`；运行 `npm run quotes:build` 可重新生成页面即时读取的 `public/hitokoto-data.js`（Worker 直接读取 `data/hitokoto/*.json`）。默认不联网；开启“从一言服务器获取”后才请求 `v1.hitokoto.cn`。
- 全屏按钮依赖浏览器 Fullscreen API；个别浏览器/嵌入式页面可能禁止全屏，此时会禁用按钮或提示改用 F11；按 `Esc` 退出全屏后按钮状态会通过 `fullscreenchange` 事件同步。
- 设置保存在当前浏览器的 Cookie 中，清除站点数据、更换设备或使用不同浏览器不会同步；Cookie 被禁用时设置只在当前页面生效并会有提示。
- 单文件内联样式/脚本使 CSP 仍需 `'unsafe-inline'`；如未来拆出独立 JS/CSS，可进一步收紧 CSP。
- PBKDF2 当前上限固定为 5000（线上实测后的选择）；要测试 10k/20k 需临时放宽 `src/auth.js` 和 `wrangler.jsonc` 的 `PBKDF2_MAX_ITERATIONS` 并重新部署，不能只改创建脚本参数。
- 页面静态资源通过 workers.dev 提供；建议优先在真实教室网络验证，再从可选自定义域名方案中选择是否需要额外域名。

## 后续需要你完成的事情

部署、远程 migration、密钥、初始老师账号、线上验收和 PBKDF2 实测均已完成。现在线上只有初始管理员账号，接下来由你决定：

1. **首次登录**：打开 https://zaodu.251273640.workers.dev/edit ，用 `admin` 登录。一次性密码保存在本机 `.wrangler/production/admin-teacher.txt`（不要提交或外发）。如果希望重置密码或换用户名，运行 `npm run teacher:new` 后执行生成的 SQL（会同时让旧会话失效）。
2. **给真实老师建号**：按“老师账号管理”一节为每位老师创建独立账号，避免共用 `admin`。确认 `admin` 不再需要后可删除。
3. **可选自定义域名**：当前使用 workers.dev。国内某些网络存在 DNS 污染风险，但目前测试可访问；如需更稳，可将已有域名托管到 Cloudflare 后添加 Custom Domain，不需要 Cloudflare Access。
4. **不要提交**：`.dev.vars`、`.wrangler/` 下的密码文件/凭据、`wrangler.jsonc` 以外的任何本机导出都不要提交。`wrangler` 的 OAuth 凭证在用户目录，不在项目仓库中。
5. 当前线上 Worker 使用的是已登录账号的 OAuth 凭证部署，未使用 API Token。换机器部署时需要重新 `wrangler login` 或设置 API Token。

测试账号 `test5k/test10k/test20k` 已删除。本地测试账号 `demo` 只用于本机 `wrangler dev`，不要把本地 `.dev.vars`、`.wrangler/` 下的密码文件用于线上。

## 参考

- Workers Static Assets 配置：https://developers.cloudflare.com/workers/static-assets/binding/
- Workers Rate Limiting Binding：https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- Workers 免费计划限额：https://developers.cloudflare.com/workers/platform/limits/
- Workers 错误码（1027/1102）：https://developers.cloudflare.com/workers/observability/errors/
- Workers 价格与 D1 免费额度：https://developers.cloudflare.com/workers/platform/pricing/
