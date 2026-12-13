# 开发

```bash
pnpm install
node tools/build.mjs     # 构建 lib/index.js、lib/client.js、lib/preview.js、KaTeX 字体
```

`lib/` 是构建产物，**随仓库提交**：用户装完就能用，不需要在自己机器上跑构建。
改完 `src/` 记得重新 build 并一起提交——CI 会比对 `lib/` 和 `src/` 是否同步。

## 本地预览

不启动 DSH 也能看界面（只读，用 `templates/welcome` 里的示例图）：

```bash
node tools/preview-static.mjs     # http://127.0.0.1:6510/dsh-mindmap/preview
```

带 `?map=<id>` 看 `data/` 里某张真图，`?reset=1` 看图库。这个站只读：保存请求回 ok，不落盘。

## 自测

分两类。**纯逻辑**（不需要宿主、CI 里跑）：

```bash
node tools/test-plan.mjs      # 落图语义：井号推断层级、连线端点、布局（22 条）
node tools/test-learn.mjs     # 学习视角：深度过滤 / 折叠 / 路径 / 掌握度（29 条）
node tools/test-symbols.mjs   # 符号库：261 个符号逐条 KaTeX 渲染、不许有汉字/缺字形（23 条）
node tools/test-chat.mjs      # 对话存储：200 条窗口 + 更早转存、并发不丢（17 条）
node tools/test-sections.mjs  # 材料分章与两段式检索（92 条）
node tools/test-usage.mjs     # 用量统计与原子写（38 条）
```

**端到端**（需要跑起来的宿主 + 无头 Edge，`DSH_PORT` 指到宿主端口）：

```bash
node tools/test-host.mjs      # 直接驱动 Host 路由（22 条断言）
node tools/verify-ui.mjs      # 创建/编辑/连线/主题/排版/搜索
node tools/verify-ui2.mjs     # 标签/本质/撤销/多选对齐/导出
node tools/verify-ui3.mjs     # 缩放/平移/删除/撤销/持久化（9 条）
node tools/verify-ui4.mjs     # 符号/缩放柄/改名/回收站（9 条）
node tools/verify-ui5.mjs     # 真会话：画布入口、面板状态条、发一句话、会话 id（7 条）
node tools/verify-ui6.mjs     # 记忆里的图被删了要退回图库（5 条）
node tools/verify-p3.mjs      # 三档/折叠/自测/路径/AI解释/空态/快捷键（17 条）
node tools/verify-persist.mjs # 历史持久化：重启宿主 / 删图 / 恢复（12 条）
node tools/verify-history-ui.mjs # 历史面板：200+12 条、「载入更早」、视口不跳（7 条）
node tools/verify-restore-chat.mjs # 删图恢复后接着聊（8 条，真调模型）
node tools/verify-select-theme.mjs # 下拉配色：深/浅主题都不许白底白字（28 条）
node tools/verify-symbols-ui.mjs # 卡片尾折叠 + 符号面板真实交互（20 条）
node tools/verify-ux.mjs      # 首屏缩放 / Enter·Tab·Shift+Enter / 右键菜单（22 条）
node tools/check-welcome.mjs mm_welcome01  # 欢迎导图渲染验收：卡片数/公式/重叠/层级配色
node tools/verify-p2.mjs      # 端到端：导入四种材料 → 生成 → 截图（会真调模型）
```

浏览器用 `tools/browser.mjs` 找本机 Edge；缺了先 `node tools/browser.mjs --install-shell`。

## 欢迎导图模板

`templates/welcome/` 是首次启动复制进库的示例图，由一张真图脱敏导出：

```bash
node tools/make-welcome-template.mjs                       # data/maps/mm_welcome01 → templates/welcome
node tools/make-welcome-template.mjs <图目录> <输出目录>
```

脚本会复位 `state` / `collapsed`、删掉与对话记录逐字相同的 `note`，只搬被卡片引用的 assets，
并且不写 `revision` / 时间戳（首次启动时由宿主补）。

## README 截图

`docs/images/*.png` 由 `tools/make-readme-shots.mjs` 生成：它先起 `preview-static`，
再用无头 Edge 在 1600×1000 下截两张（图库 / 画布）。

```bash
node tools/make-readme-shots.mjs
```

截图里的图**只能是示例图**（`templates/welcome`），不要用自己的学习资料。

## 发版

1. 改 `package.json` 的 `version`，在 `CHANGELOG.md` 顶部加一段。
2. `pnpm install && node tools/build.mjs`，确认 `lib/` 有更新。
3. 提交、打 tag、推送：

```bash
git add -A
git commit -m "feat: …"
git tag -a v1.0.1 -m "v1.0.1"
git push --follow-tags
gh release create v1.0.1 --title "v1.0.1" --notes-file /tmp/notes.md
```

用户更新到指定版本：

```powershell
dsh plugin --profile desktop add github:leafechoes/dsh-mindmap#v1.0.1
```
