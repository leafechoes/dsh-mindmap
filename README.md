# dsh-mindmap

DSH 插件：把学习材料变成可编辑的思维导图。左上角图标栏第三个入口，中部主面板打开「导图库」与整幅画布。

当前交付范围：**P0–P3 已接入**——材料导入、每图一个真会话 Agent、学习模式 / 折叠 / 遮挡自测 / 间隔重复 / 学习路径、AI 解释。还没做的见文末「已知限制」。

## 安装

先装好 DeepSeek Harness（适配 0.2.1-rc.5，见下方「兼容性」），选你实际在用的 profile：

```powershell
# 桌面版
dsh plugin --profile desktop add github:leafechoes/dsh-mindmap

# 用 dsh web 时
dsh plugin --profile web add github:leafechoes/dsh-mindmap
```

装完在左侧「插件」面板里确认 `dsh-mindmap` 是启用状态，然后**完全重启宿主**。入口在左上角图标栏第三个（思维导图图标），也可以从左侧导航「思维导图」进。

首次启动会自动带一张「欢迎使用」导图（不联网、不用手动导入）。`lib/` 已随仓库提交，装完不需要构建；改源码时再 `pnpm install && node tools/build.mjs`。

## 兼容性

| 项目 | 值 |
|---|---|
| 适配的 DSH 版本 | **0.2.1-rc.5**（DeepSeek Harness 桌面版） |
| 兼容声明 | `package.json` → `engines.dsh: ">=0.2.1-rc.5 <0.3.0"` |
| 运行环境 | 用 DSH 自带的 Node 24 / Chromium，插件不需要另装 Node 或浏览器 |

插件通过 DSH 的插件 API 取用下面这些宿主能力，所以和宿主版本是绑定的：

- **Host**：`webServer`（注册 `/dsh-mindmap/*` 路由）、`agents` + `llm` + `agentDefaultModel` + `attachments`（每图一条真会话、流式生成）、`sessionTitle` / `workspaceRegistry`（会话挂进「思维导图」工作区）。
- **Client**：`slots`（左上角图标栏 `sidebar.panellist` + 中部主面板 `main`），产物按宿主约定用 `window.__ModuleLoader__` 加载。

DSH 升级后的最小回归：图标栏第三个图标出现 → 导图库能打开 → 「AI 对话」能流式返回。0.3 起宿主接口若有变动，需要按新版重新适配，并同步改 `engines.dsh` 与上面这张表。

## 功能

- **材料导入**：画布右上角「＋ 材料」→ 选文件 → 解析成 markdown 并抽出图片。
  支持 `.md .txt .docx .pptx .doc .ppt .pdf .jpg .png .webp .gif .mp4`。
- **每图一个 Agent**：材料与运行记录落在该图自己的 `mindmap/` 工作区（`agent.json` 的名字跟随导图标题），点「生成导图」后由它读材料、出计划、落到画布；可分批导入，由模型判断「并入现有体系」还是「另开一套」。
- **每图对话**：画布右上「AI 对话」可以就这张导图提问（带当前骨架与材料，历史存 `mindmap/chat.json`，更早的转存 `chat-history.jsonl` 永不删）。
- **自动保存 + 历史版本**：停止编辑 650ms 自动写盘；每次保存（≥45 秒一次）和每次 AI 生成前都会在 `data/backups/<id>/` 留一份快照，保留最近 20 个，导出菜单里「历史版本…」可回滚（恢复前也会把当前版本存一份）。
- **导图库**：新建 / 重命名 / 分组 / 复制 / 删除（进回收站，可恢复）/ 搜索 / 排序。
- **每图一个文件**：`data/maps/<id>/map.dshmm`（UTF-8 JSON），带 `revision` 乐观锁；自动保存（停止编辑 650ms）与冲突提示。
- **画布**：黑底网格默认，6 套外观（黑底网格 / 暖纸 / 深空蓝 / 石墨灰 / 白底浅格 / 高对比），每图独立；文字颜色按背景自动取黑或白。
- **卡片**：默认无边框无底色；双击进入编辑（边框 + 八手柄 + 尺寸读数 + 自适应开关）；拖动、复制、多选、成组移动、对齐。编辑时 `$公式$` **直接显示成符号本身**（不再显示 LaTeX 原文、也没有下方预览条），存回文件仍是原来的 markdown-lite。
- **标题卡**：首行 `#` 数量决定 1–6 级。**所有标题卡尺寸和底色一样**，级别只由卡片正上方那条色条表达——一级 5px 亮蓝、二级 3.5px 中蓝、三级 2px 暗蓝（跟随主题色系，默认主题是蓝）。所以换级别只换色条，卡片不会忽大忽小；正文卡完全不画盒子。标题卡不提供插图入口，改级别也不会把卡片藏起来。
- **内容格式**：markdown-lite —— `$公式$` / `$$块级$$` / `\ce{}`（KaTeX + mhchem）、`![](assets/x.png)`、`**粗**`、`*斜*`、`~~删~~`、行内代码、列表、引用、`((卡id))` 概念引用。
- **连线**：主干走圆角正交（上下叠放自动走纵向通道、轻量避让），跨分支走虚线贝塞尔；可加标签、切类型、删除。
- **图解卡**：`type: "figure"`，图片 + 图注 + 来源（页码/时间码），点击放大。
- **学习位**：语义标签（概念/公式/推导/例子/易错）显示为**左缘一列小圆点**（每个标签一颗，颜色见「图例」），跟标题的「上缘级别线」在形状和位置上都不冲突；一句话本质、复习状态字段。
- **符号面板**：左下「∑」打开，按钮正面直接画符号本身（不写汉字，名字只在 tooltip 里）；**513 个符号、11 个分组**——常用 / 数学 / 物理 / 化学 / 生物医学 / 计算机 / 统计 / 经济金融 / 电子工程 / 天文地理 / 逻辑语言，覆盖大学主要课程；带搜索（按名字或 LaTeX），编辑卡片时点选插到光标处，**插入后面板不关**，可以连着点。
- **其他**：撤销/重做、一键树形布局、搜索定位、导出 Markdown / SVG / PNG。
- **打开即全览**：没存过视角的图，进入时按**渲染后的真实尺寸**自动适应一次，不会把最下面几张卡切掉；图太大时最多缩到 55% 并从根开始，避免一进来就是看不清的 20%。

## 欢迎导图

第一次启动时（`data/index.json` 还不存在），插件会自动把 `templates/welcome/` 里的示例图复制进导图库，标题「欢迎使用」——不联网、也不用手动导入。

这张图上有两棵树：**16 节功能导览**（① 入口与导图库 … ⑯ 现在就试试），旁边是一棵用「提交材料」把高数 PDF 建成树的示例，共 **189 张卡、191 条连线**，公式、化学式、自绘图解卡都有。

模板是脱敏过的：**没有会话记录（chat.json / agent.json）、没有 token 用量、没有导入的材料原文和 PDF 页图**，卡片里 AI 抄下来的解释也删了；复习状态（`state`）和折叠状态（`collapsed`）复位成新卡默认值，assets 里只带被卡片引用的两张示意 SVG（6.5 KB）。

自己改完想重新生成模板（先在本机把这张图调到满意，再脱敏导出）：

```bash
node tools/make-welcome-template.mjs                       # data/maps/mm_welcome01 → templates/welcome
node tools/make-welcome-template.mjs <图目录> <输出目录>
```

脚本会把 `state` / `collapsed` 复位成默认值、删掉与对话记录逐字相同的 `note`，并且只搬被引用的 assets。

> `tools/seed-welcome.mjs` + `tools/welcome/*.png` 是更早的 30 卡版本（走 HTTP 接口现场建图），现在不再随包使用，留着只作历史参考。

## 使用

1. 左侧图标栏第三个「思维导图」图标 → 打开导图库。
2. 新建导图 → 自动带一张一级标题卡。
3. 画布右上「＋ 材料」→ 导入材料 → 「生成导图」；「✨ AI 对话」直接跟这张图的 Agent 说话。
4. 双击卡片编辑；双击空白建新卡；卡片右侧 `+` 拖出子卡并连线。
5. 空白左键拖 = 框选；空格/中键拖 = 平移；滚轮 = 缩放。
6. 右键卡片：改为标题 / 一句话本质 / 标签 / 复制 / 删除 / 对齐。
7. 右键连线：改标签与类型 / 切换主干-关联 / 删除。

## 材料 → 导图（P2）

1. 导入：原始文件存 `assets/`（视频）或临时解析，正文写成 `materials/*.md`，图片抽到 `assets/`。
2. 解析器：`.docx`/`.pptx` 走 python-docx / python-pptx；`.doc`/`.ppt` 先用 Office COM 转成新格式；`.pdf` 用 pypdf 抽文本层；`.mp4` 用 ffmpeg 抽 6 帧。
3. 生成：把「现有骨架 + 最近 3 份材料 + 最多 4 张图」送给模型，要求它返回严格 JSON（mode / attachTo / cards / edges），宿主落图并自动排布。
4. 进度：客户端轮询 `/agent/status`，日志逐条显示；完成后自动重载画布。

> 说明：「生成导图」这条路仍是插件自己养的受控管线（`ctx.llm.stream`），产出结构稳定、可测试；对话则是真会话（见下一节）。

## 真会话 Agent（P2.5）

每张导图有一条**真的 DSH 会话**，全部收在**同一个工作区**里：

- 整个插件只产生**一个工作区「思维导图」**（目录 `data/mindmap/`），里面每张图一条会话，会话标题就是导图名——左侧列表看到的就是「思维导图 → 图A / 图B / 图C」。
- **画布右上角「AI 对话」**直接调出当前图的会话（「材料」按钮仍在旁边）；不用右键卡片。
- 追问不用重喂上下文，历史在宿主里，插件热重载/重开软件之后 `agents.resume` 接着用；热重载瞬间的「already owned」会自动退避重试，实在拿不到就借用活着的那条，不另起炉灶。
- 带三个专属工具，Agent 自己决定读什么、改哪里：
  | 工具 | 作用 |
  |---|---|
  | `mindmap_read` | 看全部卡片清单，或某张卡的全文 + 父卡/子卡/相关连线 |
  | `mindmap_apply` | 批量加卡与连线（`#`/`##`/`###` 就是层级），与用户保存共享 revision 锁 |
  | `material_read` | 列材料、读某份材料的解析正文 |
- 每图的簿记仍在 `data/maps/<id>/mindmap/agent.json`：`{sessionId, createdAt, turns, effort, workspaceId, lastError}`。
- 删图时这条会话会**归档**（从列表隐藏，历史留在宿主里）；重建过会话的图，旧会话同样归档，列表里不重复。
- 启动时顺带整理：确保工作区只有一个、把历史会话补挂进来、摘掉已经不存在（被清掉）的会话条目。
- 真会话起不来时（宿主没 `agents` 服务、会话日志损坏等）自动降级为一次性问答，面板顶栏会标「降级：一次性问答」，原因写进 `data/logs/agent.log`。

### 对话历史存在哪、能留多久

面板读的是**这张图目录里的抄本**，不是宿主会话——所以会话被归档、被清、甚至 DSH 整个重开，都照样查得到：

| 情况 | 历史还在吗 | 为什么 |
|---|---|---|
| 关面板 / 切到别的图再回来 | 在 | 每次打开都从 `chat.json` 重读 |
| 退出、重启 DSH | 在 | 文件在图目录里，跟进程无关 |
| 删图进回收站，再恢复 | 在 | 整个图目录被 `rename` 到 `data/trash/`，恢复时原样搬回，`mindmap/` 一起走 |
| 导图回滚到历史版本 | 在 | 快照只存 `map.dshmm`，不动对话 |
| 会话被重建 / 归档 | 在 | 抄本与 `agent.json` 里的 sessionId 无关 |
| 回收站里点「彻底删除」 | 没了 | 目录被 `rm`，这是唯一会真正消失的路径 |
| 超过 200 条的那些 | 在，点「更早的 N 条」翻 | 溢出的老消息转存 `chat-history.jsonl`，只追加不删 |

写入侧的两条保证：**先落盘再提问**（用户消息在调 Agent 之前就写进 `chat.json`），以及同一张图的读改写**排队**（聊天、解释、保留卡片并发时不会互相覆盖），`chat.json` 先写临时文件再改名，写一半崩掉也不会留下坏文件。这些由 `tools/test-chat.mjs`（17 条）、`tools/verify-persist.mjs`（重启/删图/恢复 12 条）、`tools/verify-history-ui.mjs`（7 条）守住。

### 接法（关键 API 只有这几行）

```js
const handle = await ctx.agents.create({
  sessionId: 'session-' + randomUUID(),          // 或 agents.resume({ resumeSessionId })
  agentOptions: { provider, model, reasoningEffort },  // 模型只认 agentOptions，放 options 会被忽略
  meta: { cwd },                                  // 工作目录，决定左侧列表的分组
  setup(agentCtx) {                               // 在这里注册只对该 Agent 生效的工具与提示词
    agentCtx.get('tools').register(definition)
    agentCtx.get('systemPrompt').section({ name: 'mindmap-agent', order: 10, text: SYSTEM_PROMPT })
  },
})

// 发消息：消息必须带 source，否则 loop 里 message.source.kind 会抛 TypeError
handle.agent.followup({ id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
await handle.agent.whenIdle()

// 读回复：从提问前的 seq 开始扫会话事件
for (let seq = from; seq < session.seq; seq++) {
  const event = session.eventAt(seq)            // assistant/message | tool/call | turn/end
  if (event.type === 'assistant/message') text = event.data.message.content.filter(b => b.type === 'text').map(b => b.text).join('')
}

// 标题 = 导图名；会话挂进唯一的插件工作区（cwd 必须等于工作区目录，否则挂不上）
ctx.get('sessionTitle').rename(handle.agent.session, doc.title)
const registry = ctx.get('workspaceRegistry')
const ws = (await registry.resolveByPath(dir)) || (await registry.create(dir, '思维导图'))
await ws.attachSession(handle.agent.session.id)   // 左侧列表才会分组
```

## 学习功能（P3）

画布左下角那一排就是全部学习工具，全部离线可用（除 AI 解释），状态存进导图文件：

| 工具 | 说明 |
|---|---|
| **学习模式**（右键级别：👁 概览 / 细读 / 推导） | 按卡片 `depth`(1–3) 渐进披露；切到浅档时被藏起来的下级会显示成「还有 N 条深入内容」，点一下切深一档。当前档位写进 `settings.learnMode` |
| **分支折叠** | 有子卡的卡片**尾巴正下方**有个圆形按钮：展开时是灰色箭头 ⌄（悬停变亮），点一下整条分支收起、变成琥珀色 `› N`（箭头 + 被藏起来的卡数），再点展开；折叠状态存 `card.collapsed`。它跟右侧中部的延伸 `+` 分处两个位置（一个正中下方、一个右缘中部），不会误点。右键菜单里也有「收起后续 / 展开后续」，空白处右键还有「全部收起 / 全部展开」 |
| **遮挡自测** | 一键盖住所有正文（只露「点击回忆」），点开一张后在卡下给自己打分：已会 / 待复习 / 有疑问；颜色小圆点留在卡上，工具条实时显示「自测中 已会/总数」。状态存 `card.state`，排期存 `card.review` |
| **间隔重复** | 打分即排期（轻量 SM-2）：已会 → 1 / 2 / 5 / 12 / 30 天（按 ease 增长，ease 会因「待复习 / 有疑问」下降）；待复习 → 间隔减半；有疑问 → 十分钟后再过一遍。打完分卡下会显示「下次 N 天后」 |
| **到期复习** | 有到期卡时工具条多出「复习 N」：只遮到期的卡、一张张过；顶栏「今日待复习 N 张」在导图库也能看到，还会显示每张图的复习进度条 |
| **学习路径** | 按主干顺序生成一条站点序列，底部控制条「上一站 / 下一站 / 从头 / 关闭」，当前站用金色描边高亮并自动滚到视野；顺序可切 **主干 / 难度 / 依赖**（依赖会把标了「依赖 / 前置 / 需要 / 前提」的关联线当作硬依赖做拓扑排序），选择写进 `settings.pathOrder`；导图里存过 `paths[]` 就优先用它 |
| **AI 解释（已并入会话）** | 右键卡片 →「AI 解释」：请求发给这张图的会话 Agent，**结果写进会话历史**（右侧「AI 对话」面板里以琥珀色「AI 解释」条目出现），下面带「保留到导图 / 删掉这条」。解释在后台跑，关掉面板、切回图库也不丢；保留后在历史里标「已收进导图」。|

**导图库的复习进度**：每张图的卡片上都有「待复习 N」和一条进度条（绿=已会、橙=待复习、红=有疑问），排序多一项「按待复习」，顶部汇总「今日待复习 N 张」。这些数字由宿主 `/maps` 直接算好（读导图文件里的 `card.state` / `card.review`），不用打开图。

快捷键按 `?` 打开；空图（只有一张标题卡）会浮现「跟 Agent 说个主题 / 导入材料 / 看快捷键」三个入口。

**键盘流**：选中一张卡后 `Enter` 改字、`Tab` 向右侧长出子卡、`Shift+Enter` 下方长出同级卡（都直接进编辑态）；`Ctrl+Z` 撤销、`Ctrl+F` 搜卡、`Delete` 删除、`Esc` 关掉浮层。搜索框回车跳第一条结果并把焦点还给画布。

**首屏**：图大到一屏放不下时不再缩到 20%（看不清），默认最多缩到 55% 并从最左侧的根开始；右下角百分比可以点，回到 100%。


## 数据布局

```
data/
├─ index.json                 导图索引
├─ mindmap/                   插件唯一的会话工作区（左侧「思维导图」）
├─ logs/agent.log             会话/工具失败日志
├─ maps/<id>/
│  ├─ map.dshmm               导图本体
│  ├─ assets/                 图片、图解、视频副本
│  ├─ materials/              解析出的 markdown 正文
│  └─ mindmap/                该图的簿记目录（不是会话 cwd）
│     ├─ agent.json           {sessionId, createdAt, turns, effort, workspaceId, lastError}
│     ├─ chat.json            面板用的对话抄本（最近 200 条，整文件原子替换）
│     ├─ chat-history.jsonl   更早的消息（只追加，永不删，面板「载入更早」往回翻）
│     ├─ materials.json       材料清单
│     └─ runs/<runId>.json    每次批量生成的日志与结果
├─ backups/<id>/              历史版本快照（保留 20 个，删图也不连带删除）
└─ trash/                     回收站
```

## 开发

```bash
pnpm install
node tools/build.mjs          # 构建 lib/index.js、lib/client.js、lib/preview.js、KaTeX 字体
node tools/test-host.mjs      # 直接驱动 Host 路由（22 条断言）
node tools/verify-ui.mjs      # 无头 Edge 跑真实交互（创建/编辑/连线/主题/排版/搜索）
node tools/verify-ui2.mjs     # 标签/本质/撤销/多选对齐/导出
node tools/verify-ui3.mjs     # 缩放/平移/删除/撤销/持久化（9 条断言）
node tools/verify-ui4.mjs     # 符号/缩放柄/改名/回收站（9 条断言）
node tools/test-plan.mjs      # 落图语义：井号推断层级、连线端点、布局（8 条）
node tools/verify-ui5.mjs     # 真会话：画布入口、面板状态条、发一句话、会话 id（7 条）
node tools/test-learn.mjs     # 学习视角纯逻辑：深度过滤/折叠/路径/掌握度（11 条）
node tools/verify-ui6.mjs     # 记忆里的图被删了要退回图库，不能报 ENOENT（5 条）
node tools/verify-p3.mjs      # P3：三档/折叠/自测/路径/AI解释/空态/快捷键（17 条）
node tools/test-chat.mjs      # 对话存储：200 条窗口 + 更早转存、并发不丢（17 条）
node tools/verify-persist.mjs # 历史持久化：重启宿主 / 删图 / 恢复（先 seed 再重启后 after，12 条）
node tools/verify-history-ui.mjs # 历史面板：200+12 条、「载入更早」、视口不跳（7 条）
node tools/verify-restore-chat.mjs # 删图恢复后接着聊、会话不拆（8 条，真调模型）
node tools/verify-select-theme.mjs # 下拉配色：深/浅主题都不许白底白字（28 条）
node tools/test-symbols.mjs   # 符号库：513 条逐条 KaTeX 渲染、不许有汉字/缺字形（20 条）
node tools/verify-symbols-ui.mjs # 卡片尾折叠 + 符号面板真实交互（20 条）
node tools/verify-ux.mjs      # 首屏缩放 / Enter·Tab·Shift+Enter / 右键菜单（22 条）
node tools/check-welcome.mjs mm_welcome01  # 欢迎导图渲染验收：卡片数/公式/重叠/层级配色
node tools/verify-p2.mjs      # 端到端：导入四种材料 → 生成 → 截图（会真的调用模型）
```

`/dsh-mindmap/preview` 是给验收用的预览页（**与插件入口共用 `src/client/App.js`** + 真实接口），不参与 DSH 运行时；`?map=<id>` 可以指定「上次打开的是这张」。

## Host 接口

`/dsh-mindmap/api`（POST 需要 `x-mindmap: 1` 头）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/maps` | 列表 + 回收站 |
| GET | `/map/read?id=` | 读导图 |
| POST | `/map/create` | 新建 |
| POST | `/map/save` | 保存（`revision` 冲突时返回最新版） |
| POST | `/map/rename` / `copy` / `delete` / `restore` / `purge` | 改名/复制/回收站 |
| POST | `/asset` | 上传图片（base64） |
| GET | `/asset?id=&path=` | 取图片 |
| GET | `/static/*` | KaTeX 字体等静态资源 |
| POST | `/material/import` | 导入材料（base64），解析后返回尺寸/字数/图片数 |
| GET | `/material/list?id=` | 材料清单 |
| POST | `/material/remove` | 移除材料 |
| POST | `/agent/chat` | 跟这张图的会话 Agent 说话（真会话；失败自动降级并回 `mode:"fallback"`） |
| GET | `/agent/session?id=` | 会话状态（sessionId / 轮数 / 是否 live） |
| GET | `/agent/history?id=` | 面板用的对话抄本 `{messages, total}`（`total` 含更早的） |
| GET | `/agent/history-before?id=&beforeId=&limit=` | 往前翻：`beforeId` 之前的 `limit` 条 `{messages, total, more}` |
| POST | `/agent/run` | 启动一次批量生成（异步） |
| GET | `/agent/status?id=` | 运行状态与日志（客户端轮询） |
| GET | `/map/backups?id=` | 历史版本列表 |
| POST | `/map/restore-backup` | 恢复某个快照（先备份当前） |

## 设计自检（2026-12-09）

一次全面回看后改掉的问题（都由 tools/verify-redesign.mjs 11/11 守住）：

| 问题 | 原来的实现 | 现在 |
|---|---|---|
| 自测遮罩能被双击绕过 | 遮罩只挡了 pointerdown/click，双击冒泡到卡片 → 进编辑，正文全露 | 遮罩拦掉双击；只有正文卡参与遮挡 |
| 带公式的卡片双击进不去编辑 | 公式是 KaTeX 的 HTML，卡片一选中就会重渲染，按下时的节点被换掉 → 原生 click/dblclick 丢失 | 双击改成自己按「两次按下 + 时间/位移 + 命中同一张卡」判定；公式 span 也不吃指针事件 |
| 标签只能循环单选 | 右键「标签」循环切换，多标签被覆盖；色条多段重叠只显示最后一个颜色 | 弹出多选面板（可全清）；色条按标签数平分 |
| 删卡留脏引用 | paths[].cardIds 和解释卡的 explainOf 还指向已删卡 | 删卡时一并清理，并关掉正在看的解释面板 |
| Agent 落图会叠卡 | 服务端按字数估高，估小了就重叠（欢迎图实测 4px） | 新卡带 needsLayout，客户端量到真实尺寸后自动重排一次（settings.autoLayout），估高也改保守 |
| 换窗口大小视角错位 | 视角 view 写进导图文件，换窗口就沿用旧视角 | 视角只存 localStorage（每图一个 key），文件里固定默认 |
| 标题卡也参与自测 | 掌握度把标题卡算进分母，遮罩标题卡也没意义 | 只统计正文卡的掌握度 |
| depth 语义混乱 | 手工建的卡永远是 depth=1，「概览」对手绘图没区别 | depth 由层级/父卡推导：一级标题 1、二级 2、子卡 = 父卡+1（封顶 3） |

### 会话面板与解释（2026-12-09）

- 右侧只有一个 Agent 面板：普通问答、材料、AI 解释都在这里；页签改成下划线式，消息改成气泡（右侧提问 / 左侧回答），间距 14px。
- 解释不再「啪」地甩一大段：超过 220 字的回答默认折叠成摘要 + 「展开全文 · N 字」，新消息有 260ms 的淡入上移。
- 菜单里多余的说明字都去掉了（「（进右侧会话）」「会写进历史」「可多选」「未设置」等）；快捷键长条提示删掉，换成右下角的 ? 图标。
- 解释提问本身不再占一个气泡，只留一行「解释 · 卡片名」。

**还没做的一条架构债**：现在有两条写图通路——/agent/run 的老管线（一次出整图 JSON）和会话 Agent 的工具（mindmap_apply）。计划合并成后者：批量生成也变成「给会话 Agent 一条带工具的指令」，/agent/run 只保留排队与进度记录，老管线降级为「没有会话时的兜底」。这一改动会同时影响 P2 的测试，值得单独一轮。

## 已知限制

- **学习模式依赖 `depth`**：Agent 生成时会标 depth(1–3)，手工画的卡默认 depth=1，所以「概览」对纯手绘的图没有区别。
- **AI 解释走真会话**：一次 2–8 秒；会话起不来时降级成一次性解释（面板会标「降级」）。
- 复习排期只看「上次打分 + 间隔」，没有按做题正确率动态调整（三档人工评价就是全部信号）。
- 学习路径的「依赖」顺序只认显式的「依赖/前置/需要/前提」标签；没有自动推断跨分支的知识依赖。
- **真会话的两条边界**：① 工具只有 `mindmap_read` / `mindmap_apply` / `material_read` 三个，Agent 不能跑命令、不能上网（故意的：它只对这张图负责）；② 删图会把会话归档（列表里隐藏），宿主里的会话日志仍留作历史，要彻底清掉得手动删 `~/.dsh/sessions/--…--/` 下对应目录。
- 上次打开的图如果被删了，**自动退回图库**（`/map/read` 回 404 `missing:true`，App 先跟 `/maps` 对一遍）。
- 插件热重载（disable→enable）期间约 1 秒内接口是 404：这时点「AI 对话」会失败，等它起来再点。
- 失败排查看 `data/logs/agent.log`（当前会话的 `agent.json` 里也有 `lastError` 与 `lastErrorAt`）。
- 「生成导图」按钮走的仍是受控管线（一次返回整张图的 JSON），对话才走真会话；批量生成的进度日志、失败重试仍由 `/agent/run` 负责。
- 视频只抽帧看画面，**没有语音转写**（未接 ASR）；扫描版 PDF 没有文本层，读不出内容。
- 图解只能来自材料里抽出的图（docx/pptx 图片、视频帧）；模型不会凭空画 SVG。
- 生成会消耗模型 token（一次典型材料约 3–8k token，视材料长度而定）。
- SVG/PNG 导出用 foreignObject 复刻 DOM，KaTeX 字体会退化成系统字体（矢量与文字位置正确）。
- 500 张卡以上的性能优化（视口裁剪）尚未做。





