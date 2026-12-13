/**
 * 每份导图自己的生成 Agent：读材料 → 出 JSON 计划 → 落成卡片与连线。
 *
 * 设计取舍：不接 DSH 的会话 Agent，而是用 ctx.llm.stream 跑一条受控管线。
 * 好处是产出结构稳定（严格 JSON）、可直接测试、不占左侧会话列表；
 * 「每图一个 Agent」体现在独立的 mindmap/ 工作区、独立的材料与运行记录。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_BRANCH_TYPE, typeById } from '../client/edges.js'
import { isShortCaption } from '../client/cardModel.js'

const MAX_TEXT = 14000
const MAX_IMAGES = 4
/** 一次写入的防呆上限：卡 120、支线 200。超出的部分会在 stats 里如实报回去（不再静默丢）。 */
const MAX_PLAN_CARDS = 120
const MAX_PLAN_EDGES = 200

/* ------------------------------------------------------------------ 提示词 */

function cardLine(card, parentId) {
  const text = String(card.text || '')
    .split('\n')[0]
    .replace(/^#{1,6}\s+/, '')
  return `- ${card.id} | 级${card.level || 0} | ${text.slice(0, 80)}${parentId ? ' | 父：' + parentId : ''}`
}

export function buildContext(doc) {
  const byId = new Map((doc.cards || []).map((c) => [c.id, c]))
  const parents = new Map()
  for (const edge of doc.edges || []) {
    // 支线（新 kind: 'branch' / 老 kind: 'related'）不是父子关系，别当成主干
    if (edge.kind === 'related' || edge.kind === 'branch') continue
    if (!parents.has(edge.to)) parents.set(edge.to, edge.from)
  }
  const roots = (doc.cards || []).filter((c) => !parents.has(c.id))
  const lines = []
  for (const card of doc.cards || []) {
    if (byId.has(card.id)) lines.push(cardLine(card, parents.get(card.id)))
  }
  return {
    text: lines.join('\n') || '（空导图）',
    rootId: roots[0]?.id || (doc.cards || [])[0]?.id || null,
    cardCount: (doc.cards || []).length,
  }
}

export function buildPrompt({ context, materials, instruction }) {
  const parts = []
  parts.push('【已有导图骨架】（id | 级别 | 首行 | 父节点）')
  parts.push(context.text)
  parts.push('')
  const materialText = materials
    .map((m) => '### 材料：' + m.name + '\n' + (m.text || '（无文字，只有图片）'))
    .join('\n\n')
  parts.push('【新材料】')
  parts.push(materialText.slice(0, MAX_TEXT))
  parts.push('')
  if (materials.some((m) => (m.images || []).length)) {
    parts.push(
      '【图解素材】材料里的图已随消息附上，按顺序编号为 1..' +
        Math.min(MAX_IMAGES, materials.flatMap((m) => m.images).length) +
        '；按图片内容挑对口的，在卡片里用 figure 引用。没把握就留 null，不要硬配。' +
        '水印、纯色块、logo、看不清内容的图一律留 null——放这种图会误导读者。',
    )
    parts.push('')
  }
  if (instruction) {
    parts.push('【用户补充要求】')
    parts.push(instruction.slice(0, 800))
    parts.push('')
  }
  parts.push(`【任务】
把材料里的知识点画进这张导图，材料怎么说就怎么建：
1. 先判断并入现有体系（mode="merge"，attachTo 给出现有卡片 id）还是另开一套体系（mode="new"）。
2. 标题照材料走：一级标题卡用材料的大节标题原文，二级用小节标题原文，术语一个都不要换。材料里没有的内容才用通用知识补，并在那张卡末尾标「（补充）」。
3. **树不等于目录**：parent 决定挂在树上哪里，跟标题级别是两回事。每张卡挂到**它解释、展开、举例的那张卡**后面（parent 写那张卡在本批的 key），不要全平铺在章节标题下。
   - 依附关系长这样：定义 A → A 的注 / 推论 / 公式变形 / 例题 / 易错点；分类卡 → 各个子类；一个方法 → 它的步骤和例题；一个结论 → 它的条件与反例。
   - 判断标准：这张卡**要先懂 X 才看得懂**，就挂在 X 后面；两张卡是平级并列（同类比较）才做兄弟。
   - 正文卡（level 0）当然可以当父卡；**level 只是显示层级，不是树深度**。
   - 同一层扇出超过 6 张，多半是漏了中间层：挑一张领头卡，把同属一个知识点的收进去再展开。
4. 卡片要短：一张卡一个点，首行 ≤40 字、全文 ≤100 字，长了拆子卡（拆出来的子卡挂在被拆的那张卡后面）。顺序：先概念，再公式/规则，再推导/过程，再例子，最后易错点。
5. tags 只能从 概念/公式/推导/例子/题解（类型，选一个）/易错（附加，可叠加）里选。
6. 材料里的**例题 / 练习题 / 习题 / 带解法的范例**一律做成一对题解卡：
   题目卡 —— tags 打「题解」，题干照材料原样（数字、条件、问法都不改），首行先写材料给的编号（例 3 / 练习 2），parent 挂在**它考的那个知识点卡**后面（不是整章标题）；
   答案卡 —— tags 也打「题解」，只写「怎么想到 → 关键那一步 → 结论」，一步一行；parent 写 "none"（只靠支线连，不挂主干），
   再用 edges 加一条 {"from":"题目卡的key","to":"答案卡的key","kind":"branch","type":"answer"}；材料没给答案才自己解，并在末尾标「（补充解答）」。
7. 概念卡尽量给 misconception：{"believed":"很多人以为…","actually":"其实…"}。
8. 只有「没有图就讲不清」的卡片才给 figure 编号（1..N），优先挑材料里对口的图；没有素材图就留 null，不要编。
9. level：0=正文卡，1/2/3=一/二/三级标题。level 只决定**显示层级**（正文卡算第 4 层，最细），不决定挂在哪；别用井号以外的方式表达层级。
10. 跨分支但有助于理解的卡片之间，用 edges 加 kind="related" 的连线，label 写关系（对比/导致/例外/前提）；要指定支线种类就写 kind="branch" + type（derive 推导 / compare 对比 / example 举例 / answer 解答 / relate 关联）。
11. 一次最多 120 张卡（多出来的不会写进图）：宁可少而准，也不要把整节拍平了凑数。
12. 只输出一个 JSON 对象，不要 markdown 代码块，不要解释。

JSON 结构（注意 k3 / k4 是挂在一张**正文卡** k2 下面的——这就是第 3 条要的形状）：
{"mode":"merge|new","attachTo":"现有卡片id或null","reason":"一句话说明为什么这样组织",
 "cards":[
   {"key":"k1","level":2,"text":"## 材料里的小节标题","tags":[],"parent":null,"figure":null,"misconception":null},
   {"key":"k2","level":0,"text":"概念 A：一句话","tags":["概念"],"parent":"k1","figure":null,"misconception":null},
   {"key":"k3","level":0,"text":"A 的注 / 推论","tags":["推导"],"parent":"k2","figure":null,"misconception":null},
   {"key":"k4","level":0,"text":"例（A）","tags":["题解"],"parent":"k2","figure":null,"misconception":null},
   {"key":"k5","level":0,"text":"答案","tags":["题解"],"parent":"none","figure":null,"misconception":null}],
 "edges":[{"from":"k4","to":"k5","kind":"branch","type":"answer"}]}

parent 用本批次卡片的 key（也可以是现有卡片 id）；只有真正的主干根节点才写 null。只有「解答」的答案卡那类卡才写 parent="none"（不挂主干、只靠支线连）。`)
  return parts.join('\n')
}

/* ------------------------------------------------------------------ 模型调用 */

export async function streamText(ctx, { provider, model, messages, maxTokens, reasoningEffort, signal }, onDelta, onThinking) {
  const llm = ctx.get('llm')
  if (!llm || typeof llm.stream !== 'function') throw new Error('宿主没有提供 llm 服务')
  let text = ''
  const seen = {}
  let finishReason = null
  let usage = null
  for await (const chunk of llm.stream({ provider, model, messages, maxTokens, reasoningEffort, signal })) {
    seen[chunk?.type] = (seen[chunk?.type] || 0) + 1
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
      if (onDelta) onDelta(chunk.text)
    } else if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') {
      if (onThinking) onThinking(chunk.text)
    } else if (chunk?.type === 'usage' && chunk.usage) {
      // 用量是逐次请求给的（TokenUsage：inputTokens / outputTokens / …），记下来给账本用
      usage = chunk.usage
    } else if (chunk?.type === 'finish') {
      finishReason = chunk.reason || null
      break
    }
  }
  return { text, seen, finishReason, usage }
}

export function parsePlan(raw) {
  let text = String(raw || '').trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fence) text = fence[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型没有返回 JSON')
  const slice = text.slice(start, end + 1)
  return JSON.parse(slice)
}

/* ------------------------------------------------------------------ 落图 */

/**
 * 估算卡片高度（只是排版用的初值）。
 * 真正的尺寸在浏览器里量，所以这里宁可估大一点——估小了会叠在一起，
 * 估大了只是留白；客户端拿到真实尺寸后还会按 settings.autoLayout 再排一次。
 */
function estimateHeight(text) {
  const len = String(text || '').length
  const lines = Math.max(1, Math.ceil(len / 24))
  return Math.max(48, lines * 24 + 34)
}

/** 正文卡是第 4 层（最细），标题卡按级别 1–3 —— 层级只由 level 决定，不再存 depth。 */

function normalizeLevel(card) {  // 显式 level 优先；没给就从正文开头的井号推断（会话 Agent 常只写「## 标题」不给 level）
  const explicit = Number(card.level)
  const leading = /^(#{1,6})\s+\S/.exec(String(card.text || '').trim())
  const inferred = Number.isFinite(explicit) ? explicit : leading ? leading[1].length : 0
  // 层级只有 1–3 级标题 + 正文：4–6 个井号并到 3 级（配色也只定义到 3 级）
  const level = Math.max(0, Math.min(3, inferred))
  let text = String(card.text || '').trim()
  if (level > 0) {
    text = '#'.repeat(level) + ' ' + text.replace(/^#{1,6}\s+/, '')
  } else {
    text = text.replace(/^#{1,6}\s+/, '')
  }
  return { ...card, level, text }
}

export function applyPlan(doc, plan, options = {}) {
  const ctxInfo = options.context || buildContext(doc)
  const selectedImages = options.images || []
  const now = Date.now()
  const attachTo = plan.mode === 'new' ? null : plan.attachTo || ctxInfo.rootId
  const target = (doc.cards || []).find((c) => c.id === attachTo) || null
  const baseX = target ? Number(target.x) + (Number(target.w) || 240) + 90 : 0
  const baseY = target ? Number(target.y) : 0

  const keyMap = new Map()
  const parentOf = new Map()
  const askedCards = Array.isArray(plan.cards) ? plan.cards.length : 0
  const askedEdges = Array.isArray(plan.edges) ? plan.edges.length : 0
  // 防呆上限（曾经是 60，材料稍长就会静默少卡；现在 120，并把超出的张数如实报回去）
  const planCards = Array.isArray(plan.cards) ? plan.cards.slice(0, MAX_PLAN_CARDS) : []
  const planEdges = Array.isArray(plan.edges) ? plan.edges.slice(0, MAX_PLAN_EDGES) : []

  // 「解答」支线：答案卡写 parent:"none"（不挂主干），只靠这条支线连到题目卡。
  // 排版时把它当成题目卡的子卡（不然会被甩到整张图下面当第二个根），但不画主干线。
  const answerSource = new Map()
  for (const edge of planEdges) {
    if (String(edge?.type || '') !== 'answer') continue
    const to = String(edge?.to || '')
    const from = String(edge?.from || '')
    if (to && from && to !== from && !answerSource.has(to)) answerSource.set(to, from)
  }

  const newCards = planCards.map((raw, index) => {
    const card = normalizeLevel(raw)
    const id = 'c' + (now + index).toString(36) + Math.random().toString(36).slice(2, 4)
    const key = String(raw.key || 'k' + index)
    const rawParent = raw.parent === undefined || raw.parent === null ? '' : String(raw.parent).trim()
    // parent:"none" = 这张卡不挂主干（题解的答案卡就是这种：只连一条解答支线）
    const free = /^(none|-)$/i.test(rawParent)
    keyMap.set(key, id)
    parentOf.set(id, free || !rawParent ? null : rawParent)
    const tags = Array.isArray(raw.tags) ? raw.tags.filter((t) => CARD_TAGS.includes(t)) : []
    const figureIndex = Number(raw.figure)
    const image = Number.isFinite(figureIndex) && figureIndex > 0 ? selectedImages[figureIndex - 1] : null
    // 有大段正文的卡片保持正文卡，图片以行内图片挂在末尾；只有短图注时才图占主位。
    // 阈值与判定都在 client/cardModel.js：显示端、这里、AI 读卡必须是同一个口径。
    const isFigure = Boolean(image) && isShortCaption(card.text)
    const text = isFigure
      ? String(raw.figureCaption || card.text || '图解')
      : image
        ? String(card.text || '') + '\n\n![](' + image.rel + ')'
        : card.text
    return {
      id,
      level: isFigure ? 0 : card.level,
      type: isFigure ? 'figure' : 'card',
      x: 0,
      y: 0,
      w: isFigure ? 320 : Math.min(420, Math.max(180, 24 + Math.min(60, String(card.text).length) * 14)),
      h: isFigure ? 230 : estimateHeight(card.text),
      autoSize: true,
      text,
      tags,
      state: 'none',
      collapsed: false,
      image: isFigure ? image.rel : null,
      source: image ? image.source || null : null,
      figureReason: image ? String(raw.figureReason || '材料插图') : null,
      misconception: raw.misconception && raw.misconception.believed ? { believed: String(raw.misconception.believed).slice(0, 120), actually: String(raw.misconception.actually || '').slice(0, 160) } : null,
      createdBy: 'agent',
      needsLayout: true,
      _parentKey: free || !rawParent ? null : rawParent,
      _free: free,
      _key: key,
    }
  })

  // 布局：按 parent 关系做一次轻量树形排布（只排新卡片）
  // 不挂主干的卡（解答的答案卡）借它题目卡的位置排，避免散成一座座孤岛
  const childrenOf = new Map()
  const roots = []
  for (const card of newCards) {
    const placeKey = card._parentKey || (card._free ? answerSource.get(card._key) : null)
    if (placeKey && keyMap.has(placeKey)) {
      const parentId = keyMap.get(placeKey)
      if (!childrenOf.has(parentId)) childrenOf.set(parentId, [])
      childrenOf.get(parentId).push(card.id)
    } else {
      roots.push(card.id)
    }
  }
  const byId = new Map(newCards.map((c) => [c.id, c]))
  const heights = new Map()
  const measure = (id) => {
    if (heights.has(id)) return heights.get(id)
    const kids = childrenOf.get(id) || []
    let total = 0
    for (const kid of kids) total += measure(kid) + 18
    if (total > 0) total -= 18
    const own = byId.get(id)?.h || 60
    const value = Math.max(own, total)
    heights.set(id, value)
    return value
  }
  const place = (id, depth, top) => {
    const card = byId.get(id)
    if (!card) return
    const total = heights.get(id) || card.h
    card.x = Math.round(baseX + depth * 460)
    card.y = Math.round(baseY + top + (total - card.h) / 2)
    const kids = childrenOf.get(id) || []
    if (!kids.length) return
    let childTotal = 0
    for (const kid of kids) childTotal += (heights.get(kid) || 0) + 18
    childTotal -= 18
    let cursor = top + (total - childTotal) / 2
    for (const kid of kids) {
      place(kid, depth + 1, cursor)
      cursor += (heights.get(kid) || 0) + 18
    }
  }
  let cursorY = 0
  for (const rootId of roots) {
    measure(rootId)
    place(rootId, 0, cursorY)
    cursorY += (heights.get(rootId) || 0) + 30
  }

  const edges = []
  for (const card of newCards) {
    const parentKey = card._parentKey
    const parentId = parentKey && keyMap.has(parentKey) ? keyMap.get(parentKey) : attachTo
    // 不挂主干的卡（答案卡）宁可没有任何主干边，也别塞回去当 attachTo 的子卡
    if (parentId && !card._free) {
      edges.push({ id: 'e' + Math.random().toString(36).slice(2, 8), from: parentId, to: card.id, kind: 'tree', label: null })
    }
    delete card._parentKey
    delete card._free
    delete card._key
  }
  for (const edge of planEdges) {
    const from = keyMap.get(String(edge.from))
    const to = keyMap.get(String(edge.to))
    if (!from || !to || from === to) continue
    // 支线种类：显式给了 type 就按它落（derive / compare / example / answer / relate），
    // 只给 kind:"branch" 但没给 type 的落到默认种类（关联）。
    const branchType = typeById(String(edge.type || '')) ? String(edge.type) : edge.kind === 'branch' ? DEFAULT_BRANCH_TYPE : null
    edges.push({
      id: 'e' + Math.random().toString(36).slice(2, 8),
      from,
      to,
      kind: edge.kind === 'tree' ? 'tree' : branchType ? 'branch' : 'related',
      ...(branchType ? { type: branchType } : null),
      label: edge.label ? String(edge.label).slice(0, 12) : null,
    })
  }

  return {
    mode: plan.mode === 'new' ? 'new' : 'merge',
    attachTo,
    reason: String(plan.reason || '').slice(0, 200),
    cards: newCards,
    edges,
    stats: {
      cards: newCards.length,
      edges: edges.length,
      // 模型给的比上限多时，别让调用方以为「全写进来了」
      droppedCards: Math.max(0, askedCards - planCards.length),
      droppedEdges: Math.max(0, askedEdges - planEdges.length),
    },
  }
}

/* ------------------------------------------------------------------ 改已有卡片 */

export const CARD_TAGS = ['概念', '公式', '推导', '例子', '易错', '题解']

/** 正文首行的井号决定级别（跟客户端编辑时一致）。 */
function levelOfText(text) {
  const m = /^(#{1,6})\s+\S/.exec(String(text || '').trim())
  return m ? m[1].length : 0
}

/** 把级别写回正文前缀，保证 level 与 `#` 数量永远一致。 */
function withLevel(text, level) {
  const body = String(text || '').replace(/^#{1,6}\s+/, '').trim()
  return level > 0 ? '#'.repeat(level) + ' ' + body : body
}

/**
 * 会话 Agent 的 mindmap_update 落图逻辑：只改已有卡片，不动结构。
 * 白名单字段：text / level / tags / collapsed（层级由 level 决定，不再有 depth）。
 * @returns {{ cards: Array, updated: Array<{id, fields}>, skipped: Array<{id, reason}> }}
 */
export function applyCardUpdates(cards, updates) {
  const next = (cards || []).map((card) => ({ ...card }))
  const byId = new Map(next.map((card) => [card.id, card]))
  const updated = []
  const skipped = []

  // 同一批里同一个 id 只算一次（后面的覆盖前面的），免得"改了 25 张卡"其实只有 1 张
  const ordered = []
  const slot = new Map()
  for (const raw of Array.isArray(updates) ? updates : []) {
    const id = String(raw?.id || '').trim()
    if (id && slot.has(id)) {
      ordered[slot.get(id)] = raw
      continue
    }
    if (id) slot.set(id, ordered.length)
    ordered.push(raw)
  }

  for (const raw of ordered) {
    const id = String(raw?.id || '').trim()
    const card = byId.get(id)
    if (!card) {
      skipped.push({ id: id || '(空)', reason: '没有这张卡（先用 mindmap_read 拿 id）' })
      continue
    }

    const before = {
      text: String(card.text || ''),
      level: Math.max(0, Math.min(3, Number(card.level) || 0)),
      tags: Array.isArray(card.tags) ? card.tags.slice() : [],
      collapsed: Boolean(card.collapsed),
    }

    if (raw.text !== undefined) {
      const text = String(raw.text || '').trim()
      if (!text) {
        skipped.push({ id, reason: '正文不能改成空（要删卡请让用户在画布上删）' })
        continue
      }
      card.text = text
      if (raw.level === undefined) card.level = levelOfText(text)
    }
    if (raw.level !== undefined) {
      card.level = Math.max(0, Math.min(3, Math.trunc(Number(raw.level)) || 0))
    }
    if (raw.text !== undefined || raw.level !== undefined) {
      const level = Math.max(0, Math.min(3, Number(card.level) || 0))
      card.level = level
      card.text = withLevel(card.text, level)
    }
    if (raw.tags !== undefined) {
      const seen = new Set()
      card.tags = (Array.isArray(raw.tags) ? raw.tags : [])
        .map((tag) => String(tag || '').trim())
        .filter((tag) => CARD_TAGS.includes(tag) && !seen.has(tag) && Boolean(seen.add(tag)))
        .slice(0, 5)
    }
    if (raw.collapsed !== undefined) {
      card.collapsed = Boolean(raw.collapsed)
    }

    const after = {
      text: String(card.text || ''),
      level: Math.max(0, Math.min(3, Number(card.level) || 0)),
      tags: Array.isArray(card.tags) ? card.tags.slice() : [],
      collapsed: Boolean(card.collapsed),
    }

    const fields = []
    if (after.text !== before.text) fields.push('正文')
    if (after.level !== before.level) fields.push('级别')
    if (after.tags.join('|') !== before.tags.join('|')) fields.push('标签')
    if (after.collapsed !== before.collapsed) fields.push('折叠')
    if (!fields.length) {
      skipped.push({ id, reason: '值没变化' })
      continue
    }
    updated.push({ id, fields })
  }

  return { cards: next, updated, skipped }
}

/* ------------------------------------------------------------------ 运行记录 */

export function createRunStore(mapDir) {
  const runsDir = join(mapDir, 'mindmap', 'runs')
  const runs = new Map()
  return {
    runs,
    async start(runId) {
      await mkdir(runsDir, { recursive: true })
      const run = { id: runId, startedAt: new Date().toISOString(), phase: 'starting', logs: [], cards: 0, error: null, done: false }
      runs.set(runId, run)
      return run
    },
    log(run, message) {
      run.logs.push({ at: Date.now(), message: String(message).slice(0, 300) })
      if (run.logs.length > 120) run.logs.shift()
    },
    async finish(run, patch) {
      Object.assign(run, patch, { done: true, finishedAt: new Date().toISOString() })
      try {
        await writeFile(join(runsDir, run.id + '.json'), JSON.stringify(run, null, 2), 'utf8')
      } catch {
        /* 记录失败不影响结果 */
      }
    },
  }
}

export async function readMaterialText(mapDir, material) {
  if (material.textFile) {
    try {
      return await readFile(join(mapDir, material.textFile), 'utf8')
    } catch {
      return ''
    }
  }
  return ''
}

