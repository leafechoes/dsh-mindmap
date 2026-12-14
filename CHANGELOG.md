# 变更记录

## 未发版 — 2026-12-14

### DSH 0.3.0-rc.2 兼容性复核

- **无需代码改动，版本号仍为 1.0.3**。升级指南 0.3.0-rc.1 → 0.3.0-rc.2 只有 `cua-bundle-retired`（自动电脑操作移入内置插件配置），本插件不用 CUA；逐包对比也没有碰到插件用到的服务与工具接口。
- 本机实载（桌面版 0.3.0-rc.2）：启动日志 `runtime=0.3.0-rc.2 tools=register+root(0.3.x) systemPrompt=section agents=create/resume/get`；`GET /dsh-mindmap/api/dsh`、`/api/maps`、`/api/model/config`、`/api/agent/session` 均 200。详情见 [COMPATIBILITY.md](COMPATIBILITY.md)。

## 1.0.3 — 2026-12-14

### DSH 0.3.0-rc.1 适配

- **路由鉴权**：DSH 0.3 给 `webServer` 路由加了 `auth` 字段，且**缺省 = `required`**。插件原来裸注册的三条路由（`/dsh-mindmap/preview`、`/api`、静态资源）在 0.3 上一律 401 —— 表现是「界面能开、数据一条不回来」，验收预览页与 `tools/verify-*.mjs` 也一起废。现在三条路由显式写 `auth: 'anonymous'`；0.2.x 的 `register()` 只读 `kind` / `path` / `handler`，多出的字段被忽略，所以一套代码喂两代。
- **模型切换**：0.3 的 `agent/request` 从「返回即用」改成「提出配置并**校验**」——返回值里改了 provider / model 或 reasoningEffort 就**直接抛错**（`… use agent.model.select() before step preparation`）；0.3 同时新增 `agent.model.select()`。插件改成按能力分叉：有 `agent.model.select` 就调它（由它写 `model/selection`），`agent/request` 只放行不改；0.2.x 仍用原来的请求覆盖。
- **工具注册**：核对 `dsh-tools@0.3.0-alpha.1` / `@0.3.0-rc.1` 的实际类型后确认 `ToolsService.register(tool)` **没有被移除**（之前的兼容说明写错了）；六个专属工具在 0.3 上照常挂载，`parameters` / `output` 契约也没变。
- **运行时版本**：`runtimeVersion()` 改从 `process.resourcesPath/app.asar/...` 读清单（桌面版把 DSH 压在 asar 里，插件自己的 `require.resolve` 看不见），日志与 `GET /api/dsh` 不再显示 `runtime=?`。
- **能力探测**：新增 `tools.root`（= 0.3 才有的 `setRoot`），`summarize()` 能区分 `register(0.2.x)` 与 `register+root(0.3.x)`。
- **自更新筛版本**：`runtimeLine()` 原来用 `tools.register && !tools.registry` 判断 DSH 线，但 0.2.2 的 `ToolsService` 也有 `get`，两代都满足 `registry=true`，两个分支都不命中 → 函数永远返回 `null`，也就是**根本没在筛**。改成用 0.3 才有的 `setRoot`（`tools.root`）：0.2 线判成 `[0,2]`、0.3 线判成 `[0,3]`。今天 1.0.3 两代都支持，行为不变；但将来发只支持 0.3 的版本时，0.2.x 用户不会再被推上去。

实测（桌面版 0.3.0-rc.1）：插件加载、宿主热重载（`plugin_manager` 关再开）、`GET /api/dsh` 200、真会话新建与**恢复 0.2.1 时期的旧会话**、六个工具都进请求且实际调用了 `mindmap_read`、`workspaceId` 正常写入、切换思考等级后 `model/selection` 与 `request/header` 都是新值且无冲突报错。逐项状态见 [COMPATIBILITY.md](COMPATIBILITY.md)。

已知未验：客户端窄屏 DOM（`shell.js` 的 `[data-sidebar-mask]` / `[data-mobile-nav]`）与 `agent/error` 钩子；`auth: 'anonymous'` 恢复的是 0.2 的「本机不鉴权」，将来把端口暴露到局域网前要重新评估。

## 1.0.2 — 2026-12-13

### 模型与思考等级（AI 面板）

- 对话 / 材料两个页签下共用一条「模型 / 思考」选择行：可选值**现读 DSH 的模型目录**（`listProviders` / `listModels` / `resolveModelInfo`，与 DSH 自己的模型选择器同源），不写死。
- 选择按图存 `mindmap/model.json`（`{ provider, model, effort }`）：聊天、材料生成、体检、出题都读它；DeepSeek 模型默认 **标准（high）**。
- **导图优先**：建 / 恢复会话时按选择给 `agentOptions`，并在 Agent scope 上以 `prepend` 的 `system-prompt/assemble` + `agent/request` 覆盖请求路由；不改 DSH 的全局默认模型，也不从 DSH 主界面反向同步。热切换走 `POST /model/config` + `applyModel`。
- 下拉是自绘深色菜单（按提供方分组、当前项打勾），**不用原生 `<select>` / `<optgroup>`**（Windows 弹出层不跟深色主题，分组标题几乎看不清）；`DeepSeek-V4.1-Flash` 旁的「1017」与 DSH 的临时标签插件同条件。
- 旧的「生成质量」与 `mindmap/gen.json` 退役，`GET/POST /gen/config` 删除。

### 排版与画布

- 排版**不再缩放画布**：按排版前画面正中那张可见卡追回去，`zoom` 不变。
- 新增**自动排版开关**（`settings.autoLayoutOn`，默认关）：关着只排这一次；开着在新建 / 收起展开 / 删除 / 复制 / AI 建图后重排。
- **收起的分支不占排版位置**：藏起来的子树停在收起卡右侧一列，展开再自动让回。
- **支线挂着的孤立卡进树**（借父卡位置的虚拟子卡）；多棵树各排各的，树间按卡片级判据推开（`TREE_GAP = 120`）。
- **框选后整块拖动**（选区包围框就是抓手）；多选浮出操作条（复制 / 删除）。
- 空图三颗入口：画布动过一次就收掉（`localStorage: dsh-mindmap:guideDone:<id>`）。

### 导图库

- 整页重做：文件管理器式布局（左栏导航 + 可展开文件夹树、右栏面包屑 + 网格 / 列表），文件夹可嵌套、可拖拽、`⋯` 菜单、Toast。
- `index.json` 升 **v2**，加 `folders`；删除文件夹 = 解散（里面的图和子文件夹上移，**不删图**）。
- 新增 `POST /folder/{create,rename,delete,move}` 与 `/map/move`。

### 材料与生成

- 材料页**每份材料一个「生成导图」**：只参考这一份；已生成 / 继续生成三态；进度只在该页，不写对话历史。
- 生成路线按「材料字数 / 真实提示词长度 / 现有卡片数」三条判据自动转逐片，单次请求失败自动降级逐片；解析失败重试提一档、**封顶 high**。
- PDF 解析依赖（pypdf / cryptography）改由插件自带：`tools/pyruntime/wheels` 离线装进 `data/pylib`，插件升级自动重装；排障用 `pnpm run setup:python`。
- 材料图库过滤重复水印 / 页面背景 / 页眉 logo / 纯色块 / 碎片，只复制过滤后的图并按页码排序。
- 视频材料暂不支持导入（从白名单摘掉，界面标注）。

### 其它

- Agent 面板视觉重做（对话 / 材料两个 tab、气泡、历史、生成详情、错误卡、移动端触控）。
- 长消息：最新一条 AI 回复默认展开，之前的自动收起。
- 新生成的导图树默认摆到旧内容右侧 / 下方；AI 写图后按「另开 / 并进」两种范围分别排版。

## 1.0.1 — 2026-12-13

### 插件自更新

- 导图库右上角新增版本码标：有新版本时显示「新版本 vX」并亮一个点，点开是面板——
  当前版本 → 最新版本、该版本的更新说明、以及「更新到 vX」按钮。
- 检查是只读的：宿主 `GET /dsh-mindmap/api/update/check`，10 分钟缓存，只在打开图库时查一次，不轮询。
- 「最新版」指的是**适配当前 DSH 的那一版**：宿主会读那个 tag 上 `package.json` 的 `engines.dsh`，
  用能力探测判断当前是 0.2 线还是 0.3 线，再挑第一个兼容的发布。
- 更新按宿主能力分三档执行（`src/host/update.js`）：
  - **0.2.2+**：走官方的 `pluginManager.updateBundle`（带版本校验、认得 git 源）；
  - **0.2.1**：退到 `pluginManager.installBundle`，并把 spec 钉到新 tag 上；
  - **本地 `link:` / `file:` 安装**：不提供按钮，只说明原因。
- 装完必须重启宿主，所以状态落盘在 `data/update.json`：重启后界面仍显示「已更新，重启生效」，
  版本对上之后自动消失。

### DSH 版本适配（准备）

- `engines.dsh` 从 `>=0.2.1-rc.5 <0.3.0` 改为 `>=0.2.1-rc.5 <0.4.0`。原范围**挡不住 0.3.0 的预发布版**：DSH 用 `semver.satisfies(runtime, range, { includePrerelease: true })` 判定，`0.3.0-rc.1 < 0.3.0` 成立。
- 新增 `src/host/dsh/capability.js`：启动时只读探测宿主能力（`tools.register` / 0.3 的注册表 / `systemPrompt.section` / `agents.create|resume|get`），写一行启动日志，并提供 `GET /dsh-mindmap/api/dsh` 快照接口。
- 新增 `src/host/dsh/tools.js`：工具注册改为「如实报告挂上几个」。0.3 上 `register` 被移除时不再静默跳过（旧写法会让 Agent 一个工具都没有，界面上却一切正常）。
- 宿主 10 处 `HOST_CTX.get(...)` 统一走 `serviceOf()`，吞掉 0.3 统一化后的服务访问异常。
- 新增 `COMPATIBILITY.md`：两个目标版本（0.2.2-rc.5 / 0.3.0-alpha.1）逐项状态、engines 语义陷阱、靶场步骤。
- **未完成**：0.3 的 `ToolRegistry` 注册未实现（`tools.js` 里会明确报「没挂全」）；客户端 `dsh.client.inject` 与产物形态未动（改了会影响 0.2.x 加载）。

### 文档与仓库

- README 重写：截图、能力速览、安装与上手；深入内容拆到 `docs/`（使用指南 / 架构 / 开发 / 边界）。
- 新增 `.github/`：Issue 表单、PR 模板、CI（构建产物与源码一致性 + 纯逻辑自测）。
- 新增 `tools/preview-static.mjs`：不启动 DSH 也能看界面；`tools/make-readme-shots.mjs` 生成 README 截图。
- 修正符号面板数字（261 个符号 / 10 个分组）。
- README 与 `COMPATIBILITY.md` 注明：npm 上的 `dsh-mindmap` 是另一个项目，本插件只从 GitHub 分发。

## 1.0.0 — 2026-12-13

首个公开版本：把 dsh-mindmap 作为一个可安装的 DSH 插件发布。

**适配的 DSH 版本：0.2.1-rc.5**（`package.json` 声明 `engines.dsh: ">=0.2.1-rc.5 <0.3.0"`）。

### 导图

- 导图库：新建 / 重命名 / 分组 / 复制 / 删除（进回收站，可恢复）/ 搜索 / 排序；卡片上直接显示「今日待复习 N 张」与复习进度条。
- 画布：黑底网格默认，6 套外观（黑底网格 / 暖纸 / 深空蓝 / 石墨灰 / 白底浅格 / 高对比），每图独立；框选、平移、缩放、撤销/重做、一键树形布局、搜索定位。
- 卡片：markdown-lite + KaTeX / mhchem（行内与块级公式、`\ce{}`）、图片与图解卡、`((卡id))` 概念引用、标题卡 1–6 级（只换顶部色条）、八手柄缩放、多选对齐、成组移动。
- 符号面板：261 个符号 / 10 个分组，编辑卡片时点选插入，插入后面板不关。
- 连线：主干走圆角正交（轻量避让）、跨分支走虚线贝塞尔，可加标签、切类型、删除。
- 导出 Markdown / SVG / PNG；停止编辑 650ms 自动保存，历史版本快照可回滚。

### 材料与 AI

- 材料导入：`.md .txt .docx .pptx .doc .ppt .pdf .jpg .png .webp .gif .mp4`，解析成 markdown 并抽出图片。
- 每图一条**真的 DSH 会话**，全部收在同一个工作区「思维导图」下；会话自带 `mindmap_read` / `mindmap_apply` / `material_read` 三个专属工具。会话起不来时自动降级为一次性问答，并在面板上标明。
- 画布右上「AI 对话」带着当前骨架与材料提问；对话抄本落在图目录里，重启 DSH、会话归档、导图回滚历史版本都不会丢。
- 批量「生成导图」：读材料 → 出计划 → 落到画布，进度与日志实时显示。

### 学习

- 学习模式（概览 / 细读 / 推导）、分支折叠、遮挡自测、轻量 SM-2 间隔重复、到期复习、学习路径（主干 / 难度 / 依赖）。
- 右键「AI 解释」走这张图的会话，结果写进会话历史，可「保留到导图」或删掉。

### 工程

- 首次启动自带「欢迎使用」示例图：模板在 `templates/welcome/`，第一次跑（还没有 `data/index.json`）时自动复制进导图库。模板已脱敏——不带会话记录、token 用量、复习/折叠状态、导入的材料与 PDF 页图，卡片里 AI 抄下来的解释也去掉了。
- `lib/` 是 `node tools/build.mjs` 的构建产物，随仓库提交：装好即用，不需要在用户机器上跑构建。
- 自测脚本在 `tools/` 下（Host 路由、无头浏览器交互、落图语义、对话存储、持久化、配色与符号回归），用法见 README「开发」一节。
