# 第三批整合：AI 任务、版本恢复和 Google Drive

## 使用入口

- 设置 → API → AI 任务中心：选择角色，加入精修、标签、摘要、推荐任务。角色详情的 AI 精修和角色管理的批量 AI 精修也进入同一个队列。
- 设置 → API → 原有提示词设置：继续编辑、选择启用的文风与排版提示词。精修读取这些预设，范围可在任务中心选择。
- 角色详情 → 版本历史 → 版本对比与部分恢复：选择历史版本，对比当前内容，勾选字段后恢复。
- 设置 → 云同步 → Google Drive：填写客户端 ID，连接账号后使用现有立即同步、云端快照列表、回滚功能。

## 行为与保存

任务单请求串行执行，可取消、失败重试；任务类型共用已经启用的 OpenAI 兼容 API 地址、密钥和模型。错误明确显示，不以本地规则替代 AI 结果。响应按任务字段白名单和类型校验。任务中心可关闭，当前页面会话中的队列仍在；第四批已补充任务持久化，刷新或关闭后重开可恢复记录；中断任务需要手动继续。任务记录可手动移除。

AI 结果始终先预览，用户可取消选中任意字段。只保存选中的字段，保存前自动归档完整当前角色数据，新增版本。摘要与推荐说明保存在角色元数据，版本历史面板可以查看。推荐只发送当前库前 100 个其他角色的 ID、名字、标签；建议不自动建立角色关联。用户自己的 AI 服务需自行配置。

版本对比覆盖描述、性格、场景、开场白、备选开场白、标签、内嵌世界书、内嵌正则、内嵌脚本及 QR、卡面、摘要和推荐说明。只恢复用户勾选的内容，不切换当前的独立资源绑定，不修改聊天、备忘录或外部资源正文。独立管理的世界书、正则、脚本继续在对应管理界面切换版本。正文和卡面操作保留自定义扩展及未选字段。保存使用最新状态，遇到不同的正文存储键、更新时间或所选字段变化时拒绝旧预览。

## Google Drive 首次配置

1. 在 Google Cloud 项目启用 Google Drive API，配置 OAuth 同意屏幕，创建 **Web 应用** OAuth 客户端。
2. 在「已获授权的 JavaScript 来源」添加实际部署来源，例如 `https://tingtingftt.github.io`；本地开发用当前实际来源，不附带 `/toolbox1/` 路径。测试模式将使用者加入测试用户名单。
3. 管理员将公开客户端 ID（以 `.apps.googleusercontent.com` 结尾）配置到站点，见 [网页登录配置](google-browser-login.md)。也可在高级设置中填写自定义 ID。浏览器在用户点击连接按钮时启动 Google Identity Services 授权弹窗，不需要客户端密钥。
4. 授权范围为 `https://www.googleapis.com/auth/drive.appdata`。只访问此应用的专用隐藏数据空间，不能浏览账号中其他普通 Drive 文件。备份在工具的云端快照面板查看，不会出现在普通 Drive 文件夹列表。
5. 跨设备使用同一个 OAuth 应用的客户端 ID、Google 账号及备份空间名称。需要相同自定义加密密码，或在新设备导入原设备加密密钥。

Google access token 仅保存在 JS 内存，不写入 localStorage、IndexedDB 或备份，不保存 refresh token。刷新页面/过期后重新授权；401 清空该会话，403/429 等显示诊断。断开只清除本工具的内存会话，不删除 Google 文件，也不撤销账号层面的既有授权。

适配器使用 Drive v3：应用数据空间、分页列表、按备份空间 SHA-256 隔离，虚拟路径保存为文件名，上传会先按路径查找已有文件，更新已有文件或初始化 resumable upload 后提交内容。若发现同一路径重复文件则拒绝任意选择。共享原有快照增量去重、AES-GCM 加密、版本和附件便携化、列表及回滚，不另造一套备份格式。

这是手动云同步；没有新增后台定时同步或关闭页面后的后台任务。新设备使用站点预设客户端 ID 并连接后即可读取其应用数据；没有预设时需先完成配置。MIU 的原始 Google Drive 备份不会自动转换成 toolbox 快照；MIU ZIP 继续使用第二批的导入预览。

## 验证

- `npm run lint`
- `node --import tsx --test src/utils/cardRevisions.test.ts src/utils/aiTaskQueue.test.ts src/utils/googleDrive.test.ts`
- `npm run test:third-batch`：实际 Chromium、React 组件和 IndexedDB。检查 API 结果先预览、只采纳单字段、部分历史恢复、旧预览拒绝、任务取消/重试、Google 授权按钮、加密上传/快照列表/还原与原始附件字节。
- 原有导入、角色界面、阅读工作台、MIU 批次回归与生产/Pages 构建。

第四批续传与恢复更新见 `docs/resumable-tasks-sync.md`。

Google 和 AI 网络调用在自动测试中使用模拟服务；没有获得真实 OAuth 客户端、用户授权或 AI API，不能将这些测试描述为真实账号端到端验证。

官方资料：
- https://developers.google.com/identity/oauth2/web/guides/use-token-model
- https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid
- https://developers.google.com/workspace/drive/api/guides/appdata
- https://developers.google.com/workspace/drive/api/guides/manage-uploads
