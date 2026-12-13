# 安全

## 报告问题

请不要在公开 issue 里贴漏洞细节。用 GitHub 的私密报告：

<https://github.com/leafechoes/dsh-mindmap/security/advisories/new>

（仓库的 Security 页 → Advisories → New draft security advisory）

请在报告里写：影响版本、复现步骤、可能的后果。收到后会先确认，再一起定修复和披露时间。

## 这个插件的安全边界

- Host 只监听 DSH 宿主的同源 HTTP 通道，所有写请求要求自定义头 `x-mindmap`，用来挡跨站表单。
- 取图 / 读静态资源都会把路径限制在导图目录和 `lib/` 之内，不接受任意路径。
- 导图、材料、对话抄本都是本地文件，不经过插件作者。
- 材料生成 / AI 对话 / AI 解释会把相关文本发给**你在 DSH 里配置的模型服务商**，这一点按 DSH 的模型设置走。
- 插件给每张图的会话只注册三个工具（`mindmap_read` / `mindmap_apply` / `material_read`），
  Agent 不能执行命令、不能联网。
