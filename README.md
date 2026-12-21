# 晨读时光 · 早读大屏

面向高中班级大屏的早读任务展示与音量监测应用，基于 **Cloudflare Workers + D1 + 原生静态页面** 部署，无需前端构建工具。

- 在线大屏：<https://zaodu.251273640.workers.dev>
- 开源仓库：<https://github.com/dyf189/morning-reading>

## 功能

- **早读任务大屏**：按北京时间（Asia/Shanghai）展示当天老师布置的早读任务；任务文字支持课堂临时修改（不写回服务器），可一键恢复默认。
- **老师编辑页**：`/edit` 登录后按日期管理任务，支持日期切换、整体保存、单条增删，每天最多 6 条、每条最多 200 字。
- **每日金句**：支持“一言API / 人民日报 / 英文金句 / 混合”四种来源；其中“混合”为完全随机，每次随机选择来源及句子（来源顺序不固定，可出现连续同一来源）；一言默认从内置本地句子库即时读取（无需联网、无加载等待），可在设置中勾选全部 12 类金句类型，并按需开启“从一言服务器获取”（默认关闭，失败自动回退本地）。
- **分贝检测**：浏览器 Web Audio API 本地实时计算 RMS 分贝与频谱，音频不上传；支持麦克风检测与演示模式。默认在点击分贝仪「开始」（麦克风连接成功后）或「演示模式」时同步开始早读计时，可在设置 → 通用中关闭。
- **大屏设置**：分为“个性化 / 通用 / 关于”三页，无需登录即可调整每日金句来源、一言 API 选项、金句类型、分贝栏/任务栏左右布局及分贝仪同步开始早读计时；设置保存在本机 Cookie。
- **关于与开源许可证**：关于页展示项目说明、链接与“开源许可证”菜单，可点击在本页面内查看本项目与一言句子库的 AGPL-3.0 许可证全文。
- **其他**：全屏按钮、倒计时器、跨零点自动切换日期、响应式大屏布局。

## 技术栈

- 后端：Cloudflare Workers（`src/index.js`）+ D1（任务/教师/登录限流）
- 鉴权：PBKDF2 密码哈希 + AES-GCM 加密会话 Cookie，管理员手动建号
- 前端：单文件内联 HTML/CSS/JS（`public/index.html`、`public/edit.html`）
- 金句数据：筛选后的本地一言句子库（`data/hitokoto/*.json`），页面通过 `public/hitokoto-data.js` 同步读取

## 目录结构

```text
早读/
├─ public/
│  ├─ index.html              # 大屏：任务展示、分贝检测、设置/关于/许可证
│  ├─ edit.html               # 编辑页：登录、按日期布置任务
│  ├─ hitokoto-data.js        # 生成的本地金句数据（页面即时读取）
│  ├─ licenses/
│  │  └─ agpl-3.0.txt         # AGPL-3.0 许可证全文
│  ├─ _headers                # 缓存/安全响应头与 CSP
│  └─ .assetsignore           # 避免误发布非静态文件
├─ src/
│  ├─ index.js                # Worker 路由、D1、任务 API、一言 API 代理
│  └─ auth.js                 # PBKDF2、会话加密、Cookie 工具
├─ data/hitokoto/*.json       # 本地一言句子库：a–l 共 12 类（已筛选）
├─ migrations/                # D1 数据库迁移
├─ scripts/
│  ├─ build-quote-data.mjs    # 生成 public/hitokoto-data.js
│  ├─ create-teacher.mjs      # 创建/重置老师账号
│  └─ smoke-test.mjs          # 本地 API 冒烟测试
├─ test/
│  ├─ auth.test.mjs
│  └─ quote.test.mjs
├─ docs/tauri-preparation.md  # Tauri 离线桌面端移植准备
├─ prompt/README.md           # 原详细说明/开发记录（已移至 prompt）
├─ LICENSE                    # 本项目 AGPL-3.0 许可证
├─ wrangler.jsonc
├─ package.json
└─ README.md
```

## 本地运行

要求 Node.js `>= 22.19.0`。

```bash
npm ci

# 配置本地密钥（示例文件见 .dev.vars.example）
cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，把 SESSION_SECRET 改成至少 32 字符的随机字符串

npm run db:migrate:local

# 创建本地老师账号（终端会打印一次性密码及 SQL 路径）
npm run teacher:new -- --username demo --name "测试老师" --iterations 5000
npx wrangler d1 execute zaodu-db --local --file=.wrangler/teacher-sql/create-demo.sql

npm run dev
# 大屏： http://127.0.0.1:8787/
# 编辑页：http://127.0.0.1:8787/edit
```

如果本机 `~/.config/.wrangler` 不可写，可设置 `XDG_CONFIG_HOME="$PWD/.wrangler-config"` 后再运行 Wrangler 命令。

## 测试

```bash
npm test            # Node 内置测试（鉴权、本地一言库与云端代理）
npm run test:smoke  # 本地 API 冒烟测试（需本地 dev 服务）
```

修改 `data/hitokoto/*.json` 后，运行以下命令重新生成页面即时读取的数据脚本：

```bash
npm run quotes:build
```

## 部署

1. 配置 Cloudflare 账号并创建 D1 数据库（`wrangler.jsonc` 中已配置 `zaodu` / `zaodu-db`）。
2. 设置会话密钥：`npx wrangler secret put SESSION_SECRET`。
3. 执行远程迁移：`npm run db:migrate:remote`。
4. 部署：`npm run deploy`。

接口约定、限流与会话规则等细节见 [`prompt/README.md`](prompt/README.md)；桌面端规划见 [`docs/tauri-preparation.md`](docs/tauri-preparation.md)。

## 每日金句数据说明

- 本地数据位于 `data/hitokoto/`，对应一言（hitokoto-osc/sentences-bundle）全部 12 个类型：
  `a` 动画、`b` 漫画、`c` 游戏、`d` 文学、`e` 原创、`f` 网络、`g` 其他、`h` 影视、`i` 诗词、`j` 网易云、`k` 哲学、`l` 抖机灵。
- 数据已按内容与来源规则筛选，去除恋爱/言情/BL/成人、色情低俗、暴力自残、政治宗教、低质网络梗等不适合高中生积累的句子；游戏、影视、动漫等不整类屏蔽，保留其中适合的句子。
- 页面默认从 `public/hitokoto-data.js` 即时随机读取；也支持在“设置 → 个性化”中开启“从一言服务器获取”，由 Worker `/api/quote?source=cloud&types=...` 代理请求 `v1.hitokoto.cn`，失败时自动回退本地。
- 本地模式不发起外部网络请求；本地金句类型默认勾选文学、诗词、哲学，可自由勾选其余类型。

## 开源许可证

本项目采用 **GNU AGPL-3.0（GNU Affero General Public License v3.0）**，作者署名 **dyf189**。由于仓库内直接分发经筛选的一言句子库（同样为 AGPL-3.0），本仓库整体按 AGPL-3.0 发布。

- 本项目许可证全文：[`LICENSE`](LICENSE) / [`public/licenses/agpl-3.0.txt`](public/licenses/agpl-3.0.txt)
- 一言句子库来源：[`hitokoto-osc/sentences-bundle`](https://github.com/hitokoto-osc/sentences-bundle)，许可证全文：[`public/licenses/agpl-3.0.txt`](public/licenses/agpl-3.0.txt)
- 页面查看：设置 → 关于 → 开源许可证 → “晨读时光（本项目）”或“一言句子库（hitokoto-osc/sentences-bundle）”

> AGPL-3.0 要求分发衍生作品及通过远程网络对外提供服务时，按许可证条款提供对应源代码并保留许可声明。完整条款以页面内许可证全文为准。
