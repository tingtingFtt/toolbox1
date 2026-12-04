# Google 整页跳转登录（可选）

默认网页登录已改为无需后端的官方弹窗，见 [网页 Google 登录](google-browser-login.md)。本页说明高级设置中的整页跳转方案。

入口：设置 → 网盘同步与回滚 → Google Drive → 高级设置 / 首次配置 → 整页跳转登录（可选，需要授权服务）。

此方式在当前页面前往 Google，授权后返回工具的网盘同步页。需要部署一次授权服务并填写服务地址；可通过构建变量预设地址。部署说明见 `google-backend/README.md`。GitHub Pages 本身不能运行授权码兑换服务。默认弹窗方式没有此要求。

回调在 React 挂载前处理，先清理地址中的 ticket，再校验浏览器 nonce、返回路径、有效期及 PKCE。正确兑换一次性 ticket 后，access token 只留内存；没有把 token、客户端密钥或 Google 授权码放进网页地址或持久存储。

测试包含服务端接口、前端回调与 RFC PKCE 向量，以及实际 App 的整页跳转、取消、伪造回调、返回到同步页和 Drive 请求授权头。测试使用模拟身份提供端，不能代替真实账号和 Google 控制台配置的联调。
