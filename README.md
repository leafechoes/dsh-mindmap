# dsh-mindmap

[![DSH](https://img.shields.io/badge/DSH-0.2.x-5b76c0)](#兼容性)
[![DSH next](https://img.shields.io/badge/DSH_0.3-%E5%B7%B2%E9%80%82%E9%85%8D-brightgreen)](#兼容性)
[![CI](https://github.com/leafechoes/dsh-mindmap/actions/workflows/ci.yml/badge.svg)](https://github.com/leafechoes/dsh-mindmap/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Release](https://img.shields.io/github/v/release/leafechoes/dsh-mindmap?display_name=tag)](https://github.com/leafechoes/dsh-mindmap/releases)

**在 DeepSeek Harness 里，把学习材料变成一棵可编辑的思维导图。**

卡片式知识树 + 整幅画布。每张导图自带一条真的 DSH 会话，可以让它读材料、加卡片、改结构；
也可以自己拖、自己改字。内置三档学习模式、遮挡自测、间隔重复和学习路径。

![思维导图面板：欢迎使用导图](docs/images/canvas.png)

## 能做什么

| | |
|---|---|
| **画布** | 黑底网格默认，6 套外观；框选（框选后整块拖动）、平移、缩放、撤销/重做、五种排版样式 + 自动排版开关、搜索定位；一张画布可以放好几棵树 |
| **卡片** | markdown-lite + KaTeX / mhchem（行内、块级、`\ce{}`）、图片与图解卡、`((卡id))` 概念引用、标题 1–6 级、八手柄缩放、多选对齐、成组移动 |
| **连线** | 主干圆角正交（轻量避让）、跨分支虚线贝塞尔；可加标签、切类型、切换主干-关联 |
| **学习** | 三档学习模式（概览 / 细读 / 推导）、分支折叠、遮挡自测、SM-2 间隔重复、到期复习、学习路径（主干 / 难度 / 依赖） |
| **AI** | 每图一条真会话，带六个专属工具（读卡 / 加卡 / 改卡 / 材料目录 / 搜材料 / 读某节）；**模型与思考等级按图选**（选项与 DSH 的选择器同源，DeepSeek 默认标准，导图优先）；「AI 解释」结果进同一份会话历史 |
| **材料 → 导图** | md / txt / docx / pptx / doc / ppt / pdf / 图片，每份材料一个「生成导图」（只参考这一份，生成后标「已生成」不重复生成），解析成 markdown 并抽图，可并进现有树也可自成新树（视频暂不支持） |
| **数据** | 一张图一个文件（UTF-8 JSON + revision 乐观锁）；650ms 自动保存、历史版本回滚、导出 Markdown / SVG / PNG |

## 安装

先装好 DeepSeek Harness（适配 0.2.x 与 0.3.0，后者已在 0.3.0-rc.1 上实跑、0.3.0-rc.2 实载复核，见[兼容性](#兼容性)），选你实际在用的 profile：

```powershell
# 桌面版
dsh plugin --profile desktop add github:leafechoes/dsh-mindmap

# 用 dsh web 时
dsh plugin --profile web add github:leafechoes/dsh-mindmap
```

> **别装错**：npm 上有个同名但无关的 `dsh-mindmap`（`guhanfei-ai/dsh-mindmap`，也是 DSH 的导图插件）。
> **本插件没有发布到 npm**；`dsh plugin add dsh-mindmap`（不带 `github:` 的短名字）会按 npm 解析、装到那个项目去。
> 一律写全 `github:leafechoes/dsh-mindmap`。

装完在左侧「插件」面板里确认 `dsh-mindmap` 是启用状态，然后**完全重启宿主**。
`lib/` 已随仓库提交，装完不需要构建。

导图库右上角有一个版本码标：显示你当前装的版本，有新版本时会亮出来，点开能看到该版本的更新说明并一键更新（更新完仍需重启一次 DSH）。

> 材料解析的 Python 依赖由插件自己管：首次导入 PDF 时自动把 pypdf / cryptography 装进 `data/pylib`
> （离线轮子随包提供，不用联网、不用手动 pip），换机器或 DSH 升级运行时都会自动补。
> **视频（mp4 / mov / webm）暂不支持**，下个版本再接；界面里有标注。

首次启动会自动带一张「欢迎使用」导图（189 张卡、两棵树：16 节功能导览 + 一棵用「提交材料」建出来的高数示例树），
不联网、不用手动导入。

## 三分钟上手

1. 左上角图标栏第三个「思维导图」图标（或左侧导航「思维导图」）→ 打开导图库。
2. 「新建导图」→ 自动带一张一级标题卡。
3. 双击卡片改字；双击空白建新卡；把鼠标移到卡片右边拖 `+` 出来 = 拉子卡并连线。
4. 空白处左键拖 = 框选；空格 / 中键拖 = 平移；滚轮 = 缩放。
5. 右键卡片：改为标题 / 一句话本质 / 标签 / 复制 / 删除 / 对齐。右键连线：改标签与类型 / 切换主干-关联。
6. 画布右上「＋ 材料」导入资料 →「生成导图」；「AI 对话」直接跟这张图的 Agent 说话。

![导图库](docs/images/library.png)

> 更细的用法（卡片写法、连线类型、学习工具、材料解析、会话历史）在 [docs/guide.md](docs/guide.md)。

## 兼容性

| 项目 | 值 |
|---|---|
| 适配的 DSH 版本 | **0.3.0-rc.2**（实载复核，无需改代码）、**0.3.0-rc.1**（实跑通过）与 **0.2.2-rc.5**（桌面版；0.2.1-rc.5 起同一线内兼容，一套包体按能力选路） |
| 0.3.0 | **已适配**（2026-12-14 在 0.3.0-rc.1 上实跑：会话新建 / 恢复、六个专属工具、工作区挂载、模型切换都过；0.3.0-rc.2 只改了 CUA，本插件实载与接口复核通过，版本仍为 1.0.3）；逐项状态见 [COMPATIBILITY.md](COMPATIBILITY.md) |
| 兼容声明 | `package.json` → `engines.dsh: ">=0.2.1-rc.5 <0.4.0"` |
| 运行环境 | 用 DSH 自带的 Node 24 / Chromium，插件不需要另装 Node 或浏览器 |

> **为什么是 `<0.4.0` 而不是 `<0.3.0`**：DSH 的兼容性检查是
> `semver.satisfies(runtime, range, { includePrerelease: true })`，预发布版参与比较，
> 所以 `<0.3.0` **挡不住 0.3.0-rc.x**（`0.3.0-rc.1 < 0.3.0`）。旧范围给的是假保险：
> 1.0.2 及更早会被 0.3 放行，但会在 0.3 上踩「路由 401 + 换模型报错」；**1.0.3 起才是真适配**。

插件通过 DSH 的插件 API 取用这些宿主能力，所以和宿主版本是绑定的：

- **Host**：`webServer`（注册 `/dsh-mindmap/*` 路由）、`agents` + `llm` + `agentDefaultModel` + `attachments`
  （每图一条真会话、流式生成）、`sessionTitle` / `workspaceRegistry`（会话挂进「思维导图」工作区）。
- **Client**：`slots`（左上角图标栏 `sidebar.panellist` + 中部主面板 `main`），产物按宿主约定用
  `window.__ModuleLoader__` 加载。

DSH 升级后的最小回归：图标栏第三个图标出现 → 导图库能打开 →「AI 对话」能流式返回。

换大版本时要多看两处：`GET /dsh-mindmap/api/dsh`（这次运行时真实提供的能力快照）与启动日志里那行
`[dsh-mindmap] DSH 能力 …`。两者都会写明工具注册走的是 0.2 的 `register` 还是 0.3 的根注册表
（`register+root(0.3.x)`）——两代都挂得上；只有宿主连 `register` 都没有时，日志才会写「专属工具没挂全」。
完整清单见 [COMPATIBILITY.md](COMPATIBILITY.md)。

## 数据放在哪

所有导图都在插件目录的 `data/` 下：`maps/<id>/map.dshmm` 是本体，`assets/` 是图，`materials/` 是解析后的正文，
`backups/` 是历史快照，`trash/` 是回收站。`data/` 不进版本库，卸载插件前记得先导出或备份。

- **本地文件**：导图、材料、对话抄本都只写在你自己的磁盘上，不经过插件作者。
- **会用到模型的地方**：材料生成、AI 对话、AI 解释会把相关文本发给 DSH 里配置的模型服务商，
  按你在 DSH 里的模型设置走；不点这些按钮就不会发。
- `data/logs/agent.log` 只记失败原因，不含模型输出。

## 开发

```bash
pnpm install
node tools/build.mjs          # 构建 lib/（构建产物随仓库提交）
node tools/preview-static.mjs # 不开 DSH 也能看界面：http://127.0.0.1:6510/dsh-mindmap/preview
node tools/test-plan.mjs      # 纯逻辑自测（还有 learn / symbols / chat / sections / usage）
```

完整的自测清单、发版流程、模板与截图生成见 [docs/development.md](docs/development.md)；
Host 接口、数据格式、真会话接法见 [docs/architecture.md](docs/architecture.md)。

## 目录结构

```
src/host/        Host 半：HTTP 路由、导图读写、材料解析、会话 Agent、导出
src/client/      客户端：画布、卡片、编辑面、符号面板、学习工具
lib/             构建产物（index.js / client.js / preview.js / KaTeX 字体），随仓库提交
templates/       首次启动复制的示例图（脱敏过）
locale/          中英文案
tools/           构建、预览、自测、截图脚本
docs/            使用指南 / 架构 / 开发 / 边界
```

## 已知限制

- 学习模式依赖 `depth`：Agent 生成的卡会标 1–3，纯手绘的卡都在第 1 层，「概览」对手绘图没区别。
- 复习排期只看「上次打分 + 间隔」，没有按做题正确率动态调整。
- 「生成导图」仍走受控管线（一次返回整张图 JSON），只有对话走真会话。
- 视频只抽帧看画面，没有语音转写；扫描版 PDF 没有文本层。
- SVG / PNG 导出用 foreignObject，KaTeX 字体会退化成系统字体。
- 500 张卡以上还没做视口裁剪。

完整清单（含设计自检记录）在 [docs/limits.md](docs/limits.md)。

## 许可

[MIT](LICENSE)。欢迎开 Issue 提问题或需求，改动请走 PR（见 [CONTRIBUTING.md](CONTRIBUTING.md)）。
