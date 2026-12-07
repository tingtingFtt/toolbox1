# 网页 Google 登录（无需自建后端）

本站默认客户端现已接入 Firebase Authentication，完整行为见 [Firebase 登录说明](firebase-login.md)。下面保留独立 Google Drive 授权的配置与限制说明。

入口：设置 → 网盘同步与回滚 → Google Drive → **Google 登录**。

默认通过 Google Identity Services 官方弹窗选择账号并授权。静态 GitHub Pages 可直接使用，不需要授权服务地址或客户端密钥。界面已移除高级设置、自定义客户端输入和整页跳转入口。历史跳转回调保留兼容，见 [整页跳转说明](google-redirect-login.md)。

## 管理员一次性配置

1. 在 Google Cloud 项目启用 **Google Drive API**，配置 OAuth 同意屏幕，创建 **Web 应用** OAuth 客户端。
2. 添加已获授权的 JavaScript 来源：`https://tingtingftt.github.io`。来源不带 `/toolbox1/` 路径；本地开发需另外添加实际来源，例如 `http://localhost:3000`。测试模式需将使用账号加入测试用户；对外提供服务需按 Google 要求配置发布状态。
3. 配置公开客户端 ID，任选一种：
   - 仓库根目录 `google-oauth.config.json` 的 `clientId` 填入以 `.apps.googleusercontent.com` 结尾的 ID；提交后 Pages 自动重新部署。
   - GitHub 仓库 Actions 变量 `GOOGLE_CLIENT_ID` 填入同一公开 ID，然后重新部署 Pages。
   - 手动构建可用 `VITE_GOOGLE_CLIENT_ID` 环境变量。构建变量优先于 JSON 文件。
4. 部署后，使用者直接点击 **Google 登录**。允许弹窗，选择账号并授予 Drive 应用数据权限。

当前仓库已填入管理员提供的公开客户端 ID。客户端 ID 是公开标识，**客户端密钥不能写入网页、此 JSON 或公开构建变量**。管理员修改客户端 ID 时使用仓库配置或构建变量，普通用户无需填写。

## 备份和会话

- 只请求 `drive.appdata`，沿用现有加密备份、恢复与分块续传。切换 OAuth 应用可能看到不同的应用数据空间；跨设备恢复需同一 OAuth 应用、Google 账号、备份空间及加密密码/密钥。
- access token 只保留在内存，不写入 localStorage、sessionStorage 或 IndexedDB。刷新页面或授权到期需重新登录，不保存 refresh token。
- 用户点击时同步打开官方弹窗；加载失败可重试，取消或拦截会显示提示。切换账号或断开连接后，旧弹窗回调不会重新建立会话。
- 浏览器需要能够访问 Google。若自行设置 Cross-Origin-Opener-Policy，按 Google 文档配置允许登录弹窗通信。

## 验证

`npm run test:google-browser` 使用真实 App、Chromium、窗口交互和存储，并模拟 Google SDK、授权响应和 Drive API。验证站点预设 ID、无授权后端请求、用户手势、令牌不持久化、取消、拦截与加载重试。`npm run test:third-batch` 检查登录后的备份、恢复与续传；整页跳转另有回归测试。这些不能替代真实 Google 账号与控制台配置的联调。

官方文档：[浏览器 token 模型](https://developers.google.com/identity/oauth2/web/guides/use-token-model)、[创建客户端 ID](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)。
