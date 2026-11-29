# PCDE · PawPrint Collar App

**GitHub Pages：<https://unicoursium.github.io/InE_SC/>**

宠物项圈实验 App。Pages 静态版可在支持 Web Bluetooth 的浏览器中直接连接 **PCDE-01**，接收真实数据，并在本机保存观测与每日统计。原有 Mac Python 网关和可选云端后端也保留在仓库中。

## 目录

```text
web/                 网页源码：HTML / CSS / 原生 JavaScript
scripts/             Pages 构建、子路径预览、可选 Worker 构建
gateway/             Mac BLE + Python 本机网关（Pages 不运行它）
worker/              可选 Cloudflare Worker 后端
drizzle/             可选后端数据库迁移
tests/               软件测试；fixtures 中仅有人工构造的协议数据
docs/                对接与部署说明
.github/workflows/   main 推送后测试、构建、部署 Pages
dist/pages/          自动生成的 Pages 产物，不提交
dist/server/         自动生成的 Worker 产物，不提交
```

## 本地预览 Pages

使用 Node.js 24；项目不需要安装第三方 npm 包。

```sh
npm test
npm run build
npm run dev
```

打开 **http://127.0.0.1:4173/InE_SC/**。该预览故意保留仓库子路径，便于发现部署到项目 Pages 后的资源路径错误。

## 本机预览 + 后端（诊所搜索、AI）

```sh
npm run dev:local
```

打开 **http://127.0.0.1:4174/InE_SC/**。这是软件组完整 App 流程与真实项圈的结合版：登录／注册 → 新手引导 → 浏览器蓝牙连接 PCDE-01，接口由本机运行的软件组 Worker 提供。

- **账号**：保存在本机 SQLite（`data/local-app.sqlite3`，已被 git 忽略）。本机不发真实邮件，注册和重置密码的验证码显示在 **http://127.0.0.1:4174/__local__/mail**。
- **狗狗数据**：只来自真实项圈。登录页不提供 Mochi 测试账号和 Demo；新手引导中的示例水球是教学演示，带 Demo 标记，结束后恢复真实状态。
- **预置资料（可选）**：`data/local-profile-seeds.json`（已被 git 忽略）可按用户名给账号预置宠物资料和头像，登录时每个浏览器套用一次，之后在 App 里的修改会保留。只含主人填写的资料，不含读数或病历。
- **Find a Clinic**：使用公开的 OpenStreetMap 服务，不需要密钥。
- **AI 对话、语音转写、病历扫描**：登录后可用，需要在项目根目录的 `.env` 中填写 `OPENAI_API_KEY`（已被 git 忽略）。密钥只在本机服务端使用，不会进入网页或 Pages 产物。
- 服务只监听 127.0.0.1。支付仍是模拟结账。本机预览不会连到线上后端。GitHub Pages 线上版的账号、AI 与诊所检索由 Cloudflare 上的后端提供，见 [部署说明](docs/DEPLOYMENT.md)。

## 连接项圈

1. PCDE-01 保持供电并运行本项目所兼容的 BLE v1 固件。
2. 使用支持 Web Bluetooth 的 Chrome／Edge，打开 HTTPS Pages 地址或本机预览。
3. Device → Connect，在设备选择器中选择 PCDE-01。
4. 在 Device 的连接详情里可确认狗狗佩戴，Settings → Privacy 可导出项圈 CSV。桌面测试不要勾选狗狗佩戴确认。没有有效结果时显示空缺，不使用 Demo 数值补齐。

网页每秒读取汇总；PPG 模块约每四秒更新一次读取。首次连接需要用户操作浏览器蓝牙选择器。Safari、部分 iPhone 和内嵌浏览器可能不支持此 API，页面会明确说明。

数据保存在**当前浏览器的 IndexedDB**，不上传 GitHub。最近最多约 10,000 包保留用于 CSV 导出，每日汇总另外持久保存。清理站点数据会删除本机记录；浏览器关闭或断线时没有板载历史补传。请勿同时让 Python 网关和浏览器争用同一项圈连接。

## 自动部署与提交

每个完整改动先做本地 commit。收到明确的 GitHub 同步要求后，再 push 到 `main`。GitHub Actions 自动运行测试、构建 `dist/pages/` 并部署 Pages。仓库的 Pages 发布源应为 **GitHub Actions**。

```sh
git add <修改的文件>
git commit -m "说明本次改动"
git push origin main
```

## 功能范围

- Pages 可用：真实 BLE 订阅、CRC 分片重组、心率／温度与行为候选、断线与过期状态、本机记录、CSV、保守静止推断和实验性个体基线比较。
- 需要独立后端：正式账号、邮件、AI／语音服务、医院检索、云端遥测上传和真实支付。Pages 不提供这些服务，也不存放云端密钥。
- 睡眠、候选行为、PPG 犬用准确度与模式分数仍需实物和犬用验证；分数不是医学诊断。不要把数值稳定等同于准确。
- 浏览器原生 BLE 路径已用跨语言协议样例和模拟 GATT 测试验证；其真实硬件兼容性仍需在支持的浏览器中复测。

Mac 网关：双击 `启动真实项圈App.command`，访问 http://127.0.0.1:8767/ 。可选后端构建：`npm run build:worker`。原软件组演示预览：`npm run dev:cloud`。

## 来源与文档

本项目基于软件组 [ZipeiWeng/PCDE-App](https://github.com/ZipeiWeng/PCDE-App) 的公开源码，保留原提交历史，增加 PCDE-01 实机对接和 Pages 支持。

- [部署说明](docs/DEPLOYMENT.md)
- [硬件对接与算法边界](docs/hardware/INTEGRATION_中文.md)
- [原软件组交接说明](docs/UPSTREAM_README.md)
