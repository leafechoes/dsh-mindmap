/**
 * 真会话 Agent（P2.5 正式版）——一张导图 = 一条 DSH 会话。
 *
 * 与 P2 的受控管线（buildPrompt → 一整坨 JSON → applyPlan）不同，这里的对话
 * 是宿主里一等公民的 Agent：
 *   · 会话出现在左侧会话列表，标题与导图名同步；
 *   · 会话自己带着历史，追问不用每次重喂上下文；
 *   · 注册四个专属工具（mindmap_read / mindmap_apply / mindmap_update / material_read），
 *     Agent 自己决定读什么、改哪里，改图走 revision 乐观锁。
 *
 * API 依据（从 app.asar 里 dsh-agent / dsh-agent-loop / dsh-headless 源码核对）：
 *   ctx.agents.create({ sessionId, meta: { cwd }, agentOptions: { provider, model }, setup })
 *   ctx.agents.resume({ resumeSessionId, agentOptions, setup })
 *   agent.followup(<user message>)   // 消息必须带 source: { kind }，否则 loop 里 message.source.kind 会炸
 *   agent.whenIdle()
 *   session.seq / session.eventAt(seq) → 'assistant/message' | 'tool/call' | 'turn/end'
 *   ctx.get('sessionTitle').rename(session, title)  → 固定会话标题
 *   ctx.get('tools').register(definition)            // 在 agentCtx 上注册 = 只对该 Agent 可见
 *   ctx.get('systemPrompt').section({ name, order, text })
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildContext, CARD_TAGS } from './agent.js'
import { SYSTEM_PROMPT } from './prompts.js'
import { BRANCH_TYPES } from '../client/edges.js'
import { isFigureCard } from '../client/cardModel.js'
import { buildSections, searchMaterials } from './sections.js'
import { addUsage } from './usage.js'
import { branchNameOf, treeScope } from './tree.js'
import { serviceOf } from './dsh/capability.js'
import { describeReport, installAgentTools } from './dsh/tools.js'

const BINDING = 'agent.json'
const ASK_TIMEOUT = 240000
const MAX_OUTLINE = 120
const WORKSPACE_TITLE = '思维导图'

/* ------------------------------------------------------------ 小工具 */

function firstLine(card) {
  const raw = String(card?.text || '').replace(/^#{1,6}\s*/, '').replace(/\s+/g, ' ').trim()
  return raw.split('\n')[0].slice(0, 48) || '(空)'
}

function cardLine(card) {
  // 标签也跟着打出来：不加（或只加「题解」）时模型看不出这是一对题解卡
  const tags = Array.isArray(card.tags) && card.tags.length ? ' 〔' + card.tags.join('·') + '〕' : ''
  return `${card.id} | L${card.level || 0} | ${firstLine(card)}${tags}`
}

/**
 * 跨树支线带来的单张卡：只给这一张，不给它那棵树。
 * 支线另一头往往是一整棵无关的树，连带进来就等于白收窄。
 */
function strayBlock(doc, scope) {
  if (!scope || !scope.strays.length) return ''
  const byId = new Map((doc.cards || []).map((card) => [card.id, card]))
  const lines = scope.strays
    .map((item) => {
      const card = byId.get(item.id)
      if (!card) return ''
      const arrow = item.edge.from === item.id ? '→ 这棵树' : '这棵树 →'
      return `- ${cardLine(card)}　〔跨树支线·${branchNameOf(item.edge)}：${arrow}〕`
    })
    .filter(Boolean)
  if (!lines.length) return ''
  return ['【跨树的支线卡片】（在别的导图树上，只有这一张用支线连着；看这一张就够，别去读它那棵树）', ...lines].join('\n')
}

/** 没附上的树只说数量、不说标题：给了标题模型就会去聊不相关的内容。 */
function otherTreesLine(scope) {
  if (!scope) return ''
  const lines = []
  if (scope.otherTrees > 0) {
    lines.push(
      scope.strays.length
        ? `【别的导图树】整张画布还有 ${scope.otherTrees} 棵别的树（共 ${scope.otherCards} 张卡）：只带了上面那几张用支线直接连过来的单张卡，其余内容没有附上。`
        : `【别的导图树】这张画布还有 ${scope.otherTrees} 棵互不相干的导图树（共 ${scope.otherCards} 张卡），和这张卡没有支线相连，没有附上——和这次的问题无关。`,
    )
  }
  if (scope.dropped > 0) {
    lines.push(`（跨树支线太多，另有 ${scope.dropped} 张没列；用户明确要看整张画布时用 mindmap_read { scope: "all" }。）`)
  }
  return lines.join('\n')
}

/**
 * 卡片清单（id | 级别 | 首行〔标签〕）。
 * 传了 `scope` 就只列用户正看着的那张卡所在的那棵导图树 + 跨树支线连过来的单张卡。
 */
function outlineText(doc, limit = MAX_OUTLINE, scope = null) {
  const cards = Array.isArray(doc.cards) ? doc.cards : []
  const pool = scope ? cards.filter((card) => scope.ids.has(card.id)) : cards
  // **先列标题卡（图的骨架），再补正文卡**：图再大，第一轮也能看到"目录"，
  // 而不是只看到最早的 120 张——那才是"后半张失明"真正坑人的地方。
  const headings = pool.filter((card) => (card.level || 0) >= 1)
  const bodies = pool.filter((card) => (card.level || 0) < 1)
  const ordered = [...headings, ...bodies]
  const lines = ordered.slice(0, limit).map(cardLine)
  const hidden = ordered.length - lines.length
  if (hidden > 0) {
    lines.push(
      `…… ${scope ? '这棵树' : ''}还有 ${hidden} 张卡（mindmap_read 传 offset 翻页，或 query 搜关键词）`,
    )
  }
  return [lines.join('\n'), strayBlock(doc, scope), otherTreesLine(scope)].filter(Boolean).join('\n\n')
}

/**
 * 卡片自己带的图：图解卡的 `image`，以及正文里内嵌的 `![](assets/…)`。
 * 解释一张图解卡时必须把图一起发给模型——只给图注等于让它猜图。
 */
export function cardImageRels(card) {
  if (!card) return []
  const out = []
  if (card.image) out.push(String(card.image))
  const pattern = /!\[[^\]]*\]\(([^)]+)\)/g
  const text = String(card.text || '')
  let hit = pattern.exec(text)
  while (hit) {
    if (hit[1]) out.push(String(hit[1]))
    hit = pattern.exec(text)
  }
  return out
}

/**
 * 「你正看着哪张卡」——聊天时不带这条，用户说「这张卡」模型只能猜（图大了就讲错一张）。
 * 选中集合由面板带进来（/agent/chat 的 focus），这里只负责把它写成一句模型能用的上下文。
 */
function focusLine(doc, ids) {
  const cards = Array.isArray(doc?.cards) ? doc.cards : []
  const hit = (Array.isArray(ids) ? ids : [])
    .map((id) => cards.find((card) => card.id === id))
    .filter(Boolean)
    .slice(0, 3)
  if (!hit.length) return ''
  const lines = hit.map((card) => {
    const kind = isFigureCard(card) ? '图解卡' : card.level ? '标题卡' : '正文卡'
    const tags = Array.isArray(card.tags) && card.tags.length ? ' · ' + card.tags.join('·') : ''
    return `- ${card.id}「${firstLine(card)}」（${kind}${tags}）`
  })
  return [
    '【你正看着】' + (hit.length > 1 ? '用户当前选中了这几张卡' : '用户当前选中了这张卡') + '：',
    ...lines,
    '用户说「这张卡 / 它 / 这里」的时候就是指上面这些；要改就直接用这些 id，不要另外猜。',
  ].join('\n')
}

function materialSummary(materials) {
  if (!Array.isArray(materials) || !materials.length) return '（还没有导入材料）'
  return materials
    .map((m) => {
      const figs = (m.images || []).length
      const bits = [m.kind || '文件', m.chars ? m.chars + ' 字' : '', figs ? figs + ' 张图' : ''].filter(Boolean)
      return `- ${m.name}（${bits.join(' · ')}）id=${m.id}`
    })
    .join('\n')
}

/** 材料图库的编号表——和 host 侧 listMaterialImages 同一个顺序，figure 编号就是它。 */
function imageGallery(images) {
  if (!Array.isArray(images) || !images.length) return '（材料里没有可用的图片）'
  return images
    .map((img, index) => {
      const size = img.width && img.height ? ` · ${img.width}×${img.height}` : ''
      const where = img.page ? ' · ' + img.page : ''
      return `[${index + 1}] ${img.source}${where}${size} · ${String(img.rel || '').replace(/^assets\//, '')}`
    })
    .join('\n')
}

/** 学习状态一行：让 AI 知道哪些卡已掌握、哪些有疑问，讲得有的放矢（聊天永远不知道这些）。 */
function masteryLine(doc, scope = null) {
  const all = Array.isArray(doc?.cards) ? doc.cards : []
  // 收了窄就只报这棵树的状态：别把别的树的卡 id 丢进来（那些卡模型根本看不到）
  const cards = scope ? all.filter((card) => scope.ids.has(card.id)) : all
  if (!cards.length) return ''
  let mastered = 0
  const doubt = []
  for (const card of cards) {
    const state = String(card?.state || 'none')
    if (state === 'mastered') mastered += 1
    else if (state === 'doubt' || state === 'review') doubt.push(card.id)
  }
  if (!mastered && !doubt.length) return `共 ${cards.length} 张卡，还没打过掌握标记。`
  const list = doubt.slice(0, 8).join('/') + (doubt.length > 8 ? '…' : '')
  return `共 ${cards.length} 张卡，已掌握 ${mastered}、有疑问 ${doubt.length}${doubt.length ? '（' + list + '）' : ''}。`
}

function freezeMessage(message) {
  const deep = (value) => {
    if (Array.isArray(value)) return Object.freeze(value.map(deep))
    if (value && typeof value === 'object') {
      // 附件这类类实例要原样传下去：深拷贝会把它的原型丢掉，下游就认不出来了
      if (value.constructor && value.constructor !== Object) return value
      const out = {}
      for (const [key, item] of Object.entries(value)) out[key] = deep(item)
      return Object.freeze(out)
    }
    return value
  }
  return deep(message)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/* ------------------------------------------------------------ 一轮的进度 */

/**
 * 面板问的「它现在在干嘛」：
 *   一轮里会先 mindmap_read、再 mindmap_apply，中间各几秒到几十秒——
 *   这段时间界面只有「正在回复…」，用户会以为卡死（2026-12-13 用户明确要求补上）。
 * 会话事件里本来就有 tool/call（带 name 与 arguments），照着念就是进度。
 */
const TOOL_ACTIONS = {
  mindmap_read: '看导图',
  mindmap_apply: '写卡片',
  mindmap_update: '改卡片',
  material_read: '读材料',
}

/** 把工具参数压成一句能读的补充：「（8 张）」「（材料名）」。 */
function briefArgs(name, raw) {
  let args = null
  try {
    args = JSON.parse(String(raw || ''))
  } catch {
    return ''
  }
  if (!args || typeof args !== 'object') return ''
  const count = Array.isArray(args.cards) ? args.cards.length : 0
  if (count) return `（${count} 张）`
  if (name === 'material_read' && args.name) return `（${String(args.name).slice(0, 16)}）`
  if (name === 'mindmap_read' && args.cardId) return '（这张卡）'
  return ''
}

function turnSnapshot(session, from) {
  let phase = 'thinking'
  let action = ''
  let tools = 0
  let text = ''
  let ended = false
  const end = session.seq
  for (let seq = from; seq < end; seq++) {
    let event
    try {
      event = session.eventAt(seq)
    } catch {
      continue
    }
    if (!event) continue
    if (event.type === 'step/start') {
      // 一次模型调用开始：接下来是模型在出内容（可能是长句，也可能是要调工具）
      phase = 'writing'
    } else if (event.type === 'step/end') {
      phase = 'thinking'
    } else if (event.type === 'tool/call') {
      const name = String(event.data?.name || '')
      tools += 1
      action = (TOOL_ACTIONS[name] || name || '做事') + briefArgs(name, event.data?.arguments)
      phase = 'tool'
    } else if (event.type === 'tool/result') {
      // 工具回来了，模型接着出下一句
      phase = 'writing'
    } else if (event.type === 'assistant/message') {
      const joined = (event.data?.message?.content || [])
        .filter((block) => block?.type === 'text')
        .map((block) => block.text)
        .join('')
      if (joined.trim()) {
        text = joined.trim()
        phase = 'replying'
      }
    } else if (event.type === 'turn/end') {
      ended = true
    }
  }
  return { phase, action, tools, text, ended }
}

/** 一批最多改多少张卡（跟 mindmap_apply 的 60 张分开：改比加更容易出错，收窄一点）。 */
export const MAX_UPDATES = 20

/**
 * mindmap_update 的执行体：校验参数 → 落盘 → 给模型一段能对上号的结果。
 * 导出是为了单测能塞一个假 host 直接跑（不用真模型）。
 */
export async function updateCards(host, id, args) {
  const raw = Array.isArray(args?.cards) ? args.cards : []
  const cards = raw.slice(0, MAX_UPDATES)
  if (!cards.length) {
    return { text: 'cards 是空的，没有要改的卡片。', revision: '', updated: 0, skipped: 0 }
  }
  const result = await host.applyCardUpdatesToMap(id, cards)
  const changed = Array.isArray(result.updated) ? result.updated : []
  const skipped = Array.isArray(result.skipped) ? result.skipped : []
  const lines = []
  if (changed.length) {
    lines.push(`已改 ${changed.length} 张卡（revision ${result.revision}）：`)
    for (const item of changed) {
      lines.push(`- ${item.id}：${item.fields.join('、')}`)
    }
  } else {
    lines.push('没有改动生效。')
  }
  if (skipped.length) {
    lines.push('没处理：')
    for (const item of skipped) lines.push(`- ${item.id}：${item.reason}`)
  }
  if (raw.length > MAX_UPDATES) {
    lines.push(`一次最多改 ${MAX_UPDATES} 张，剩下 ${raw.length - MAX_UPDATES} 张没动——分下一批继续。`)
  }
  return {
    text: lines.join('\n'),
    revision: String(result.revision || ''),
    updated: changed.length,
    skipped: skipped.length,
  }
}

/* ------------------------------------------------------------ 主体 */

/**
 * @param host 由 index.js 注入的存储能力：
 *   ctx()            取宿主 Context（HOST_CTX 在 apply 之后才有）
 *   mapDir(id)       该图数据目录
 *   readDoc(id)      读导图
 *   applyPlanToMap(id, plan) 在串行锁内把 plan 落盘，返回 { revision, cards, edges, ids }
 *   applyCardUpdatesToMap(id, updates) 按 id 改已有卡，返回 { revision, updated, skipped }
 *   listMaterials(id)
 *   readMaterial(id, material) → 材料正文
 */
export function createSessionAgents(host) {
  const states = new Map() // mapId -> { handle, sessionId, turns, effort }
  const chains = new Map() // mapId -> Promise（同一张图的建会话/提问串行）

  function serial(id, fn) {
    const prev = chains.get(id) || Promise.resolve()
    const next = prev.then(fn, fn)
    chains.set(id, next.then(() => {}, () => {}))
    return next
  }

  function service(name) {
    const ctx = host.ctx()
    if (!ctx) return null
    try {
      return ctx.get(name) || null
    } catch {
      return null
    }
  }

  /**
   * 这一轮用什么模型 / 想多深。
   * 每张图的选择在 `mindmap/model.json`（host.modelChoice）；没有就退回宿主默认模型 +
   * 这张图旧绑定里的 effort（早期 agent.json 只有一个 effort 字段，别丢）。
   */
  async function modelOptions(id, state) {
    let choice = null
    try {
      choice = await host.modelChoice?.(id)
    } catch {
      choice = null
    }
    const fallback = service('agentDefaultModel')?.currentSelection?.() || {}
    const out = {
      provider: (choice && choice.provider) || fallback.provider,
      model: (choice && choice.model) || fallback.model,
    }
    const effort = (choice && choice.effort) || state?.effort
    if (effort) out.reasoningEffort = effort
    return out
  }

  /**
   * 让「这张图选的模型」对真会话的请求生效。
   *
   * 0.3+ 有公开的 `agent.model.select()`（只改这条 Agent，不碰宿主全局默认），
   * 真正的切换走 `applyModelToAgent()`；这里只留两个只读/兜底的 waterfall：
   *   · 拼提示词时把 provider/model 写进 variables（让提示词里看到的路由和请求一致）；
   *   · 请求时覆盖路由与推理档 —— **仅 0.2.x**。0.3 的 `agent/request` 会对改过
   *     provider/model 的返回值判成冲突直接抛错，所以那一支在 0.3 上只放行不改。
   * 0.2.x 没有 `agent.model`：`sessionController.selectModel` 会顺手把**宿主全局默认**
   * 也改成它（那是主对话的默认模型，不能被导图带着走），所以老宿主照宿主自己
   * installModelSelection 的写法，用请求覆盖把选择压上去。
   * 两个都 `prepend: true`：waterfall 里注册在前的那层最后收尾，这样即使宿主自己先装了
   * 会话级选择钩子（比如用户在 DSH 主界面给这条会话点过模型），**导图的选择仍然最后生效**。
   * 老宿主没有这些事件时 on 会抛 / 不触发；包在 try 里，失败就只靠建会话时的 agentOptions。
   */
  function installSelection(agentCtx, state) {
    const selection = state.selection || (state.selection = { current: undefined, assembled: undefined })
    if (!agentCtx || typeof agentCtx.on !== 'function') return false
    try {
      agentCtx.on('system-prompt/assemble', async (_assembly, _context, next) => {
        const selected = selection.current
        const assembled = await next()
        selection.assembled = selected
        if (!selected) return assembled
        return {
          ...assembled,
          variables: { ...(assembled.variables || {}), provider: selected.provider, model: selected.model },
        }
      }, { prepend: true })
      agentCtx.on('agent/request', async (_payload, next) => {
        const resolved = await next()
        const selected = selection.assembled
        if (!selected) return resolved
        // 0.3 起 Agent 上有 model.select()：选择已经钉在 agent.model 上，这一支再改
        // provider/model 会被宿主判成冲突而抛错，所以只放行、不改。
        const model = state.handle?.agent?.model
        if (model && typeof model.select === 'function') return resolved
        const { reasoningEffort: _inherited, ...rest } = resolved
        return {
          ...rest,
          provider: selected.provider,
          model: selected.model,
          ...(selected.reasoningEffort === undefined ? {} : { reasoningEffort: selected.reasoningEffort }),
        }
      }, { prepend: true })
      return true
    } catch (error) {
      host.log?.('安装模型选择失败: ' + String(error?.message || error))
      return false
    }
  }

  /**
   * 记下这一轮该用的路由：更新内存里的选择（下一次请求立刻生效），
   * 同时往会话里补一条 `model/selection`（DSH 自己的模型选择器也用这个事件，durable、可显示）。
   * 签名没变就不重复写；`session.append` 不可用也不影响请求覆盖。
   */
  function commitSelection(state, selection) {
    const signature = [selection.provider || '', selection.model || '', selection.reasoningEffort || ''].join('|')
    if (state.selected === signature) return
    state.selected = signature
    state.selection = state.selection || { current: undefined, assembled: undefined }
    state.selection.current = { ...selection }
    // 0.3+：先落到 agent.model 上（它自己会写 model/selection，去重），别再补一条
    if (applyModelToAgent(state, selection)) return
    try {
      state.handle?.agent?.session?.append?.('model/selection', { ...selection })
    } catch {
      /* 记不进历史也不影响请求覆盖 */
    }
  }

  /**
   * 把选择落到这条 Agent 上，按宿主能力分两条路：
   *
   *   0.3+  `agent.model.select()`（0.3 才有的 AgentModel，0.2.1 的 Agent 上没有 `model` 字段）
   *         —— 记进会话，并在下一次 step 准备之前生效。**0.3 必须走这条**：
   *         0.3 的 `agent/request` 会把「改过 provider/model」的返回值判成冲突直接抛错
   *         （`… use agent.model.select() before step preparation`），所以不能再靠覆盖请求。
   *   0.2.x 返回 false，调用方照旧补 `model/selection` + 用 `agent/request` 覆盖。
   *
   * @returns 是否已经用 `select()` 落好
   */
  function applyModelToAgent(state, selection) {
    const model = state.handle?.agent?.model
    if (!model || typeof model.select !== 'function') return false
    if (!selection?.provider || !selection?.model) return false
    try {
      model.select({
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
      })
      return true
    } catch (error) {
      host.log?.('写模型选择失败: ' + String(error?.message || error))
      return false
    }
  }

  async function bindingFile(id) {
    return join(host.mapDir(id), 'mindmap', BINDING)
  }

  async function readBinding(id) {
    try {
      return JSON.parse(await readFile(await bindingFile(id), 'utf8'))
    } catch {
      return null
    }
  }

  async function writeBinding(id, data) {
    const file = await bindingFile(id)
    await mkdir(join(host.mapDir(id), 'mindmap'), { recursive: true })
    const tmp = file + '.tmp'
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
    await renameFile(tmp, file)
  }

  /**
   * 补写绑定里的几个字段（批量生成那边用它记「这张图是谁、最近生成过」）。
   *
   * 为什么要有它：`mindmap/agent.json` 以前被两处各写各的——会话这边写 sessionId / turns，
   * 批量生成那边把整份覆盖成 `{name, workspace, updatedAt}`，一生成就把会话绑定抹了。
   * 现在这个文件只由本模块读写（读 → 合并 → 原子写），别处一律走这个口子。
   */
  async function patchBinding(id, patch) {
    const current = (await readBinding(id)) || {}
    const next = { ...current, ...(patch || {}) }
    await writeBinding(id, next)
    return next
  }

  async function renameFile(from, to) {
    const { rename } = await import('node:fs/promises')
    await rename(from, to)
  }

  /** 失败留痕：面板与 /agent/session 都能读到，下次不用靠猜。 */
  async function noteError(id, error) {
    const message = String(error?.message || error).slice(0, 500)
    host.log?.(`[map ${id}] ${message}`)
    try {
      const binding = (await readBinding(id)) || {}
      await writeBinding(id, { ...binding, lastError: message, lastErrorAt: new Date().toISOString() })
    } catch {
      /* 留痕失败不影响主流程 */
    }
    return message
  }

  /**
   * 整个插件只有一个工作区：`data/mindmap/`，名字固定「思维导图」。
   * 每张导图的会话都挂在这里（左侧列表就是「思维导图」下的一串 Agent），
   * 会话标题 = 导图名，所以列表里能分清谁是谁。
   */
  async function ensureWorkspace() {
    const registry = service('workspaceRegistry')
    if (!registry || typeof registry.create !== 'function') return null
    const dir = host.workspaceDir()
    await mkdir(dir, { recursive: true })
    let workspace = null
    try {
      workspace = (await registry.resolveByPath?.(dir)) || null
    } catch {
      workspace = null
    }
    if (!workspace) workspace = await registry.create(dir, WORKSPACE_TITLE)
    return workspace
  }

  async function attachWorkspace(id, sessionId) {
    const workspace = await ensureWorkspace()
    if (!workspace) return ''
    const registry = service('workspaceRegistry')
    // 删图时我们把会话归档了；重新挂回来就说明它又该出现了
    try {
      await registry?.unarchiveSession?.(sessionId)
    } catch {
      /* 没归档过就会抛，忽略 */
    }
    await workspace.attachSession(sessionId)
    return workspace.id || ''
  }

  /** 归档一条会话（从左侧列表隐藏，历史还在）。删图时用。 */
  async function archiveSession(sessionId) {
    try {
      await service('workspaceRegistry')?.archiveSession?.(sessionId, { stopActivity: true })
      return true
    } catch (error) {
      host.log?.(`归档会话 ${sessionId} 失败：` + String(error?.message || error))
      return false
    }
  }

  async function syncTitle(id, handle = states.get(id)?.handle) {
    let title = ''
    try {
      const doc = await host.readDoc(id)
      title = String(doc.title || '未命名导图')
    } catch {
      return
    }
    const titles = service('sessionTitle')
    if (titles && typeof titles.rename === 'function' && handle?.agent?.session) {
      try {
        titles.rename(handle.agent.session, title)
      } catch {
        /* 标题同步失败不影响对话 */
      }
    }
  }

  /* ---------------------------------------------------------- 工具 */

  function readTool(id, state) {
    return {
      name: 'mindmap_read',
      description:
        '读取当前导图。不给 cardId 时返回卡片清单（id | 级别 | 首行）：默认前 120 张，' +
        '图大就用 offset 翻页、用 query 按关键词找卡（新建卡之前先 query 一下，免得重复造卡）；' +
        '给了 cardId 返回那张卡的全文、标签、图解、用户收进卡片的讲解，以及它的父卡/子卡与相关连线。' +
        '一张画布上可能有好几棵互不相干的导图树，清单与搜索默认只给当前这棵。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          cardId: { type: 'string', description: '要看全文的卡片 id，省略则看清单 / 搜索' },
          query: { type: 'string', description: '按关键词找卡（匹配正文），返回命中的卡 id 与首行；给了它就忽略 offset' },
          offset: { type: 'integer', description: '清单从第几张开始，默认 0' },
          limit: { type: 'integer', description: '这一页列出多少张，默认 120、最多 200' },
          scope: {
            type: 'string',
            enum: ['tree', 'all'],
            description: 'tree（默认）= 只看当前选中卡片所在的那棵导图树；all = 整张画布（用户明确要看全图时）',
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { text: { type: 'string' } },
          required: ['text'],
        },
        render: (_args, value) => [{ type: 'text', text: String(value.text || '') }],
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const doc = await host.readDoc(id)
        const materials = await host.listMaterials(id)
        const cardId = String(args?.cardId || '').trim()
        const query = String(args?.query || '').trim()
        // 一张画布可能有好几棵互不相干的导图树：清单与搜索默认只看用户正看着的那张卡所在的
        // 那一棵（跨树支线连着的单张卡仍会带过来），别的树要看就显式传 scope:"all"。
        // 范围每次按最新文档重算：这一轮刚加进来的卡也得在清单里。
        const scope = state?.scopeFocus?.length ? treeScope(doc, state.scopeFocus) : null
        const whole = !scope || String(args?.scope || '').toLowerCase() === 'all'
        if (!cardId) {
          const all = doc.cards || []
          const inside = whole ? all : all.filter((card) => scope.ids.has(card.id))
          const searched = whole ? all : all.filter((card) => scope.allIds.has(card.id))
          const heading = whole
            ? `导图「${doc.title}」，${all.length} 张卡、${(doc.edges || []).length} 条连线。`
            : `导图「${doc.title}」，本次只看用户正看着的那张卡所在的导图树：${inside.length} 张卡（整张画布 ${all.length} 张、${scope.trees.length} 棵导图树）。`
          // 按关键词找卡：图大了翻清单很费，先让模型能定位
          if (query) {
            const lower = query.toLowerCase()
            const hits = searched.filter((card) => String(card.text || '').toLowerCase().includes(lower)).slice(0, 20)
            if (!hits.length) {
              return {
                text:
                  `没有哪张卡提到「${query}」。换短一点的词试试，或者用 offset 翻卡片清单。` +
                  (whole
                    ? ''
                    : `\n（这次只在选中的这棵导图树里找；整张画布还有 ${scope.otherTrees} 棵别的树，用户要全图时传 scope:"all"。）`),
              }
            }
            const lines = hits.map((card) => {
              const raw = String(card.text || '').replace(/\s+/g, ' ')
              const at = raw.toLowerCase().indexOf(lower)
              const snippet = at >= 0 ? raw.slice(Math.max(0, at - 24), at + query.length + 24) : ''
              return `${cardLine(card)}${snippet ? '\n    命中：…' + snippet + '…' : ''}`
            })
            return {
              text: `${heading}\n提到「${query}」的卡片（${hits.length} 张，在这 ${searched.length} 张里）：\n${lines.join('\n')}`,
            }
          }
          const limit = Math.min(200, Math.max(20, Number(args?.limit) || MAX_OUTLINE))
          const offset = Math.max(0, Number(args?.offset) || 0)
          const page = inside.slice(offset, offset + limit)
          const lines = page.map(cardLine)
          const more =
            offset + page.length < inside.length
              ? `\n…… 还有 ${inside.length - offset - page.length} 张，下一批 offset=${offset + page.length}`
              : ''
          const parts = [
            heading,
            `【卡片】(id | 级别 | 首行 —— 本页 ${offset + 1}–${offset + page.length})\n${lines.join('\n')}${more}`,
          ]
          if (!whole) {
            const strays = strayBlock(doc, scope)
            if (strays) parts.push(strays)
            parts.push(otherTreesLine(scope))
          }
          parts.push('【材料】\n' + materialSummary(materials))
          return { text: parts.filter(Boolean).join('\n\n') }
        }
        const card = (doc.cards || []).find((c) => c.id === cardId)
        if (!card) return { text: `没有 id 为 ${cardId} 的卡片。先用 mindmap_read 看清单。` }
        const edges = doc.edges || []
        // 支线（branch / 老 related）不是父子关系；主干才进父卡/子卡
        const isTrunk = (e) => e.kind !== 'related' && e.kind !== 'branch'
        const parents = edges.filter((e) => isTrunk(e) && e.to === cardId).map((e) => e.from)
        const children = edges.filter((e) => isTrunk(e) && e.from === cardId).map((e) => e.to)
        const branches = edges.filter((e) => !isTrunk(e) && (e.from === cardId || e.to === cardId))
        const byId = new Map((doc.cards || []).map((c) => [c.id, c]))
        const nameOf = (cid) => {
          const hit = byId.get(cid)
          return hit ? `${cid}（${firstLine(hit)}）` : cid
        }
        // 主干往上走到根：讲一张卡常要交代「它是从哪条链推导下来的」
        const chain = []
        const seen = new Set([cardId])
        let cursor = parents[0]
        while (cursor && !seen.has(cursor) && chain.length < 4) {
          seen.add(cursor)
          chain.unshift(cursor)
          cursor = edges.find((e) => isTrunk(e) && e.to === cursor)?.from
        }
        const branchLines = branches.map((edge) => {
          const type = BRANCH_TYPES.find((item) => item.id === edge.type)
          const kind = type ? type.name : edge.kind === 'related' ? '关联' : '支线'
          const other = edge.from === cardId ? edge.to : edge.from
          const arrow = edge.from === cardId ? '→' : '←'
          return `- ${kind}${edge.label ? '（' + edge.label + '）' : ''}：${arrow} ${nameOf(other)}`
        })
        // 邻居正文：只给最近的几张，够讲「结合上下文」又不至于把整张图塞进来
        const nearIds = [...new Set([...parents, ...children, ...branches.map((e) => (e.from === cardId ? e.to : e.from))])].slice(0, 4)
        const nearBody = nearIds
          .map((cid) => {
            const hit = byId.get(cid)
            if (!hit) return ''
            const body = String(hit.text || '').replace(/^#{1,6}\s*/, '').replace(/\n+/g, ' ').trim()
            return `- ${cid}（${firstLine(hit)}）：${body.slice(0, 160)}`
          })
          .filter(Boolean)
        const text = [
          `卡片 ${card.id}（L${card.level || 0}${isFigureCard(card) ? '，图解卡' : ''}）`,
          '---',
          String(card.text || ''),
          '---',
          card.tags?.length ? `标签：${card.tags.join('、')}` : '',
          // 图的路径要说出来：模型得知道自己正在讲一张有图的卡（图本身随消息附上）
          isFigureCard(card)
            ? `图解：${card.image}${/\.svg$/i.test(String(card.image)) ? '（AI 自绘示意图）' : ''}`
            : '',
          // 用户「收进讲解」的内容是这张卡的一部分，讲的时候要接得上（默认它对；要纠正就说清哪里不对）
          card.note
            ? `讲解（用户收进来的原话，接着它讲、别重复）：\n${String(card.note).slice(0, 800)}`
            : '',
          `主干 · 父卡：${parents.length ? parents.map(nameOf).join('、') : '（无，是根卡）'}`,
          `主干 · 子卡：${children.length ? children.map(nameOf).join('、') : '（无）'}`,
          chain.length ? `主干 · 祖先链：${chain.map(nameOf).join(' → ')} → ${card.id}` : '',
          branchLines.length ? `支线（${branchLines.length} 条）：\n${branchLines.join('\n')}` : '支线：（无）',
          nearBody.length ? `相邻卡片正文（讲的时候可以结合）：\n${nearBody.join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n')
        return { text }
      },
    }
  }

  function applyTool(id, state) {
    return {
      name: 'mindmap_apply',
      description:
        '往当前导图里批量加卡片和连线。cards 是必填数组，每张卡用 key 做本批临时标识，parent 指向父卡的 key 或已有卡片 id；标题卡在 text 里用 # / ## / ### 开头。' +
        '层次按「谁解释谁」写：注、推论、例题、易错点的 parent 指向它们解释的那张卡（正文卡也能当父卡，不要全挂到章标题下）；同一层扇出超过 6 张就先挑一张领头卡。' +
        '做图解卡：figure 填 material_read 里图库的编号 [n]；只想取图里的一块就再加 figureCrop（0–1 归一化矩形）；材料里没有对口的图才用 svg 自己画。' +
        '做题解卡：材料里的例题 / 练习题做成一对——题目卡 tags:["题解"]，答案卡 tags:["题解"] 且 parent:"none"（不挂主干、只连支线），再用 edges 加 {"kind":"branch","type":"answer"} 从题目卡连到答案卡。' +
        '写入走 revision 乐观锁，冲突会自动重读重试。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', enum: ['merge', 'new'], description: 'merge=并入现有体系（默认）；new=另起一套体系' },
          attachTo: { type: 'string', description: '整批新卡挂到哪张已存在的卡下，省略则挂在当前这棵导图树的根卡下' },
          reason: { type: 'string', description: '一句话说明为什么这样组织，会显示给用户' },
          cards: {
            type: 'array',
            description: '要新增的卡片，最多 120 张（超出部分不会写入，会告诉你少了多少）',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                key: { type: 'string', description: '本批内的临时键，供 parent / edges 引用' },
                parent: {
                  type: 'string',
                  description: '父卡的 key 或已有卡片 id；写 "none" = 不挂主干（题解的答案卡就这样，只靠一条解答支线连到题目卡）',
                },
                text: {
                  type: 'string',
                  description:
                    '卡片正文；标题卡用 # / ## / ### 开头。一张卡只讲一个点：首行 ≤40 字、全文 ≤100 字，内容多了拆成子卡，不要写段落',
                },
                level: { type: 'integer', description: '0=普通卡，1..3=标题；通常由 text 里的井号推断，不必给' },
                tags: {
                  type: 'array',
                  items: { type: 'string', enum: CARD_TAGS },
                  description: '卡片标签；题解卡（例题 / 练习题）的题目卡和答案卡都打「题解」',
                },
                figure: {
                  type: 'integer',
                  description: '材料图库编号（material_read 里 [n] 的 n，1 起）。给了就做成图解卡；材料里没有对口的图才用 svg',
                },
                figureCaption: { type: 'string', description: '图解卡的图注，一句话说清这张图讲什么' },
                figureCrop: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    x: { type: 'number', description: '左边界，0–1（相对原图宽）' },
                    y: { type: 'number', description: '上边界，0–1（相对原图高）' },
                    w: { type: 'number', description: '宽度，0–1' },
                    h: { type: 'number', description: '高度，0–1' },
                  },
                  required: ['x', 'y', 'w', 'h'],
                  description:
                    '只取材料图的某一块时用：归一化矩形（0–1）。整张图就用 figure、不要给这个。区域小于 40×40 像素会被拒绝',
                },
                svg: {
                  type: 'string',
                  description:
                    '自己画的示意图：完整的 <svg viewBox="0 0 W H">…</svg> 标记，不用脚本、外链、foreignObject。只在材料里没有可用图时使用，图注里要写「AI 生成示意图」',
                },
              },
              required: ['text'],
            },
          },
          edges: {
            type: 'array',
            description: '额外的跨分支连线（树形父子关系由 parent 自动生成，不用重复写）',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                from: { type: 'string', description: '起点 key 或卡片 id' },
                to: { type: 'string', description: '终点 key 或卡片 id' },
                kind: {
                  type: 'string',
                  enum: ['tree', 'branch', 'related'],
                  description: 'branch / related = 跨分支的支线（默认）；tree = 主干（父子，一般由 parent 自动生成，不必手写）',
                },
                type: {
                  type: 'string',
                  enum: BRANCH_TYPES.map((t) => t.id),
                  description:
                    '支线种类：derive 推导 / compare 对比 / example 举例 / answer 解答（题目 → 答案，单向）/ relate 关联；kind 不是 tree 时用它',
                },
                label: { type: 'string', description: '连线上的短标签，最多 12 字' },
              },
              required: ['from', 'to'],
            },
          },
        },
        required: ['cards'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            text: { type: 'string' },
            revision: { type: 'string' },
            cards: { type: 'integer' },
            edges: { type: 'integer' },
          },
          required: ['text', 'cards', 'edges'],
        },
        render: (_args, value) => [{ type: 'text', text: String(value.text || '') }],
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const plan = {
          mode: args?.mode === 'new' ? 'new' : 'merge',
          // 画布上可能有好几棵导图树：没指定父卡就挂当前这棵的根卡，别把新卡挂到别的树下面
          attachTo: String(args?.attachTo || '').trim() || state?.scopeRoot || undefined,
          reason: args?.reason,
          cards: Array.isArray(args?.cards) ? args.cards : [],
          edges: Array.isArray(args?.edges) ? args.edges : [],
        }
        if (!plan.cards.length) return { text: '没有要加的卡片。', cards: 0, edges: 0 }
        // 图解：材料图库按固定顺序编号；自己画的图追加在末尾，编号接着往下排。
        // 材料编号必须对着 materialImages 解，不能对着（已被追加过的）images 解。
        const materialImages = ((await host.materialImages?.(id)) || []).slice()
        const images = materialImages.slice()
        const missing = []
        let cropped = 0
        const cards = []
        for (const raw of plan.cards) {
          const card = { ...raw }
          const markup = String(card.svg || '').trim()
          if (markup) {
            const saved = await host.saveGeneratedAsset(id, markup)
            images.push(saved)
            card.figure = images.length
            if (!card.figureCaption) card.figureCaption = card.text
          } else if (card.figure !== undefined && card.figure !== null) {
            const index = Number(card.figure)
            if (!Number.isFinite(index) || index < 1 || index > materialImages.length) {
              missing.push(`${card.key || card.text || '?'} 的 figure=${card.figure} 在图库里不存在（共 ${materialImages.length} 张）`)
              delete card.figure
              delete card.figureCrop
            } else if (card.figureCrop) {
              try {
                const piece = await host.cropFigure(id, materialImages[index - 1].rel, card.figureCrop)
                images.push(piece)
                card.figure = images.length
                cropped += 1
              } catch (error) {
                missing.push(`${card.key || '?'} 裁图失败（${String(error?.message || error)}），改用整张材料图`)
              }
            }
          }
          cards.push(card)
        }
        plan.cards = cards
        const applied = await host.applyPlanToMap(id, plan, { images })
        const text = [
          `已写入 ${applied.cards} 张卡、${applied.edges} 条连线（revision ${applied.revision}）。`,
          applied.reason ? `理由：${applied.reason}` : '',
          applied.ids?.length ? `新卡 id：${applied.ids.join(', ')}` : '',
          cropped ? `其中 ${cropped} 张是从材料图里裁的。` : '',
          applied.droppedCards || applied.droppedEdges
            ? `这一次给的内容超过单次上限，少写了 ${applied.droppedCards || 0} 张卡 / ${applied.droppedEdges || 0} 条连线——分批再写一次。`
            : '',
          missing.length ? `图库编号没对上（已按普通卡写入）：\n- ${missing.join('\n- ')}` : '',
        ]
          .filter(Boolean)
          .join('\n')
        return { text, revision: applied.revision, cards: applied.cards, edges: applied.edges }
      },
    }
  }

  function updateTool(id) {
    return {
      name: 'mindmap_update',
      description:
        '按 id 修改已有卡片的字段：正文 / 标签 / 级别 / 是否折叠。不新建卡片、不改结构与位置，一次最多 20 张。' +
        '只传要改的字段；改正文或级别时，正文开头的井号会自动对齐级别。' +
        '典型用途：把某张卡改写得更短、改标题级别、补或清标签。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          cards: {
            type: 'array',
            description: '要改的卡片，最多 20 张；id 先用 mindmap_read 拿',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', description: '卡片 id' },
                text: {
                  type: 'string',
                  description:
                    '新的正文（markdown-lite + $公式$）；首行井号数量就是级别。改写时顺手收短：首行 ≤40 字、全文 ≤100 字，长了拆成子卡',
                },
                level: { type: 'integer', description: '0=正文卡，1..3=标题级别（会同步正文井号）' },
                tags: { type: 'array', items: { type: 'string', enum: CARD_TAGS }, description: '标签（传空数组即清空）' },
                collapsed: { type: 'boolean', description: '是否收起这张卡的下级' },
              },
              required: ['id'],
            },
          },
        },
        required: ['cards'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            text: { type: 'string' },
            revision: { type: 'string' },
            updated: { type: 'integer' },
            skipped: { type: 'integer' },
          },
          required: ['text', 'revision', 'updated', 'skipped'],
        },
        render: (_args, value) => [{ type: 'text', text: String(value.text || '') }],
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        return updateCards(host, id, args)
      },
    }
  }

  /* ---------------------------------------------------------- 材料的三个工具 */

  /**
   * 材料不再「整份塞进上下文」，而是拆成 list / search / read 三个动作：
   *   · material_list   看有哪些材料、各自分了多少节（读之前先看目录）
   *   · material_search 按关键词在全文里找，回命中处的原文（±200 字）
   *   · material_read   按「第几节」读，超长的可以 offset 接着读
   * 材料和章节表都在磁盘上（`data/maps/<id>/materials/*.md` + `materials.json`），
   * 所以模型问什么取什么，不再受"一次请求只能带多少字"的限制。
   */
  function findMaterial(materials, needle) {
    const key = String(needle || '').trim()
    if (!key) return null
    return (
      materials.find((item) => item.id === key) ||
      materials.find((item) => String(item.name || '') === key) ||
      materials.find((item) => String(item.name || '').includes(key)) ||
      null
    )
  }

  async function sectionsOf(id, material) {
    if (Array.isArray(material?.sections) && material.sections.length) return material.sections
    // 旧材料（改造前导入的）没有章节表：现算一份
    const text = String((await host.readMaterial(id, material)) || '')
    return buildSections(text)
  }

  function materialListTool(id) {
    return {
      name: 'material_list',
      description:
        '列出这张图导入的材料：字数、页数、每份材料的章节表（章节号 + 标题 + 字数 + 页码）。' +
        '要看材料先调它，再用 material_read 按章节读，或 material_search 找关键词。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { text: { type: 'string' } },
          required: ['text'],
        },
        render: (_args, value) => [{ type: 'text', text: String(value.text || '') }],
      },
      isConcurrencySafe: () => false,
      async execute() {
        const materials = await host.listMaterials(id)
        const images = (await host.materialImages?.(id)) || []
        if (!materials.length) return { text: '这张图还没有导入材料。' }
        const lines = []
        for (const material of materials) {
          const sections = await sectionsOf(id, material)
          const bits = [
            material.kind,
            material.chars ? material.chars + ' 字' : '',
            material.pages ? material.pages + ' 页' : '',
            (material.images || []).length ? material.images.length + ' 张图' : '',
            material.truncated
              ? '已截断（只存了前 ' + material.chars + ' 字）'
              : !material.fullChars && material.chars >= 20000
                ? '旧版导入（可能只存了前 2 万字，重新导入可读全文）'
                : '',
          ].filter(Boolean)
          lines.push(`- 「${material.name}」（${bits.join(' · ')}）id=${material.id}，共 ${sections.length} 节`)
          const shown = sections.slice(0, 60)
          for (const section of shown) {
            lines.push(`    ${section.i}. ${section.title}（${section.chars} 字${section.page ? ' · 第 ' + section.page + ' 页' : ''}）`)
          }
          if (sections.length > shown.length) lines.push(`    …… 还有 ${sections.length - shown.length} 节`)
        }
        return {
          text:
            `已导入 ${materials.length} 份材料、${images.length} 张图：\n${lines.join('\n')}\n\n` +
            (images.length ? `【材料图库】（mindmap_apply 的 figure 编号就是它）\n${imageGallery(images)}\n\n` : '') +
            '读某一节：material_read { material, section }；找某个词：material_search { query }。',
        }
      },
    }
  }

  function materialSearchTool(id) {
    return {
      name: 'material_search',
      description:
        '在材料正文里搜关键词，返回命中处的原文段落（含上下文）。问细节、要引用原文时用它——比整份读省得多。' +
        '搜不到会明说，可以换个更短的关键词再试。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: '关键词或短语（2–20 字最好；整句搜不到会自动截短再试）' },
        },
        required: ['query'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { text: { type: 'string' } },
          required: ['text'],
        },
        render: (_args, value) => [{ type: 'text', text: String(value.text || '') }],
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const needle = String(args?.query || '').trim()
        if (!needle) return { text: 'query 是空的。' }
        const materials = await host.listMaterials(id)
        if (!materials.length) return { text: '这张图还没有导入材料。' }
        const items = []
        for (const material of materials) {
          const text = String((await host.readMaterial(id, material)) || '')
          if (text) items.push({ name: material.name, text })
        }
        const found = searchMaterials(items, [needle], { limit: 6, window: 400, maxChars: 4000 })
        if (!found.text) {
          return { text: `在 ${items.length} 份材料里没有搜到「${needle}」。换个更短的关键词，或先用 material_list 看章节名。` }
        }
        return { text: `搜到 ${found.hits} 处（原文摘录，引用以它为准）：\n${found.text}` }
      },
    }
  }

  function materialReadTool(id) {
    return {
      name: 'material_read',
      description:
        '按「第几节」读材料正文（节号来自 material_list）。一次最多 8000 字，没读完会给下一段的 offset。' +
        '不给 section 时按 offset/size 读任意片段。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          material: { type: 'string', description: '材料名或材料 id' },
          section: { type: 'integer', description: '第几节（material_list 里的编号），省略则按 offset 读' },
          offset: { type: 'integer', description: '从第几个字开始（给了 section 就是这一节内部的偏移），默认 0' },
          size: { type: 'integer', description: '读多少字，默认 6000、最大 8000' },
        },
        required: ['material'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { text: { type: 'string' } },
          required: ['text'],
        },
        render: (_args, value) => [{ type: 'text', text: String(value.text || '') }],
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const materials = await host.listMaterials(id)
        const material = findMaterial(materials, args?.material)
        if (!material) return { text: `没有找到材料「${String(args?.material || '')}」。现有：${materialSummary(materials)}` }
        const text = String((await host.readMaterial(id, material)) || '')
        if (!text) return { text: `「${material.name}」没有可读正文（可能是图片或扫描件）。` }
        const sections = await sectionsOf(id, material)
        const size = Math.min(8000, Math.max(500, Number(args?.size) || 6000))
        const wanted = Number(args?.section)
        const section = Number.isFinite(wanted) && wanted > 0 ? sections.find((item) => item.i === wanted) : null
        if (Number.isFinite(wanted) && wanted > 0 && !section) {
          return { text: `没有第 ${wanted} 节。这份材料共 ${sections.length} 节，用 material_list 看目录。` }
        }
        const base = section ? section.from : 0
        const limitEnd = section ? section.to : text.length
        const rel = Math.max(0, Number(args?.offset) || 0)
        const from = Math.min(limitEnd, base + rel)
        const to = Math.min(limitEnd, from + size)
        const body = text.slice(from, to)
        if (!body.trim()) return { text: '这一段是空的（已经读到末尾了）。' }
        const total = limitEnd - base
        const head = section
          ? `材料「${material.name}」· 第 ${section.i} 节「${section.title}」（第 ${from - base + 1}–${to - base} 字 / 共 ${total} 字）`
          : `材料「${material.name}」（第 ${from + 1}–${to} 字 / 共 ${text.length} 字）`
        const more =
          to < limitEnd
            ? `\n\n（还没完，接着读：material_read { material: "${material.name}", ${section ? 'section: ' + section.i + ', ' : ''}offset: ${to - base} }）`
            : ''
        return { text: `${head}\n---\n${body}${more}` }
      },
    }
  }

  function installScope(agentCtx, id, state, agent) {
    // 模型选择：装在这条 Agent 自己的 scope 上（宿主的 setup 第二个参数就是 agent）
    state.selectionHooked = installSelection((agent && agent.ctx) || agentCtx, state)
    // 工具挂到「这一条 Agent」上。0.2.x 走 tools.register；0.3.x 的注册表还没适配，
    // 这里拿到的是「装上了几个」，没装全就记一条日志——不能像旧写法那样静默跳过
    // （静默跳过的后果是 AI 一个工具都没有，界面上却一切正常）。见 dsh/tools.js。
    const report = installAgentTools(agentCtx, [
      readTool(id, state),
      applyTool(id, state),
      updateTool(id),
      materialListTool(id),
      materialSearchTool(id),
      materialReadTool(id),
    ])
    if (report.installed < report.total) host.log?.('专属工具没挂全 — ' + describeReport(report))

    const prompt = serviceOf(agentCtx, 'systemPrompt')
    if (prompt?.section) {
      try {
        // 放在 persona 之后、所有工具说明之前：身份最容易被记住的位置
        prompt.section({ name: 'mindmap-agent', order: 10, text: SYSTEM_PROMPT })
      } catch (error) {
        host.log?.('注册提示词失败: ' + String(error?.message || error))
      }
    }
  }

  /* ---------------------------------------------------------- 建会话 */

  /**
   * 恢复会话。热重载后旧实例的写句柄可能还没释放，宿主会报
   * "already owned by an active write handle"——这不是致命错误，
   * 退避重试几次；实在不行就借用在跑的那条会话（保留同一段历史）。
   */
  async function resumeOrBorrow(agents, sessionId, agentOptions, setup) {
    let lastError = null
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const handle = await agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
        return { handle, borrowed: false }
      } catch (error) {
        lastError = error
        const message = String(error?.message || error)
        if (!/already owned|active write handle/i.test(message)) break
        const running = agents.get?.(sessionId)
        if (running) return { handle: { agent: running, borrowed: true }, borrowed: true }
        await sleep(120 * (attempt + 1))
      }
    }
    // 重试用尽：如果宿主里确实活着一条，就直接借，历史不丢
    const running = agents.get?.(sessionId)
    if (running) return { handle: { agent: running, borrowed: true }, borrowed: true }
    throw lastError || new Error('恢复会话失败')
  }

  async function ensure(id) {
    const liveState = states.get(id)
    if (liveState?.handle) return liveState
    const agents = service('agents')
    if (!agents || typeof agents.create !== 'function') throw new Error('宿主没有 agents 服务，无法建真会话')

    // 会话的 cwd 就是这个插件唯一的工作区目录；图身份靠工具闭包与提示词携带
    const cwd = host.workspaceDir()
    await mkdir(cwd, { recursive: true })
    await mkdir(join(host.mapDir(id), 'mindmap'), { recursive: true })
    const binding = (await readBinding(id)) || {}
    const state = {
      handle: null,
      sessionId: '',
      turns: Number(binding.turns) || 0,
      effort: binding.effort || 'off',
      // 当前选择：建会话前就填好，setup 里的请求覆盖会读它
      selection: { current: undefined, assembled: undefined },
      // 这条会话里已经发过图的路径：同一张图不重复发（历史里已经有一份，再发只是白花 token）
      figuresSent: new Set(),
    }
    const agentOptions = await modelOptions(id, state)
    // agent.json 里的 effort 跟着实际选择走：万一 model.json 被删，下一次还能沿用同一档
    if (agentOptions.reasoningEffort) state.effort = agentOptions.reasoningEffort
    if (agentOptions.provider && agentOptions.model) {
      state.selection.current = {
        provider: agentOptions.provider,
        model: agentOptions.model,
        ...(agentOptions.reasoningEffort ? { reasoningEffort: agentOptions.reasoningEffort } : {}),
      }
    }
    const setup = (agentCtx, agent) => installScope(agentCtx, id, state, agent)

    if (binding.sessionId) {
      try {
        const resumed = await resumeOrBorrow(agents, binding.sessionId, agentOptions, setup)
        state.handle = resumed.handle
        state.borrowed = resumed.borrowed
        state.sessionId = binding.sessionId
      } catch (error) {
        state.handle = null
        await noteError(id, new Error(`会话 ${binding.sessionId} 恢复失败：` + String(error?.message || error)))
      }
    }

    if (!state.handle && binding.sessionId) {
      // 旧会话恢复了不了：留个底，挂工作区时把它归档，列表里不出现孤儿
      await archiveSession(binding.sessionId)
    }

    if (!state.handle) {
      state.sessionId = 'session-' + randomUUID()
      try {
        state.handle = await agents.create({
          sessionId: state.sessionId,
          agentOptions,
          meta: { cwd },
          setup,
        })
      } catch (error) {
        // 建会话失败是最值得留痕的一条：带上 cwd 和模型，方便直接定位
        const detail =
          '建会话失败：' +
          String(error?.message || error) +
          `（cwd=${cwd}，模型=${agentOptions.provider}/${agentOptions.model}）`
        await noteError(id, new Error(detail))
        throw new Error(detail)
      }
      await writeBinding(id, {
        sessionId: state.sessionId,
        createdAt: new Date().toISOString(),
        turns: 0,
        effort: state.effort,
      })
      state.turns = 0
    }

    // 借来的活体（resume 撞上写句柄被占）不会走 setup，这里补装一次请求覆盖
    if (!state.selectionHooked && state.handle?.agent) {
      state.selectionHooked = installSelection(state.handle.agent.ctx, state)
    }
    // 把这张图现在的选择记成这条会话的「下一轮」：新建 / 恢复 / 借用都适用；签名没变不重复写
    if (state.selection.current) commitSelection(state, state.selection.current)

    states.set(id, state)
    await syncTitle(id, state.handle)
    try {
      state.workspaceId = await attachWorkspace(id, state.sessionId)
    } catch (error) {
      // 挂不进工作区不该让对话失败，只留痕
      await noteError(id, new Error('挂工作区失败：' + String(error?.message || error)))
    }
    return state
  }

  /* ---------------------------------------------------------- 提问 */

  function collect(session, from) {
    let text = ''
    let tools = 0
    let reason
    const end = session.seq
    for (let seq = from; seq < end; seq++) {
      let event
      try {
        event = session.eventAt(seq)
      } catch {
        continue
      }
      if (!event) continue
      if (event.type === 'assistant/message') {
        const joined = (event.data?.message?.content || [])
          .filter((block) => block?.type === 'text')
          .map((block) => block.text)
          .join('')
        if (joined.trim()) text = joined
      } else if (event.type === 'tool/call') {
        tools += 1
      } else if (event.type === 'turn/end') {
        reason = event.data?.reason
      }
    }
    return { text, tools, reason }
  }

  /** 这一轮的模型用量（一步一次 assistant/message，各带 usage）。 */
  function collectUsage(session, from) {
    const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }
    const end = session.seq
    for (let seq = from; seq < end; seq++) {
      let event
      try {
        event = session.eventAt(seq)
      } catch {
        continue
      }
      const usage = event && event.type === 'assistant/message' ? event.data?.usage : null
      if (!usage) continue
      total.inputTokens += Number(usage.inputTokens) || 0
      total.outputTokens += Number(usage.outputTokens) || 0
      total.cacheReadTokens += Number(usage.cacheReadTokens) || 0
    }
    return total
  }

  /**
   * 首轮把材料图附给模型看（最多 4 张）。
   * 不看图就没法判断「哪张图讲的是这一节」——只给文件名等于让模型猜。
   * 附件走宿主 attachments.saveImage，与 P2 管线同一个口子。
   */
  async function materialImageBlocks(id, limit = 4) {
    const attachments = service('attachments')
    if (!attachments?.saveImage) return { blocks: [], numbers: [] }
    const all = (await host.materialImages?.(id)) || []
    const blocks = []
    const numbers = []
    for (let index = 0; index < all.length && blocks.length < limit; index++) {
      const img = all[index]
      const viewable = /^image\/(png|jpeg|webp|gif)$/i.test(String(img.mime || '')) || /\.(png|jpe?g|webp|gif)$/i.test(String(img.rel || ''))
      if (!viewable) continue
      try {
        const bytes = await readFile(join(host.mapDir(id), img.rel))
        const saved = await attachments.saveImage({
          data: bytes,
          mediaType: img.mime || 'image/png',
          name: String(img.rel || '').split('/').pop() || 'material.png',
        })
        blocks.push({ type: 'image', attachment: saved })
        numbers.push(index + 1)
      } catch {
        /* 单张失败就少一张，不影响这轮对话 */
      }
    }
    return { blocks, numbers }
  }

  /**
   * 把卡片自己带的图附给模型（图解卡的图、正文里内嵌的图）。
   *
   * AI 自绘的是 SVG，模型看不了——但客户端会把每张自绘图栅格成 PNG **同名**存在旁边
   * （gen-x.svg → gen-x.png，见 /asset/derived）。这里优先用那张 PNG，
   * 于是「自绘图」不用客户端每轮再传一份，重启、换窗口都一样能取到。
   */
  async function cardImageBlocks(id, rels, limit = 2) {
    const attachments = service('attachments')
    if (!attachments?.saveImage) return { blocks: [], names: [], sources: [] }
    const blocks = []
    const names = []
    const sources = []
    const seen = new Set()
    for (const rel of Array.isArray(rels) ? rels : []) {
      if (blocks.length >= limit) break
      const path = String(rel || '').trim()
      if (!path) continue
      // SVG：找旁边的同名 PNG（还没栅格化过就只有 SVG，这时只能跳过）
      const raster = /\.svg$/i.test(path) ? path.replace(/\.svg$/i, '.png') : path
      // 按「真正要发的那张」去重：同一张图可能既以 svg 被列进来、又以 png 传进来
      if (seen.has(raster)) continue
      seen.add(raster)
      const ext = (/\.([a-z0-9]+)$/i.exec(raster) || [])[1] || ''
      const media = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[ext.toLowerCase()]
      if (!media) continue
      if (raster !== path && !existsSync(join(host.mapDir(id), raster))) continue
      try {
        const bytes = await readFile(join(host.mapDir(id), raster))
        const saved = await attachments.saveImage({ data: bytes, mediaType: media, name: raster.split('/').pop() || 'figure.png' })
        blocks.push({ type: 'image', attachment: saved })
        names.push(raster)
        sources.push(path)
      } catch {
        /* 单张失败就少一张，不影响这轮对话 */
      }
    }
    return { blocks, names, sources }
  }

  async function ask(id, text, options = {}) {
    return serial(id, async () => {
      const state = await ensure(id)
      const agent = state.handle.agent
      const session = agent.session
      const doc = await host.readDoc(id)
      const materials = await host.listMaterials(id)
      const from = session.seq
      const first = state.turns === 0
      // 面板带上来的「当前选中」：每轮都发，用户中途换选中就不用再说一遍
      const focusIds = (Array.isArray(options?.focusIds) ? options.focusIds : [])
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .slice(0, 3)
      const focus = focusLine(doc, focusIds)
      // 解释 / 学习这类「就是这张卡」的请求不带【你正看着】，但仍要按这张卡收窄
      const scopeIds = (Array.isArray(options?.scopeIds) ? options.scopeIds : [])
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .slice(0, 3)
      // 一张画布可能有好几棵互不相干的导图树：只把选中卡所在的那一棵给模型，
      // 别的树（以及跨树支线上那一头的单张卡）按 tree.js 的规则收窄。
      const scope = treeScope(doc, [...focusIds, ...scopeIds])
      const scopeKey = scope ? scope.roots.join(',') : ''
      const switched = Boolean(scope) && scopeKey !== String(state.scopeKey || '')
      // 两个工具按 scopeFocus / scopeRoot 判断「当前这一棵」：范围本身每次按最新文档重算
      state.scopeFocus = [...focusIds, ...scopeIds]
      state.scopeKey = scopeKey
      state.scopeRoot = scope?.rootId || ''
      const focusImages = focusIds.flatMap((cardId) => cardImageRels((doc.cards || []).find((card) => card.id === cardId)))
      const asked = Array.isArray(options?.images) ? options.images.map(String) : []

      // 每次提问都带上掌握情况：AI 才知道这张图学到哪了
      const cards = doc.cards || []
      const edges = doc.edges || []
      const context = (
        first
          ? [
              `导图「${doc.title}」，当前 ${cards.length} 张卡、${edges.length} 条连线。` +
                (scope ? ` 画布上有 ${scope.trees.length} 棵互不相干的导图树，本次只给用户正看着的那张卡所在的那一棵（${scope.ids.size} 张卡）。` : ''),
              '',
              '【现有卡片】(id | 级别 | 首行)',
              outlineText(doc, MAX_OUTLINE, scope),
              '',
              '【已导入材料】',
              materialSummary(materials),
            ].join('\n')
          : switched
            ? [
                '（用户换到了另一棵导图树：这是它现在的卡片，之前那棵可以忘掉。）',
                '',
                '【这棵树的卡片】(id | 级别 | 首行)',
                outlineText(doc, MAX_OUTLINE, scope),
              ].join('\n')
            : `（这是一次追问。当前导图 ${cards.length} 张卡；需要细节就 mindmap_read。）`
      ) + '\n\n【学习状态】' + masteryLine(doc, scope) + (focus ? '\n\n' + focus : '')

      // 首轮把材料图库的图也附上：能看图才谈得上「优先用材料里的图」
      const attached = first ? await materialImageBlocks(id).catch(() => ({ blocks: [], numbers: [] })) : { blocks: [], numbers: [] }
      // 卡片自己的图（图解卡 / 正文里内嵌的图）按需附：解释一张图解卡不给图，等于让它猜。
      // 但同一张图只发一次——它已经在会话历史里了，每轮重复发图只是白花 token。
      const pendingFigures = [...asked, ...focusImages].filter((rel) => !state.figuresSent?.has(rel))
      const figures = await cardImageBlocks(id, pendingFigures).catch(() => ({ blocks: [], names: [] }))
      if (figures.names.length) {
        // 既记「真正发出去的 png」，也记「来源的 svg」——不然下一轮拿 svg 再查一次又会重发一张
        for (const name of figures.names || []) state.figuresSent?.add(name)
        for (const src of figures.sources || []) state.figuresSent?.add(src)
      }
      const blocks = [...attached.blocks, ...figures.blocks]
      const head =
        context +
        (attached.blocks.length
          ? `\n\n【材料图】随消息附上 ${attached.blocks.length} 张材料图，对应图库编号 ${attached.numbers.map((n) => '[' + n + ']').join(' ')}。`
          : '') +
        (figures.blocks.length
          ? `\n\n【卡片图】随消息附上 ${figures.blocks.length} 张卡片自己的图（${figures.names.join('、')}）：先看清图上画的是什么，再讲它。`
          : '') +
        // 宿主已经在材料里搜过一轮：命中就给原文，没命中也会明说，别让模型对着"没读过"的材料讲
        (options?.materialHits ? '\n\n' + String(options.materialHits) : '') +
        '\n\n【用户】' +
        String(text || '')
      const content = [{ type: 'text', text: head }, ...blocks]
      const makeMessage = (parts) =>
        freezeMessage({
          id: randomUUID(),
          role: 'user',
          content: parts,
          source: { kind: 'user' },
        })
      const message = makeMessage(content)

      let failure = null
      let stopped = false
      const disposeError = listenErrors(agent, (error) => {
        failure = error
      })
      // 这一轮从哪条事件开始、什么时候起的、用户有没有按「停止」：/agent/progress 读它
      state.turn = { from, startedAt: Date.now(), stopped: false }
      try {
        try {
          agent.followup(message)
        } catch (error) {
          // 带图的 message 被拒（宿主不认识 image block）就退回纯文本，别让整轮对话挂掉
          if (content.length > 1) agent.followup(makeMessage([{ type: 'text', text: head }]))
          else throw error
        }
        await Promise.race([
          agent.whenIdle(),
          sleep(ASK_TIMEOUT).then(() => {
            throw new Error(`Agent 超过 ${Math.round(ASK_TIMEOUT / 1000)} 秒没有结束`)
          }),
        ])
      } catch (error) {
        // 超时 / 半路出错：把这一轮真的停掉，别让它在后台继续烧 token、堵住下一轮
        // （cancel 是 2026-12-13 从宿主 Agent 接口里核对的：cancel(cause, options?)）
        try {
          agent.cancel({ kind: 'user' })
        } catch {
          /* 老宿主没有 cancel：退回到「只是不再等它」 */
        }
        throw error
      } finally {
        disposeError?.()
        stopped = Boolean(state.turn?.stopped)
        state.turn = null
      }

      try {
        await service('sessions')?.flush?.(session)
      } catch {
        /* 持久化由会话后端负责，flush 失败不影响这次回答 */
      }

      const outcome = collect(session, from)
      // 记一笔用量（顶栏那个 token 标签就是它）：拿不到 usage 的老宿主会直接跳过
      addUsage(host.mapDir(id), collectUsage(session, from)).catch(() => {
        /* 记账失败不影响这次回答 */
      })
      // 用户自己按了「停止」就不算失败：把已经写出来的部分照常交回去
      if (!outcome.text.trim() && !stopped && outcome.reason?.kind === 'error') {
        const detail = outcome.reason?.error?.message || outcome.reason?.error?.code || '模型请求失败'
        throw new Error(await noteError(id, new Error(detail)))
      }
      if (!outcome.text.trim() && !stopped && failure) {
        throw new Error(await noteError(id, new Error(String(failure?.message || failure))))
      }

      state.turns += 1
      const previous = (await readBinding(id)) || {}
      writeBinding(id, {
        sessionId: state.sessionId,
        createdAt: previous.createdAt || new Date().toISOString(),
        turns: state.turns,
        effort: state.effort,
        workspaceId: state.workspaceId || previous.workspaceId || '',
        lastOkAt: new Date().toISOString(),
      }).catch(() => {})

      return {
        text: outcome.text,
        tools: outcome.tools,
        turns: state.turns,
        sessionId: state.sessionId,
        stopped,
      }
    })
  }

  function listenErrors(agent, onError) {
    const ctx = host.ctx()
    if (!ctx || typeof ctx.on !== 'function') return null
    try {
      return ctx.on('agent/error', (payload) => {
        if (payload?.agent === agent) onError(payload.error)
      })
    } catch {
      return null
    }
  }

  /* ---------------------------------------------------------- 进度与停止 */

  /**
   * 这一轮现在的进展（面板每 ~700ms 问一次）。
   * 只读事件、不改状态；没在跑就返回 running:false。
   */
  function progress(id) {
    const state = states.get(id)
    const turn = state?.turn
    const agent = state?.handle?.agent
    if (!turn || !agent) return { running: false }
    let snap = { phase: 'thinking', action: '', tools: 0, text: '', ended: false }
    try {
      snap = turnSnapshot(agent.session, turn.from)
    } catch {
      /* 会话刚好在换页/落盘：当没进展，下次再问 */
    }
    if (snap.ended || turn.stopped) return { running: false, stopped: Boolean(turn.stopped) }
    const label =
      snap.phase === 'tool'
        ? `正在${snap.action}…`
        : snap.phase === 'writing'
          ? '正在写…'
          : snap.phase === 'replying'
            ? '正在整理回答…'
            : '正在想…'
    return {
      running: true,
      stopped: false,
      elapsedMs: Math.max(0, Date.now() - turn.startedAt),
      phase: snap.phase,
      label,
      tools: snap.tools,
      // 只给最后一小段：让用户知道它刚才说了什么，但不在进度条里播全文
      text: snap.text.slice(-160),
    }
  }

  /**
   * 用户按「停止」：真的 cancel 这一轮（不是假装不看了）。
   * cancel 之后 whenIdle() 会回来，ask() 把已经写进图里的部分照常返回，面板标「已停止」。
   */
  function stop(id) {
    const state = states.get(id)
    const agent = state?.handle?.agent
    if (!agent || !state?.turn) return { ok: true, stopped: false, reason: '这一轮已经结束了' }
    state.turn.stopped = true
    try {
      agent.cancel({ kind: 'user' })
    } catch (error) {
      state.turn.stopped = false
      return { ok: false, stopped: false, reason: String(error?.message || error) }
    }
    return { ok: true, stopped: true }
  }

  /* ---------------------------------------------------------- 其它 */

  function forget(id) {
    const state = states.get(id)
    if (!state) return Promise.resolve()
    states.delete(id)
    // 借来的活体不归我们管：拆了会把别人的会话一起弄断
    if (state.borrowed) return Promise.resolve()
    try {
      return Promise.resolve(state.handle?.dispose?.()).catch(() => {})
    } catch {
      return Promise.resolve()
    }
  }

  function status(id) {
    const state = states.get(id)
    return {
      live: Boolean(state?.handle),
      sessionId: state?.sessionId || '',
      turns: state?.turns || 0,
      workspaceId: state?.workspaceId || '',
    }
  }

  /** 这条会话挂到哪个工作区（没挂过返回空串）。 */
  async function workspaceOf(id) {
    const state = states.get(id)
    if (state?.workspaceId) return state.workspaceId
    const binding = (await readBinding(id)) || {}
    return String(binding.workspaceId || '')
  }

  /** 修一次历史遗留：早先建的会话没挂工作区，这里补上。 */
  async function repairWorkspace(id) {
    const binding = (await readBinding(id)) || {}
    if (!binding.sessionId) return ''
    const workspaceId = await attachWorkspace(id, binding.sessionId)
    if (workspaceId && binding.workspaceId !== workspaceId) {
      await writeBinding(id, { ...binding, workspaceId })
    }
    const state = states.get(id)
    if (state) state.workspaceId = workspaceId
    return workspaceId
  }

  /**
   * 归档当前会话、清掉绑定：**下次对话从一条新会话开始**。
   * 导图、卡片、聊天记录（chat.json）都不动——只是换一段干净的上下文。
   * 用在「这张图 AI 用量太高」的时候：新会话不用背着几十轮历史，每轮都省。
   */
  async function restart(id) {
    const binding = (await readBinding(id)) || {}
    const state = states.get(id)
    const sessionId = state?.sessionId || binding.sessionId || ''
    await forget(id)
    if (sessionId) await archiveSession(sessionId)
    const next = { ...binding, sessionId: '', turns: 0, restartedAt: new Date().toISOString() }
    delete next.lastError
    delete next.lastErrorAt
    await writeBinding(id, next)
    return { archived: sessionId }
  }

  /** 删图时收尾：停掉活体，把这条会话从列表里归档掉（历史仍留在宿主里）。 */
  async function retire(id) {
    const binding = (await readBinding(id)) || {}
    const state = states.get(id)
    const sessionId = state?.sessionId || binding.sessionId || ''
    await forget(id)
    if (sessionId) await archiveSession(sessionId)
    return sessionId
  }

  /** 把工作区里「已经没有人引用」的会话摘掉（测试数据清掉后不留幽灵条目）。 */
  async function pruneWorkspace(keepIds) {
    const workspace = await ensureWorkspace()
    if (!workspace) return 0
    const agents = service('agents')
    const keep = new Set(keepIds || [])
    let removed = 0
    for (const sid of [...(workspace.sessionIds || [])]) {
      if (keep.has(sid) || agents?.get?.(sid)) continue
      try {
        await workspace.detachSession(sid)
        removed += 1
      } catch {
        /* 摘不掉就算了 */
      }
    }
    return removed
  }

  /**
   * 用户刚在面板上换了模型 / 思考等级：活着的那条会话立刻切到「下一轮请求」。
   * 返回 false = 还没建会话、或这条 Agent 上装不了请求覆盖（下次 ensure 会按新选择建/恢复）。
   */
  function applyModel(id, choice) {
    const state = states.get(id)
    if (!state || !choice) return false
    if (!state.handle?.agent) return false
    if (!state.selectionHooked) state.selectionHooked = installSelection(state.handle.agent.ctx, state)
    const selection = { provider: choice.provider, model: choice.model }
    if (choice.effort) selection.reasoningEffort = choice.effort
    state.effort = choice.effort || ''
    commitSelection(state, selection)
    // 0.3 的切换走 agent.model.select()，与「waterfall 装没装上」无关
    const applied = typeof state.handle.agent.model?.select === 'function'
    return Boolean(state.selectionHooked) || applied
  }

  function dispose() {
    const jobs = []
    for (const id of [...states.keys()]) jobs.push(forget(id))
    return Promise.all(jobs)
  }

  return {
    ask,
    ensure,
    forget,
    retire,
    restart,
    applyModel,
    status,
    progress,
    stop,
    patchBinding,
    dispose,
    syncTitle,
    ensureWorkspace,
    pruneWorkspace,
    archiveSession,
    workspaceOf,
    repairWorkspace,
    outlineOf: (doc) => buildContext(doc),
  }
}

