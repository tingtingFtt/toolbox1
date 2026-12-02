# 角色资源中心与共用阅读器

以 toolbox1 的数据模型、导入流程和界面组件为基础，整合 MIU 分析中确认的角色关联、开场白/聊天阅读和卡面历史能力。没有复制 MIU 的打包文件或引入其数据库。

## 使用入口

- 角色卡详情 →「聊天 / 人设 / 备忘录」：指定默认人设、手动关联未绑定聊天、阅读关联聊天、新增/编辑/删除文字备忘录。
- 聊天记录 → 基本属性：选择关联角色，选择跟随角色人设、单独指定人设或保留原始名字，点击「保存全部修改」。
- 聊天记录 → 对话气泡回看：共用阅读器，每页 40 条，搜索原文或发言者，可调整字号，启用绑定正则或 HTML 静态预览。
- 角色卡详情 → 开场白：新增阅读面板，可选择主/备用开场白和显示方式；下方原有编辑、导入导出入口保留。
- 角色卡详情 → 版本历史：查看已有版本卡面和备用卡面，可只恢复卡面。替换封面会先归档当前版本。

## 数据与兼容

新增的 `CardEntry.defaultUserPersonaId`、`CardEntry.resourceNotes`、`ChatLogEntry.userPersonaId`、`ChatLogEntry.useOriginalPersona` 都是可选字段，旧数据无需迁移。ID 用于明确关联，同名仅作为候选提示。解除关联不删除聊天。

文字备忘录保存在卡片记录元数据中，随完整工具箱备份保存，不加入原始角色正文。本批不新增图片/文件备忘附件。阅读时的人设优先级为：明确保留原始名字 → 聊天指定人设 → 角色默认人设 → 原始名字。缺失的人设不自动绑定其他人设。

正则按绑定顺序读取，并遵循绑定的历史版本；正文按需从 IndexedDB 读取。只执行显示相关规则，遵循禁用状态、用户/角色 placement、普通表达式标记和捕获组替换。需要完整酒馆运行时的 substituteRegex、深度条件暂不处理，显示保留原文提示；不执行脚本、QR 或复杂酒馆扩展。

正则在可终止的内联 Worker 中执行，超时或失败回退原文，避免阻塞页面。HTML 是无脚本、无同源权限、禁止外部资源和表单的静态预览，不提供完整酒馆脚本环境。显示结果不写回消息或导出正文。

卡面更新为正文与绑定独立的版本操作，恢复时归档当前版本；历史缺图不借用当前卡面。新功能在历史预览中禁用写入。原有 3/4/5 列管理布局及统一导入规则不变。

## 验证

```sh
npm ci
npm run lint
node --import tsx --test src/utils/roleWorkspace.test.ts
npm run test:role-workspace
npm run test:card-surfaces
npm run test:imports
npm run build
npx vite build --base=/toolbox1/
```

浏览器测试需要 Puppeteer 的 Chrome；可执行 `npx puppeteer browsers install chrome` 安装，或通过 `CHROME_BIN` 指定现有 Chrome/Headless Shell 路径。

浏览器测试运行真实组件，覆盖明确绑定、人设、文字备忘录、分页/搜索、压缩后的 Worker 正则、静态 HTML 隔离、开场白选择、卡面单独恢复和 IndexedDB 保存读取。未替代真实手机上的触摸、键盘和浏览器配额验收。
