# 参与开发

感谢愿意花时间。这个仓库不大，规矩也少，主要是别把构建产物和本机数据搞混。

## 环境

- Node.js **22+**（DSH 自带的是 24，用它的也行）
- pnpm **11**
- 一个能跑起来的 DSH（调试界面时需要）；只想改样式可以不开，见下面「本地预览」

```bash
pnpm install
node tools/build.mjs
```

## 挂到 DSH 里调试

在插件仓库目录里：

```powershell
dsh plugin --profile desktop add "link:C:\path\to\dsh-mindmap"
```

改完 `src/` 跑一次 `node tools/build.mjs`，在「插件」面板里禁用再启用（或重启宿主）即可加载新代码。
`data/` 会出现在插件目录里，这是运行时数据，**不要提交**。

## 本地预览（不开 DSH）

```bash
node tools/preview-static.mjs   # http://127.0.0.1:6510/dsh-mindmap/preview
```

只读，用的是 `templates/welcome` 里的示例图，适合调样式。

## 提交前

```bash
node tools/build.mjs   # lib/ 是构建产物，要跟源码一起提交
node tools/test-plan.mjs && node tools/test-learn.mjs && node tools/test-symbols.mjs
node tools/test-chat.mjs && node tools/test-sections.mjs && node tools/test-usage.mjs
```

CI 会检查 `lib/` 是否与 `src/` 一致，并跑上面这几个纯逻辑自测；端到端脚本需要真宿主，按需本地跑
（清单见 [docs/development.md](docs/development.md)）。

## 代码约定

- 2 空格缩进、单引号、**不写分号**，跟现有文件保持一致；没有接 formatter，靠自觉。
- 注释写**为什么**，不写「这行在干嘛」。涉及 DSH 宿主行为的地方尽量标一下版本。
- 客户端不直接读写文件，一律走 `/dsh-mindmap/api`；宿主里没有通用写 Remote，这条通道是插件自己起的。

## 提交与 PR

- 提交信息：`feat: …` / `fix: …` / `docs: …` / `chore: …`，一行说清做了什么。
- 改了用户可见行为，在 `CHANGELOG.md` 顶部「未发布」里加一条。
- PR 按模板填：改了什么、怎么验证、有没有截图。
- **不要提交**：`data/`、个人导图文件、含私人内容的截图。README 里的截图只能用 `templates/welcome` 的示例图。

## 安全

发现安全问题不要开公开 issue，见 [SECURITY.md](SECURITY.md)。
