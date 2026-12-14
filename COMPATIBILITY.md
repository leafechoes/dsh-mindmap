# DSH 版本适配

> 目标版本：**v0.2.1-rc.5**、**v0.2.2-rc.5**、**v0.3.0-rc.1**、**v0.3.0-rc.2**（本机现状）
> 支持策略：**一个包体**，运行时按「能力」探测分支——不是两个包体，也不按版本号分支
> 最后更新：2026-12-14 21:00（0.3.0-rc.2 实载复核：**无需额外适配、未发新版**，见「v0.3.0-rc.2」那段）

---

## 一句话

本插件**不 import 任何 `@deepseek-ai/*` 运行时包**，只用宿主服务，所以可以在一个包里同时喂两代 DSH；
适配的成本全在「每个变动点留两条路径」和「测试矩阵 ×2」，不在打包。

---

## 为什么不拆两个包体

1. `data/` 在插件目录里（`<插件>/data/`）。两个包 = 两份数据 = 用户的导图分家。
2. 两个包同时装着会出现两个「思维导图」面板图标。
3. 本插件没有依赖树冲突（`src/` 里零 `@deepseek-ai/*` import），不触发非拆不可的条件。

真正非拆不可只有两种情况：构建产物在两个版本上**互斥**（现在不是，见下），或插件必须直接 import 版本不同的 DSH 包。

---

## `engines.dsh` 的语义陷阱（实测）

DSH 的兼容性检查是（`@deepseek-ai/dsh-app-boot` 的 `plugin-compatibility`）：

```js
semver.satisfies(runtimeVersion, range, { includePrerelease: true })
```

**预发布版参与比较**，所以 `0.3.0-rc.1 < 0.3.0` 成立，`<0.3.0` 挡不住 0.3.0 的 rc：

| 运行时 | `>=0.2.1-rc.5 <0.3.0`（旧） | `>=0.2.1-rc.5 <0.4.0`（现在） |
|---|---|---|
| 0.2.1-rc.5 | 通过 | 通过 |
| 0.2.2-rc.5 | 通过 | 通过 |
| 0.3.0-alpha.1 | **通过**（挡不住） | 通过 |
| 0.3.0-rc.1 | **通过**（挡不住） | 通过 |
| 0.3.0 正式版 | 拦住 | 通过 |

结论：`<0.4.0` 不是「放宽了限制」，而是**把实际行为写对**。旧范围给了虚假的安全感——
真到 0.3.0-rc.x 上不会被拦，会静默半残（见「工具注册」那条）。

---

## 两个目标版本各差多少

### v0.2.2-rc.5 —— 对本插件几乎零改动

把 0.2.2 线（alpha.2 → rc.5）的升级指南逐条对过，命中的条目都不涉及本插件：

| 指南 | 为什么不命中 |
|---|---|
| `package-export-cleanup` | 移除的是 `file-reference-local` / `llm-pi-ai` / `lsp-stdio` 的根导出，本插件不 import |
| `attachment-error-codes` | 只是错误码不再变成 `UNKNOWN`，本插件不按错误码分支 |
| `client-module-metadata` | 样式改由 renderer 托管；本插件自己 `document.createElement('style')` 注入，不吃这条 |
| `cordis-loader-entry-trees` | 影响 Loader/Include 写盘；本插件 `cordis.patch.yml` 只有 `id`/`name` |
| `llm-request-purpose-declarations` | `purpose` 改成生产方声明；本插件 `llm.stream()` 没传 `purpose` |
| `session-status-package` | 本插件不读会话状态 |

**所以 0.2.2-rc.5 只需要 `engines` 放行，不需要改代码。**

> 依据强度说明：这是**逐条核对升级指南**（0.2.2 线共 58 条）得出的结论，**不是实跑**。
> 指南没写到的行为微调看不到，所以上生产前建议至少跑一遍易受外壳影响的 UI 脚本
> （`verify-redesign` / `verify-symbols-ui` / `verify-mobile`）。

### v0.3.0-rc.1 —— 2026-12-14 核过 npm 包 + 本机实跑（桌面版 0.3.0-rc.1）

方法：把 `@deepseek-ai/*@0.3.0-rc.1` 的包从 npm 拉下来（`npm pack`，`next` tag 就是 rc.1），
读 `lib/types/*.d.ts`，与 `@0.2.1-rc.5` 的同名包逐项对比。
结论：**本插件用到的宿主接口一个都没删**。旧结论「0.3 移除 `tools.register`」是**错的**——
`dsh-tools@0.3.0-alpha.1` 和 `@0.3.0-rc.1` 的 `ToolsService` 都还有 `register(tool)`。

| 项 | 状态 | 依据（0.3.0-rc.1） |
|---|---|---|
| `engines.dsh` | ✅ 已做 | `<0.4.0`；`dsh-app-boot` 仍用 `semver.satisfies(..., {includePrerelease:true})` |
| `ctx.get(name)` | ✅ 不动 | `@deepseek-ai/cordis@4.2.0` 仍把 reflect 的 `get` 混到 ctx 上（与 4.0.5 同） |
| 工具注册 | ✅ 不动 | `ToolsService.register(tool)` 仍在；`ToolDefinition` / `ToolSchema` 契约没变，本插件六个工具早就带 `output{schema,render}`、`parameters` 仍是原生 JSON Schema |
| 根注册表 | ✅ 无需改 | 0.3 新增 `setRoot()`，但插件走的「在 agentCtx 上 register = 只对这一条 Agent 可见」语义没变（0.3 的 `register` 也是注册进调用方 scope） |
| 会话 `ctx.agents.*` | ✅ 不动 | `create({sessionId, agentOptions, meta:{cwd}, setup})`、`resume({resumeSessionId, agentOptions, setup})`、`get(id)` 字段一致 |
| `systemPrompt.section` | ✅ 不动 | `order` 仍是 `number`；提示词里没有 `{{变量}}`，碰不到 0.3 的默认插值 |
| `sessionTitle.rename` | ✅ 不动 | 同名同参 |
| `agentDefaultModel.currentSelection` | ✅ 不动 | 同名同参 |
| `attachments.saveImage` | ✅ 不动 | 服务名仍是 `attachments`（实现包换成 `dsh-attachment-local`），入参仍 `{data, mediaType, name}` |
| `workspaceRegistry` | ✅ 不动 | 服务名与 `archiveSession(id, {stopActivity})` 都不变（实现包改成 `dsh-workspace`） |
| `webServer.register` | ⚠️ **默认要鉴权（已改）** | 签名 `{kind, path, handler}` 不变，但 0.3 新增 `auth` 字段且**缺省 = `required`**：插件的三条路由原来是裸注册的，升级后 `/api/*` 与预览页一律 401（表现是「界面能开、数据一条不回来」）。已在三条 `register()` 上显式写 `auth: 'anonymous'`（0.2.x 的 `register()` 只读 kind/path/handler，多出的字段被忽略）。注意这是把路由恢复成 0.2 的「本机不鉴权」——如果哪天用 dsh-pocket 之类把端口暴露到局域网，这几条路径会跟着暴露 |
| `llm.stream` | ✅ 不动 | `purpose` 仍可选，本插件没传 |
| `pluginManager` 自更新 | ⚠️ 升级后自动换档 | 0.2.1 只有 `installBundle`；0.3 有 `updateBundle(name, version)`，插件的三档逻辑会自己走官方那条 |
| 客户端产物 | ✅ 不动 | `__ModuleLoader__.load({id, factory})` 仍是 0.3 的加载形态；`dsh.client.immediately` / `inject` / `external` 都还认（`dsh-client-modules` 两代同时读 `inject` 与 `external`）；`__DSH_BOOT__` 仍在 |
| 包补丁 | ✅ 不动 | `cordis.patch.yml` 的 `insert:` 在 0.3 的补丁方言里仍有效 |
| **`agent/request` 语义** | ✅ **0.3 变了，已改并实跑** | 0.3 的 `agent/request` 仍存在，但变成「提出配置」并**校验**：返回值里 provider/model 或 reasoningEffort 与 step 已定选择不一致就**直接抛错**（`… use agent.model.select() before step preparation`）。0.3 同时新增 `agent.model.select()`（`AgentModel`，自带 `model/selection` 去重写入）。插件已按能力分叉：`agent.model.select` 在就调它、`agent/request` 只放行不改；0.2.x 仍用请求覆盖。**2026-12-14 实跑验过**：切 effort 后 `model/selection` 与 `request/header` 都是新值，无冲突报错 |
| 客户端 DOM / 插槽 | ⚠️ 待实测 | `shell.js` 依赖 `[data-sidebar-mask]` / `[data-mobile-nav]`，0.3 调整过插槽 DOM 层级；只能升级后看 |
| Node | ⚠️ 环境 | 0.3 起最低 24.22.3，本机 24.22.1。只影响构建 / UI 测试，不影响运行时（DSH 自带 node） |

**2026-12-14 本机实跑（升级到 0.3.0-rc.1 之后）**：以下都实测通过，不再是「待验证」——

| 验的什么 | 怎么验的 | 结果 |
|---|---|---|
| 插件加载 / 能力探测 | 启动日志 | `runtime=0.3.0-rc.1 tools=register+root(0.3.x) systemPrompt=section agents=create/resume/get` |
| 宿主热重载 | `plugin_manager set_plugin` 关再开 | `application: applied`，日志里出现新的一行能力探测 |
| 接口可达 | `GET /dsh-mindmap/api/dsh`、`/api/maps` | 200（改 `auth` 之前是 401/404） |
| 真会话 Agent（新建/恢复） | `POST /api/agent/chat` | 成功；会话是**恢复**的旧会话（`turns` 9 → 10），说明 0.2.1 的会话日志 0.3 能读 |
| 六个专属工具 | 同上 + 会话日志的 `request/header` | 全部在请求里（`mindmap_read/apply/update`、`material_list/search/read`），且这一轮真调了 `mindmap_read` |
| 工作区挂载 | 图的 `mindmap/agent.json` | `workspaceId` 正常写入，`lastOkAt` 刷新、无 `lastError` |
| 模型切换走 `agent.model.select()` | `POST /api/model/config` 把 effort 由 high 改 max，再发一轮 | `applied:true`；会话日志有 `model/selection{…reasoningEffort:"max"}`，其后的 `request/header` 也是 `max`；没有 0.3 的「proposed … after step preparation fixed」报错 |

仍只有两处没实跑：**客户端窄屏/DOM**（`shell.js` 的 `[data-sidebar-mask]` / `[data-mobile-nav]`）与 **`agent/error` 钩子**。

> 旧版表格里「工具注册 ⏳ 待实现 / 0.3 挂着 ToolRegistry 等适配」那一条，基于 0.3.0-alpha.1 的
> 升级指南描述的中间设计，与实际包不符：**rc.1 不需要为工具注册写新分支**。
> 兜底分支（只剩 `get/getAll` 时如实报「没装上」）留着，代价是 0 行，收益是将来真被删时能查。

### v0.3.0-rc.2 —— 2026-12-14 21:00 复核：无需额外适配（未发新版）

升级指南（`docs/upgrade-guide/README.md`）里 0.3.0-rc.1 → 0.3.0-rc.2 只有一条 `cua-bundle-retired`
（自动电脑操作从可选组合包移入内置插件配置，开关存 profile 的 `ui-cua.enabled`），本插件不用 CUA，不命中；
`v0.3.0-rc.2/` 目录下只有 `cua-native-cleanup`（原生构建产物清理），同样不命中。逐包对比 rc.1 与 rc.2 的
`lib` / `src`：除版本号外，只有 `dsh-agent-loop` 把已废弃的 `config.agents` 从「校验必败」放宽为「警告并忽略」
（本插件不走这条路）和 `dsh-client-modules` 的注释/构建号变化；插件用到的服务、工具注册与客户端加载形态都没变。

本机实载复核（桌面版 **0.3.0-rc.2**，插件版本 **1.0.3 不改代码**）：

| 验的什么 | 结果 |
|---|---|
| 插件加载 / 能力探测 | 启动日志 `runtime=0.3.0-rc.2 tools=register+root(0.3.x) systemPrompt=section agents=create/resume/get` |
| `engines.dsh` | `>=0.2.1-rc.5 <0.4.0` 放行 rc.2；profile 的 bundle 列表里 `dsh-mindmap` enabled，无 `incompatible-version` |
| 接口可达 | `GET /dsh-mindmap/api/dsh`、`/api/maps`、`/api/model/config`、`/api/agent/session` 均 200（rc.1 的 `auth: 'anonymous'` 继续生效） |
| 能力快照 | `tools.register/root`、`agents.create/resume/get`、`systemPrompt.section` 均为 true；`webServer`、`llm`、`agentDefaultModel`、`attachments`、`sessionTitle` 均在 |

结论：**0.3.0-rc.2 不需要改代码、也不需要发新版**（版本保持 1.0.3）。
未做：没有在 rc.2 上重跑真会话 / 六个工具 / 切换模型（会花模型额度）；这几项沿用 rc.1 的实跑结论，rc.2 的包对比也没有碰到它们。
注：`GET /api/dsh` 的能力快照里 `services.workspaceRegistry` 为 `false`（0.3.0-rc.1 没留这项快照；`dsh-workspace` 源码除版本号外无变化，服务本身仍在），会话挂载未在 rc.2 上重跑。

---

## 「0.3.0-alpha.1 覆盖了 0.2.3-alpha 系列吗」

**功能演进上是后继，但依赖集合不是严格超集。**

支持的证据：

- 时间线：`0.2.3-alpha.4`(12-05) → `0.3.0-alpha.1`(12-11) → `0.3.0-rc.1`(12-12)；**0.2.3 从来没发过正式版**。
- cordis 依赖单调推进：`~4.2.0-alpha.3` → `~4.2.0-alpha.4` → `~4.2.0`。
- 0.3.0-rc.1 的发布说明明确写「汇总了自 v0.2.2-rc.5 以来的主要变更」，0.2.3-alpha 系列正好落在这个区间。
- `docs/upgrade-guide` 按版本目录累积保留，`v0.2.3-alpha.*` 的指南在 0.3.0 里仍然算数。

要打折的地方（**不是超集**）：

| 只在 0.2.3-alpha.4 | 只在 0.3.0-alpha.1 |
|---|---|
| `@deepseek-ai/dsh-client-ui-environment` | `@deepseek-ai/dsh-client-ui-exec-host` |
| `@deepseek-ai/dsh-deepseek-chat-import` | `@deepseek-ai/dsh-latest-reminder` |
| — | `@deepseek-ai/dsh-sdk-preset` |

也就是说：**0.2.3-alpha 的全部演进都进了 0.3.0 线，但其中个别插件包在这一步被移除/改名**
（`deepseek-chat-import` 的移除对应升级指南 `v0.2.3-alpha.4/deepseek-chat-import-bundle-retired`）。
对本插件**没有影响**——这两个包本插件都没用。

另外：`docs/upgrade-guide` 里**没有 `v0.3.0-rc.1` 目录**，最后一个破坏性变更指南停在 `v0.3.0-alpha.1`，
说明 alpha.1 → rc.1 没有新增破坏性变更（两个版本只隔一天，属修 bug 的 rc）。

---

## 自查（换版本后第一眼看这个）

```powershell
# 插件宿主活着就会回 JSON；caps 里是这次运行时真实提供的能力
Invoke-RestMethod "http://127.0.0.1:<端口>/dsh-mindmap/api/dsh" | ConvertTo-Json -Depth 6
```

启动日志里也会有一行：`[dsh-mindmap] DSH 能力 runtime=… tools=register+root(0.3.x) …`

判据：

- `tools.register: true` 且 `tools.root: true` → **0.3 线**，工具照常挂（注册进该 Agent 自己的 scope）；
- `tools.register: true` 且 `root: false` → **0.2.x 线**；
- `register: false` → 这个宿主的 tools 只剩 `get/getAll`，工具挂不上（日志会写「专属工具没挂全」）；
- `runtime` 只作显示，**不要**拿它做分支判断。

---

## 本机从 0.2.1-rc.5 升到 0.3.0-rc.1（2026-12-14 已完成）

升级前做过的事（留档，换机器时照做）：

```powershell
# 1) 用户数据打包（唯一不可逆的东西）；升级不改 data/ 结构，但先备份
#    备份落在 D:\DSH-Data\workspace\导图\升级备份\dsh-mindmap-data-<时间戳>.zip
# 2) engines.dsh 已是 >=0.2.1-rc.5 <0.4.0，放行 0.3.0-rc.1，不用改
# 3) node tools/build.mjs 绿（升级不依赖这一步，但保证 lib/ 与 src/ 同步）
```

升级后按顺序看四件事（本机这四条都过了；换机器/下次升级照跑一遍）：

1. `GET /dsh-mindmap/api/dsh` → 期望 `tools.root: true`、`tools.register: true`；
2. 启动日志那一行 → `tools=register+root(0.3.x)`；
3. 发一句需要读卡的话（图库里点开任一张图，或 `POST /api/agent/chat`）→ 看 Agent 是否真调了 `mindmap_*` 工具（这是工具可见性的唯一实证）；
4. 换一次模型/思考等级再提问 → 期望**立刻生效**（0.3 走 `agent.model.select()`）；没生效先看日志里有没有「写模型选择失败」，再解压会话日志看 `model/selection` 与 `request/header` 对不对。

> 0.3 起会话日志是 **zstd** 压缩的（`session.v4.jsonl.zstd`），`Select-String` 直接读会是空的；
> 要查得先解压：`node -e "process.stdout.write(require('node:zlib').zstdDecompressSync(require('node:fs').readFileSync(process.argv[1])))" <文件>`。

回退：卸载后装回 0.2.x 的包（同路径换版本号），`data/` 用备份覆盖回去即可。

---

## 靶场怎么搭（0.3 实测用）

```powershell
# 1) 插件用副本，绝不共享 data/
Copy-Item D:\DSH-Data\plugins\dsh-mindmap D:\DSH-Data\plugins\dsh-mindmap-030 -Recurse

# 2) 装 0.3.0 到独立目录，用独立 DSH_HOME 与独立 profile
#    $env:DSH_HOME = "D:\DSH-Data\.dsh-030"
#    profile 里 dsh-mindmap 指向 dsh-mindmap-030

# 3) 进靶场先看自查接口与启动日志，把真实报错记下来
```

安装包：`https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.1-win-x64.exe`
（0.2.2-rc.5 的包同路径可下，用于回退）

---

## 自更新：为什么分三档

插件自己检查更新、自己装（`src/host/update.js`）。能走哪条路取决于宿主的 `pluginManager` 有什么：

| 宿主 | 可用方法 | 在插件里表现为 |
|---|---|---|
| **0.2.1-rc.5** | `installBundle` `removeBundle` `setPluginEnabled` … | 只能走 `installBundle(spec#新tag)`；**没有版本号校验**，也就是“不保证你装的是更高的版本” |
| **0.2.2-rc.5+** | 多出 `updateBundle` `planGitUpdate` `listVersions` | 走官方 `updateBundle(name, version)`；它内部用 `semver.gt(version, 已装)` 卡住，**版本号必须严格递增**，否则直接拒绝 |
| `link:` / `file:` 安装 | —— | 不提供更新按钮（本地开发链接，更新 = 改代码） |

两条由此推出的规矩：

1. **每次发版都要改 `package.json` 的 `version` 并打 tag**，否则 0.2.2+ 的官方更新路径会拒绝（它比的是版本号，不是 commit）。
2. 更新装完**必须重启宿主**——宿主代码只在 DSH 启动时加载。状态落在 `data/update.json`，重启后新实例据此显示「已更新，重启生效」。

---

## 分发与命名（不是版本问题，但会让人装错）

npm 上的 `dsh-mindmap` **是另一个项目**（`guhanfei-ai/dsh-mindmap`，也是 DSH 的导图插件，MIT，独立维护）。
本插件没有发布到 npm（`package.json` 里 `private: true`），只从 GitHub 分发：

```powershell
dsh plugin --profile desktop add github:leafechoes/dsh-mindmap
```

- 不带 `github:` 的短名字 `dsh plugin add dsh-mindmap` 会按 npm 解析，装到**别人的插件**。
- 以后若要发 npm，名字得换（`@leafechoes/dsh-mindmap` 等），不能沿用 `dsh-mindmap`。
- 本插件**不提供** npm 更新通道：更新靠重新执行 `add` 拉 main HEAD；要锁版本就在 spec 后缀写 `#v1.0.0`。

---

## 一条原则

**按能力分支，不按版本号分支。** 版本号判错是静默失败（就像 `<0.3.0` 放行了 0.3.0-rc.1），
能力探测判错是显式失败（日志里会写「没挂全」）。后者能查，前者只能猜。
