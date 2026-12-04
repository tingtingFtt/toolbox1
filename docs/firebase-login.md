# toolbox1 Firebase Google 登录

站点已配置自己的 Firebase 项目 `toolbox1-9c605` 和 Google Web OAuth 客户端。入口：设置中心 → 网盘同步与回滚 → Google Drive → Google 登录。使用者不需要填写客户端 ID。本站账号登录为可选功能，不登录仍可管理本地资料。

## 登录与授权

浏览器由用户点击同步触发 Google Identity Services 官方弹窗，请求 `openid email profile` 和原有 `drive.appdata`。拿到授权后，Firebase SDK 使用 `GoogleAuthProvider.credential(null, accessToken)` 与 `signInWithCredential` 建立本站账号；同一 Google 凭据绑定账号和 Drive，避免分别选择账号导致混淆。只有 Firebase 成功且本次请求仍有效时，才建立 Drive 连接。

Firebase 账号由官方 SDK 保存到浏览器本地身份存储，刷新后可恢复身份；Drive 访问令牌只在内存中保存，刷新或到期需要点击“连接 Google Drive”重新授权。Firebase 身份令牌不是 Drive 令牌，不能用来继续访问 Drive。账号切换和跨标签页退出会通过共享失效标记清除旧 Drive 会话；标记不包含账号、令牌或资料。后台标签页在 Firebase 尚未确认新身份时隐藏旧账号并提示刷新，刷新后由 SDK 恢复实际身份。支持 Web Locks 的浏览器会跨标签页串行处理账号操作；取消后的迟到 Firebase 登录结果会退出并丢弃，不能重新连接旧会话。

“断开连接”仅清除 Drive 会话；“退出账号”清除本站账号登录及当前 Drive 会话，两者都不会删除本地卡库或个人网盘备份。没有新增 Firebase 数据库、Cloud Storage、Analytics、卡库自动上传或后台定时同步。Firebase 身份凭据不进入应用的 API 配置、AI 请求或便携备份。

登录前显示隐私说明并提供 `privacy.html` 链接，政策同步说明身份保存、Drive 权限和账号删除申请。公共设备请在使用后退出账号。

## 管理员配置

公开 Web 配置在 `firebase.config.json`，公开 Google 客户端 ID 在 `google-oauth.config.json`。两者应为同一个 Cloud/Firebase 项目；不包含客户端密钥、服务账号私钥或管理员权限。Firebase SDK 只在打开 Google 连接区时初始化，不导入 Analytics。

控制台需要启用 Google 登录，允许 `tingtingftt.github.io`，同项目启用 Google Drive API。OAuth Web 客户端需允许 JavaScript 来源 `https://tingtingftt.github.io`，测试模式加入测试账号，对外发布时按 Google 要求设置受众和品牌。即使目前使用凭据交换路径，也建议保留 Firebase 默认回调 `https://toolbox1-9c605.firebaseapp.com/__/auth/handler` 以便其他官方登录方式使用。

高级设置的不同自定义客户端 ID 保留独立 Google 授权，不绑定本站 Firebase；完整页面跳转仍是独立的可选服务端授权流程。切换 OAuth 应用可能进入不同应用数据空间，原有加密密钥及备份格式保持不变。

## 验证

`npm run test:firebase` 使用实际 Firebase Authentication SDK、真实 App 和 Chromium/IndexedDB，模拟 Google 授权和 Firebase REST 响应。覆盖账号恢复、Drive 令牌不持久化、Firebase 错误、缺少 Drive 权限、跨标签页切换/退出、取消后的迟到结果及本地资料保留。旧弹窗和整页跳转、加密备份和续传测试仍运行。模拟测试不代表真实账号已完成授权，实际 Google/Firebase 控制台配置需在部署后联调。

官方参考：[Google 凭据](https://firebase.google.com/docs/reference/js/auth.googleauthprovider)、[Firebase Google 登录](https://firebase.google.com/docs/auth/web/google-signin)、[身份持久化](https://firebase.google.com/docs/auth/web/auth-state-persistence)。
