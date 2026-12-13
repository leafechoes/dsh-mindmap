# 架构

插件分两半：**Host**（Node 侧，管文件、材料、模型调用、HTTP 路由）和 **Client**（浏览器侧，一个 React 画布）。
两边只通过同源的 `/dsh-mindmap/api` 通信——客户端不能直接读写文件，宿主也不碰 DOM。

```
src/host/index.js        HTTP 路由、导图增删改查、材料解析、导出
src/host/sessionAgent.js 每图一条 DSH 会话：创建 / resume / 工具注册 / 标题与工作区
src/host/agent.js        受控生成管线：读材料 → 出计划 → applyPlan 落图
src/host/chatStore.js    对话抄本（chat.json + chat-history.jsonl）
src/host/sections.js     材料分章、两段式检索
src/client/entry.js      注册左侧图标 + 主面板
src/client/App.js        图库 ⇄ 编辑器
src/client/Canvas.js     画布、卡片、连线、符号面板、路径条
src/client/Editor.js     顶栏、导出、AI 面板开关
```

## 数据布局

```
data/
├─ index.json                 导图索引
├─ mindmap/                   插件唯一的会话工作区（左侧「思维导图」）
├─ logs/agent.log             会话/工具失败日志
├─ maps/<id>/
│  ├─ map.dshmm               导图本体（UTF-8 JSON）
│  ├─ assets/                 图片、图解、视频副本
│  ├─ materials/              解析出的 markdown 正文
│  └─ mindmap/                该图的簿记目录（不是会话 cwd）
│     ├─ agent.json           {sessionId, createdAt, turns, effort, workspaceId, lastError}
│     ├─ chat.json            面板用的对话抄本（最近 200 条，整文件原子替换）
│     ├─ chat-history.jsonl   更早的消息（只追加，永不删）
│     ├─ materials.json       材料清单
│     └─ runs/<runId>.json    每次批量生成的日志与结果
├─ backups/<id>/              历史版本快照（保留 20 个）
└─ trash/                     回收站
```

`data/` 不进版本库：插件启动时自己建，示例图从 `templates/welcome/` 复制。

## 导图文件格式

`map.dshmm` 是一个 JSON：

```jsonc
{
  "version": 1,
  "id": "mm_xxx",
  "title": "欢迎使用",
  "view": { "x": 0, "y": 0, "zoom": 1 },
  "theme": { "preset": "black-grid", "bg": "#0d0d0f", "accent": "#7aa2ff", "heading": { "1": {...} } },
  "settings": { "learnMode": "full", "legendVisible": true, "figuresEnabled": true },
  "cards": [
    {
      "id": "cxxx", "level": 1, "type": "card", "x": 0, "y": 0, "w": 320, "h": 64,
      "text": "# 标题", "tags": ["概念"], "state": "none", "collapsed": false,
      "createdBy": "user", "autoSize": true, "image": null, "source": null
    }
  ],
  "edges": [{ "id": "exxx", "from": "c1", "to": "c2", "kind": "trunk", "type": "derive", "label": "" }],
  "paths": [],
  "createdAt": "…",
  "updatedAt": "…",
  "revision": "sha1(其余字段).slice(0,16)"
}
```

`revision` 是**乐观锁**：保存时带上次读到的 `revision`，对不上说明别处改过，宿主回最新版让用户选。
视角（`view.x/y/zoom`）只在文件里存默认值，真实视角放 localStorage，免得换窗口大小就错位。

## Host 接口

`/dsh-mindmap/api`（POST 需要 `x-mindmap: 1` 头）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/maps` | 列表 + 回收站 |
| GET | `/map/read?id=` | 读导图（图没了回 404 + `missing:true`） |
| POST | `/map/create` | 新建 |
| POST | `/map/save` | 保存（`revision` 冲突时返回最新版） |
| POST | `/map/rename` / `copy` / `delete` / `restore` / `purge` | 改名 / 复制 / 回收站 |
| POST | `/asset` | 上传图片（base64） |
| GET | `/asset?id=&path=` | 取图片 |
| GET | `/static/*` | KaTeX 字体等静态资源 |
| POST | `/material/import` | 导入材料（base64），解析后返回尺寸 / 字数 / 图片数 |
| GET | `/material/list?id=` | 材料清单 |
| POST | `/material/remove` | 移除材料 |
| POST | `/agent/chat` | 跟这张图的会话 Agent 说话（真会话；失败自动降级并回 `mode:"fallback"`） |
| GET | `/agent/session?id=` | 会话状态（sessionId / 轮数 / 是否 live） |
| GET | `/agent/history?id=` | 对话抄本 `{messages, total}` |
| GET | `/agent/history-before?id=&beforeId=&limit=` | 往前翻 |
| POST | `/agent/run` | 启动一次批量生成（异步） |
| GET | `/agent/status?id=` | 运行状态与日志（客户端轮询） |
| GET | `/map/backups?id=` | 历史版本列表 |
| POST | `/map/restore-backup` | 恢复某个快照（先备份当前） |

## 真会话怎么接

关键 API 只有这几行：

```js
const handle = await ctx.agents.create({
  sessionId: 'session-' + randomUUID(),          // 或 agents.resume({ resumeSessionId })
  agentOptions: { provider, model, reasoningEffort },  // 模型只认 agentOptions，放 options 会被忽略
  meta: { cwd },                                  // 工作目录，决定左侧列表的分组
  setup(agentCtx) {                               // 只对这个 Agent 生效的工具与提示词
    agentCtx.get('tools').register(definition)
    agentCtx.get('systemPrompt').section({ name: 'mindmap-agent', order: 10, text: SYSTEM_PROMPT })
  },
})

// 发消息：必须带 source，否则 loop 里 message.source.kind 会抛 TypeError
handle.agent.followup({ id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
await handle.agent.whenIdle()

// 读回复：从提问前的 seq 开始扫会话事件
for (let seq = from; seq < session.seq; seq++) {
  const event = session.eventAt(seq)            // assistant/message | tool/call | turn/end
  if (event.type === 'assistant/message') {
    text = event.data.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
  }
}

// 标题 = 导图名；会话挂进唯一的插件工作区（cwd 必须等于工作区目录，否则挂不上）
ctx.get('sessionTitle').rename(handle.agent.session, doc.title)
const registry = ctx.get('workspaceRegistry')
const ws = (await registry.resolveByPath(dir)) || (await registry.create(dir, '思维导图'))
await ws.attachSession(handle.agent.session.id)   // 左侧列表才会分组
```

宿主里为什么需要 `webServer`：客户端只能读 Remote，没有通用写 Remote，
所以插件自带一条同源 HTTP 通道；所有写请求要求自定义头 `x-mindmap`，挡掉跨站表单。

## 预览页

`/dsh-mindmap/preview` 是给验收用的预览页（**与插件入口共用 `src/client/App.js`** + 真实接口），
不参与 DSH 运行时；`?map=<id>` 指定「上次打开的是这张」，`?reset=1` 回到图库。

不想开 DSH 也能看界面（只读，用 `templates/welcome` 里的示例图）：

```bash
node tools/preview-static.mjs     # http://127.0.0.1:6510/dsh-mindmap/preview
```
