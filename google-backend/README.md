# Google 整页跳转授权服务

默认的「Google 登录」使用官方弹窗，无需本服务，见 [网页配置说明](../docs/google-browser-login.md)。本服务用于高级设置中的「整页跳转登录（可选）」：网页整页前往 Google，授权后返回网盘同步页。它可以独立部署，也已接入根目录 `server.ts`。不需要安装额外依赖，运行环境为 Node.js 22 及以上。

## 首次部署

1. 在 Google Cloud 项目启用 **Google Drive API**，配置 OAuth 同意屏幕，并创建 **Web 应用** OAuth 客户端。若已使用 Google Drive 弹窗备份，建议继续使用原 OAuth 应用，避免切换到另一个应用数据空间。
2. 部署 `google-backend/`，启动命令 `node server.mjs`；若从仓库根目录部署，命令为 `node google-backend/server.mjs`。也可复用已有完整服务：`npm run build` 后执行 `node dist/server.cjs --api-only`。
3. 在服务平台的环境变量设置中填写以下内容：

| 变量 | 内容 |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Google Web OAuth 客户端 ID |
| `GOOGLE_CLIENT_SECRET` | 同一客户端的密钥，仅放服务端 |
| `GOOGLE_REDIRECT_URI` | `https://你的服务域名/api/google-auth/callback` |
| `GOOGLE_FRONTEND_URL` | `https://tingtingftt.github.io/toolbox1/`，或你的实际网页地址 |
| `PORT` | 可选，平台指定端口；默认 3001 |

4. 在 Google 控制台将 **已获授权的重定向 URI** 设置为与 `GOOGLE_REDIRECT_URI` 完全一致的地址。默认弹窗模式另需设置已获授权的 JavaScript 来源（例如 `https://tingtingftt.github.io`，不带路径）。测试模式需将使用者列入测试用户。
5. 打开 `https://你的服务域名/api/google-auth/config`，应返回 `configured: true` 及公开客户端 ID；响应不会返回密钥。
6. 在网页的「设置 → 网盘同步与回滚 → Google Drive → 高级设置」填写服务地址，例如 `https://你的服务域名`。展开整页跳转选项，点击 **整页跳转登录（可选）**。

若希望使用者连服务地址也不必填写：在 GitHub 仓库的 Actions 变量中设置 `GOOGLE_AUTH_BASE_URL`，值为部署后的服务地址，然后重新部署 Pages。部署工作流会将其作为公开构建配置传入。手动构建可设置 `VITE_GOOGLE_AUTH_BASE_URL`。**这两个变量只能放公开服务地址，不能放客户端密钥。**

GitHub Pages 本身只托管静态文件，不能运行这个 Node 服务；仅合并前端代码不会自动创建 Google OAuth 应用或部署授权服务。

## 回调和令牌

- 授权码流程，使用 state 和 S256 PKCE，权限限于 `drive.appdata`。
- Google 授权码在服务端接收。返回网页的片段只有短期一次性 ticket 和浏览器 nonce，网页地址不包含 access token 或 Google 授权码。
- 浏览器持有的 verifier 只暂存在 sessionStorage，用于绑定本次跳转；回调后立即删除。网页兑换 ticket 后将 access token 放到内存，刷新后需重新登录。
- 客户端密钥不提供给前端；不保存 refresh token，不实现后台长期访问。
- 固定返回网址、严格来源校验、有限请求与状态容量；授权尝试十分钟过期，ticket 九十秒过期，正确兑换前即消费 ticket。
- 网页跳转前先等待已有本地数据写入和 AI 任务记录保存，不用组件旧快照覆盖最新数据。
- 服务重启会使正在进行的登录失效，需要重新登录。目前使用单进程内存保存短期状态，部署为单实例；多实例需共享状态存储或可靠的会话路由。

## 本地检查

`npm test` 测试授权开始、PKCE 校验、取消授权、来源限制、过期、重放拦截和 Google 错误响应。仓库根目录的 `npm run test:google-redirect` 使用实际应用和 Chromium 检查整页跳转与返回页面；Google 身份端及令牌端在测试中模拟。

官方资料：
- https://developers.google.com/identity/oauth2/web/guides/use-code-model
- https://developers.google.com/identity/protocols/oauth2/web-server
