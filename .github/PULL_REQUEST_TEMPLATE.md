## 改了什么

<!-- 一句话说清这个 PR 解决什么；关联的 issue 用 #123 引一下 -->

## 怎么验证

<!-- 跑了哪些自测、看了哪些界面、有没有截图 -->

## 检查

- [ ] `node tools/build.mjs` 跑过，`lib/` 的改动一起提交了（CI 会比对）
- [ ] 纯逻辑自测通过：`test-plan` / `test-learn` / `test-symbols` / `test-chat` / `test-sections` / `test-usage`
- [ ] 没有把 `data/`、个人导图、含私人内容的截图放进提交
- [ ] 改了行为的话，`CHANGELOG.md` 加了对应条目
