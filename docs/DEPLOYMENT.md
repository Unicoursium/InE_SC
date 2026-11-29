# GitHub Pages 部署

仓库：`Unicoursium/InE_SC`，发布地址：`https://unicoursium.github.io/InE_SC/`。

## 自动流程

`main` push → Node.js 24 → `npm test` → `npm run build` → 上传 `dist/pages/` → GitHub Pages。

Workflow 为 `.github/workflows/pages.yml`。Settings → Pages → Build and deployment → Source 应设为 **GitHub Actions**。不要将 `gateway/`、整个仓库或 Python 数据目录当作网站发布目录。

## 静态与后端的区别

Pages 只提供 HTML/CSS/JavaScript。构建时给 index.html 添加 `pcde-pages` 标记，让 App 使用浏览器原生蓝牙和本机 IndexedDB；没有标记的可选云端部署仍使用原来的账号和 API 逻辑。Mac 网关仍通过进程专属 token 标记启用。

未配置后端时（没有 `scripts/pages-backend.json`），Pages 版的 `/api/` 服务不会假装成功：账号、AI、语音、医院检索等需要后端的请求会明确报告未配置，不会把健康请求发送到不存在的 github.io API。配置了后端时，这些请求发往该后端，见文末。

所有网页资源使用相对路径，适配 `/InE_SC/`。`npm run dev` 使用同一子路径进行预览。

## 浏览器蓝牙

要求安全上下文（HTTPS 或本机 localhost）和用户点击。通过名称 `PCDE-01` 与服务 UUID 选择设备、订阅指定特征，按 8 个通知分片组装 100 字节包并检查 CRC32。

仅保存 CRC 正确、字段合法的包。心率零与温度缺失哨兵不伪装成测量；数据过期清空实时生理值。数值稳定检查、静止推断和基线覆盖门槛沿用网关的工程规则，不代表临床效度。表面温度、可能睡眠、候选步数均需在宠物实际佩戴条件下验证。

原生浏览器路径使用软件和跨语言协议测试验证；没有把模拟 GATT 测试描述为真实项圈连接测试。实际连接请使用支持 Web Bluetooth 的 Chrome / Edge。后台标签页的调度与连接可靠性由浏览器限制，不能当作全天候离线记录设备。

## 数据与密钥

- 不发布 `.env`、`data/`、`local-validation/`、数据库、上传密钥或个人实测截图。
- Pages 源码和构建产物中不含生产密钥；原有后端 `.env.example` 只是占位清单。
- 本机浏览器数据不会自动迁移到云端或另一浏览器。
- 网页只保留最近约 10,000 包用于导出，日汇总另存；不承诺无限原始数据保留。

## 官方说明

- https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages
- https://developer.chrome.com/docs/capabilities/bluetooth

## 前端在 GitHub Pages，后端在 Cloudflare

网页仍然只发布在 GitHub Pages。账号、AI 与诊所检索由 Cloudflare 上的 Worker 提供，项圈由浏览器蓝牙直连。

- `scripts/pages-backend.json`（公开信息，无密钥）：`apiBase` 是后端地址，`showcase` 是登录页 Recent 里默认列出的展示账号。`npm run build` 读取它，在 index.html 写入 `pcde-backend` 与 `pcde-showcase-account` 标记。删掉这个文件，Pages 就回到纯静态、无后端。
- `npm run dev` 与 `npm run dev:local` 不读取该文件，本机预览不会连到线上后端。
- 后端：`wrangler.jsonc`（Worker 名 `pawprint`，D1 绑定 `AUTH_DB`，迁移目录 `drizzle/`）。`npm run build:cloud` 生成不含网页文件的 Worker；`npx wrangler@4 deploy` 部署；`npx wrangler@4 d1 migrations apply pawprint --remote` 建表。
- 跨域：Worker 只接受 `FRONTEND_ORIGIN` 这一个来源的浏览器请求（当前为 Pages 的自定义域名 `https://pawprint.unicoy.uk`；更换域名时须同步修改并重新部署），登录 Cookie 使用 `SameSite=None; Partitioned`。访问 Worker 的非 `/api/` 路径会跳转到 `FRONTEND_URL`。
- 展示账号：`SHOWCASE_ACCOUNT_ID` 指定的那一个账号可以在登录页免密码进入；删掉该变量即恢复为需要密码。
- 密钥只用 `npx wrangler@4 secret put <名称>` 录入，不写进仓库或网页：`AUTH_SECRET`（必需）、`OPENAI_API_KEY`（AI）、`RESEND_API_KEY` 与 `AUTH_EMAIL_FROM`（注册与找回密码的验证邮件）。
- 预置宠物资料：部署机器上若有 `data/local-profile-seeds.json`（被 git 忽略），`build:cloud` 会把它嵌入 Worker，登录后的对应账号可从 `/api/profile-seed` 取回资料与头像；仓库和 Pages 产物里都没有这些内容。
- 未录入邮件密钥时不能注册新账号。
