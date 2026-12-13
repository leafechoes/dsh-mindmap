# DSH 版本适配

> 目标版本：**v0.2.2-rc.5**、**v0.3.0-alpha.1**（同线后继 v0.3.0-rc.1，nightly 通道当前推的就是它）
> 支持策略：**一个包体**，运行时按「能力」探测分支——不是两个包体，也不按版本号分支
> 最后更新：2026-12-13 16:19（本轮只做准备，未做 0.3.0 实跑验证）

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

### v0.3.0-alpha.1 —— 有真活儿

| 项 | 状态 | 说明 |
|---|---|---|
| `engines.dsh` | ✅ 已做 | `<0.4.0` |
| 能力探测 | ✅ 已做 | `src/host/dsh/capability.js`，启动日志 + `GET /api/dsh` |
| 工具注册 | ⏳ 待实现 | 0.3 移除 `tools.register`，改 `ToolRegistry` + `set(agent, names)`。已收敛到 `src/host/dsh/tools.js` 的 `registry` 分支，目前**如实报失败**而不是静默跳过 |
| 会话 `ctx.agents.*` | ✅ 无需改 | 本插件用的就是 `create/resume`，正是 0.3 的目标接口 |
| `systemPrompt.section` | ✅ 无需改 | 0.3 保留，只改了消费方累计语义 |
| `llm.stream` | ⚠️ 待实测 | `purpose` 可选，本插件没传 |
| `agentDefaultModel` / `attachments` / `llm` | ⚠️ 待实测 | 10 处调用已统一走 `serviceOf()`（会吞掉 0.3 统一化的服务访问异常） |
| `dsh.client.inject` | 🚫 **先别动** | 0.3 推荐写 `<包名>/client`（`/client` 子路径是 0.2.3-alpha.2 才引入的）。0.2.1 上这个子路径**我没核实过**，而它直接决定客户端包能不能被解析——改错就是旧版立刻加载不了。等靶场实测再决定，别在这里猜 |
| 客户端产物 | ⚠️ 待实测 | 现形是手写 `__ModuleLoader__.load({id, factory})`。官方说明新预设产物向下兼容（旧版只是不认 `meta`），所以**一套产物喂两代**大概率成立，但没实测 |
| `shell.js` 选择器 | ⚠️ 待实测 | `[data-sidebar-mask]` / `[data-mobile-nav]`，0.3 调整过插槽 DOM 层级 |
| Node | ⚠️ 环境 | 0.3 起最低 24.22.3；本机 24.22.1。只影响构建/测试，不影响运行时（DSH 自带 node） |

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

启动日志里也会有一行：`[dsh-mindmap] DSH 能力 runtime=… tools=register(0.2.x) …`

判据：

- `tools.register: true` → 0.2 线，工具能挂上；
- `tools.registry: true` 且 `register: false` → 0.3 线，**当前会挂不上**（日志会写「专属工具没挂全」）；
- `runtime` 只作显示，**不要**拿它做分支判断。

---

## 靶场怎么搭（0.3 实测用）

```powershell
# 1) 插件用副本，绝不共享 data/
Copy-Item D:\DSH-Data\plugins\dsh-mindmap D:\DSH-Data\plugins\dsh-mindmap-030 -Recurse

# 2) 装 0.3.0 到独立目录，用独立 DSH_HOME 与独立 profile
#    $env:DSH_HOME = "D:\DSH-Data\.dsh-030"
#    profile 里 dsh-mindmap 指向 dsh-mindmap-030

# 3) 进靶场先看自查接口与启动日志，把真实报错记下来，再改 registry 分支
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
