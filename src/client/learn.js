/**
 * 学习视角的纯逻辑：层级过滤（标题级别就是层级）、分支折叠、默认学习路径、掌握度统计。
 * 不碰 DOM，方便单测（tools/test-learn.mjs）。
 */

import { branchDirOf, branchTypeOf, isTrunkEdge } from './edges.js'

/**
 * 四档显示层级：一级标题 / 一二级 / 一至三级 / 全部（含正文）。
 * 名字跟标题级别一致（一级 / 二级 / 三级 / 全文），不另起一套叫法。
 * 层级不单独存字段，由卡片的 level 推出来（rankOf）——改标题级别就是改层级。
 */
export const MODES = [
  { id: 'skeleton', label: '一级', depth: 1, hint: '只看一级标题' },
  { id: 'outline', label: '二级', depth: 2, hint: '一到二级标题' },
  { id: 'deep', label: '三级', depth: 3, hint: '一到三级标题' },
  { id: 'full', label: '全文', depth: 4, hint: '连正文一起（全部卡片）' },
]

/** 默认档：四档里只有它一定看得到正文，打开图不会「像被清空」。 */
export const DEFAULT_MODE = 'full'

/** 老档位（overview / detail / derive）在这里归并；旧 detail 放大到全文，宁可多显示不可少显示。 */
const LEGACY_MODE = { overview: 'skeleton', detail: 'full', derive: 'full' }

export function normalizeMode(mode) {
  const id = String(mode || '')
  if (MODES.some((m) => m.id === id)) return id
  return LEGACY_MODE[id] || DEFAULT_MODE
}

/**
 * 卡片层级：1/2/3 = 一/二/三级标题，正文卡（level 0）= 第 4 层。
 * 4–6 级标题并到 3 级（配色本来也只定义到 3 级），不会因为写多了井号把卡片藏起来。
 */
export function rankOf(card) {
  const level = Math.trunc(Number(card && card.level) || 0)
  if (level <= 0) return 4
  return Math.min(3, level)
}

export function depthLimit(mode) {
  const hit = MODES.find((m) => m.id === mode)
  return hit ? hit.depth : 4
}

export function childMap(cards, edges) {
  const ids = new Set((cards || []).map((c) => c.id))
  const kids = new Map()
  for (const e of edges || []) {
    if (!isTrunkEdge(e)) continue
    // 传空数组时不做存在性过滤（descendantsOf 只关心拓扑）
    if (ids.size && (!ids.has(e.from) || !ids.has(e.to))) continue
    if (!kids.has(e.from)) kids.set(e.from, [])
    kids.get(e.from).push(e.to)
  }
  return kids
}

/** 折叠卡片的全部后代（含自身之外的所有下级）。 */
export function descendantsOf(edges, id) {
  const kids = childMap([], edges)
  const out = new Set()
  const stack = [...(kids.get(id) || [])]
  while (stack.length) {
    const next = stack.pop()
    if (out.has(next)) continue
    out.add(next)
    stack.push(...(kids.get(next) || []))
  }
  return out
}

/**
 * 当前视角下应当显示的卡片。
 * @returns {{ visible: Set<string>, hiddenByDepth: Set<string>, hiddenByCollapse: Set<string>, detailCount: Map<string, number> }}
 *   detailCount: 每张可见卡“看不到的下级数量”，用于「还有 N 条深入内容」提示
 */
export function learningView(cards, edges, options = {}) {
  const mode = normalizeMode(options.mode)
  const limit = depthLimit(mode)
  const ids = new Set((cards || []).map((c) => c.id))
  const byId = new Map((cards || []).map((c) => [c.id, c]))
  const kids = childMap(cards, edges)

  const hiddenByDepth = new Set()
  for (const card of cards || []) {
    if (rankOf(card) > limit) hiddenByDepth.add(card.id)
  }

  const hiddenByCollapse = new Set()
  // ignoreCollapse：给「路径冻结」用——按全部卡片定序，折叠/档位只在渲染时过滤，
  // 这样走路径期间展开/收起分支不会把顺序洗牌。
  if (!options.ignoreCollapse) {
    for (const card of cards || []) {
      if (!card.collapsed) continue
      for (const id of descendantsOf(edges, card.id)) hiddenByCollapse.add(id)
    }
  }

  const visible = new Set()
  for (const id of ids) {
    if (hiddenByDepth.has(id) || hiddenByCollapse.has(id)) continue
    visible.add(id)
  }

  // 每张可见卡：直接子卡里被藏起来的数量（只算一层，足够表达「还有 N 条」）
  const detailCount = new Map()
  for (const id of visible) {
    const hiddenKids = (kids.get(id) || []).filter((k) => !visible.has(k)).length
    if (hiddenKids > 0) detailCount.set(id, hiddenKids)
  }

  // 折叠卡自己揭示总量（整棵子树），展示成「N 个要点」
  const collapseCount = new Map()
  for (const card of cards || []) {
    if (!card.collapsed) continue
    const total = descendantsOf(edges, card.id).size
    if (total > 0) collapseCount.set(card.id, total)
  }

  return { visible, hiddenByDepth, hiddenByCollapse, detailCount, collapseCount, kids, byId }
}

/**
 * 推导路径：从某张卡出发，沿**推导支线**（`kind:'branch'` + `type:'derive'`）的箭头方向
 * 一层一层往下展开，返回每一层的卡片 id 数组（第 0 层就是起点自己）。
 *
 * - 只看推导支线；主干、对比 / 举例 / 关联 都不参与。
 * - 「逐步推进」＝按层走：同一层的多个分支（同一张卡引出的多条推导线、或上一层的
 *   多张卡各自引出的）一起算一层，层内按画布位置（先上后下、再左后右）排序。
 * - 箭头方向决定推进方向：`dir:'back'` 的线箭头指向发起卡，就按反方向走。
 * - 该卡没有向外的推导线时，改成逆着箭头走（回溯前置），`direction:'backward'` 标出来。
 * - 环用 `seen` 截断；同一张卡在多条路径上出现时只算最早的那一层。
 *
 * @returns {{ layers: string[][], direction: 'forward'|'backward' } | null} 起点不存在时 null
 */
export function deriveLayers(cards, edges, startId) {
  const byId = new Map((cards || []).map((c) => [c.id, c]))
  if (!byId.has(startId)) return null
  const out = new Map()
  const inn = new Map()
  for (const e of edges || []) {
    if (isTrunkEdge(e)) continue
    const type = branchTypeOf(e)
    if (!type || type.id !== 'derive') continue
    if (!byId.has(e.from) || !byId.has(e.to)) continue
    const back = branchDirOf(e) === 'back'
    const tail = back ? e.to : e.from
    const head = back ? e.from : e.to
    if (!out.has(tail)) out.set(tail, [])
    out.get(tail).push(head)
    if (!inn.has(head)) inn.set(head, [])
    inn.get(head).push(tail)
  }
  const byPosition = (a, b) => {
    const ca = byId.get(a) || {}
    const cb = byId.get(b) || {}
    return (Number(ca.y) || 0) - (Number(cb.y) || 0) || (Number(ca.x) || 0) - (Number(cb.x) || 0)
  }
  const walk = (adjacent) => {
    const layers = [[startId]]
    const seen = new Set([startId])
    let frontier = [startId]
    while (frontier.length) {
      const next = []
      for (const id of frontier) {
        for (const nid of adjacent.get(id) || []) {
          if (seen.has(nid)) continue
          seen.add(nid)
          next.push(nid)
        }
      }
      if (!next.length) break
      layers.push(next.sort(byPosition))
      frontier = next
    }
    return layers
  }
  const forward = walk(out)
  if (forward.length > 1) return { layers: forward, direction: 'forward' }
  const backward = walk(inn)
  if (backward.length > 1) return { layers: backward, direction: 'backward' }
  return { layers: [[startId]], direction: 'forward' }
}

/** 默认学习路径：从根开始，按主干先深后浅的顺序走一遍（只收可见的卡）。 */
export function buildPath(cards, edges, options = {}) {
  const view = learningView(cards, edges, options)
  const kids = view.kids
  // 老值兼容：'difficulty' 是旧版「难度」，语义已换成「掌握」（按掌握度排）
  const order = options.order === 'difficulty' ? 'mastery' : options.order || 'tree'
  const hasParent = new Set()
  for (const e of edges || []) {
    if (!isTrunkEdge(e)) continue
    if (view.byId.has(e.from) && view.byId.has(e.to)) hasParent.add(e.to)
  }
  const roots = (cards || [])
    .filter((c) => !hasParent.has(c.id))
    .sort((a, b) => (Number(a.y) || 0) - (Number(b.y) || 0))
    .map((c) => c.id)

  if (order === 'dependency') return dependencyPath(cards, edges, view, roots)

  const out = []
  const seen = new Set()
  const walk = (id) => {
    if (seen.has(id) || !view.visible.has(id)) return
    seen.add(id)
    out.push(id)
    const children = (kids.get(id) || []).slice().sort((a, b) => {
      const ca = view.byId.get(a)
      const cb = view.byId.get(b)
      return (Number(ca?.y) || 0) - (Number(cb?.y) || 0)
    })
    for (const child of children) walk(child)
  }
  for (const root of roots) walk(root)
  // 兜底：没有父子关系的散卡也排进来
  for (const card of cards || []) walk(card.id)

  // 掌握：先攻不稳的，再看没评过的，最后是已掌握；同档保持主干序（稳定排序）。
  if (order === 'mastery') {
    const scored = out.map((id, i) => ({ id, i, rank: masteryRank(view.byId.get(id)) }))
    scored.sort((a, b) => a.rank - b.rank || a.i - b.i)
    return scored.map((x) => x.id)
  }
  return out
}

/** 旧数据里是否算「有疑问」：doubt，以及旧版的 review（待复习）一律归到这里。 */
export function isDoubtCard(card) {
  const state = String((card && card.state) || 'none')
  return state === 'doubt' || state === 'review'
}

/**
 * 掌握档位：0 有疑问 / 1 没评过 / 2 已掌握。
 * 只读 card.state，不看复习时间；旧版的 review 统一按「有疑问」算。
 */
export function masteryKey(card) {
  if (isDoubtCard(card)) return { rank: 0, label: '有疑问' }
  if (String((card && card.state) || 'none') === 'mastered') return { rank: 2, label: '已掌握' }
  return { rank: 1, label: '没评过' }
}

export function masteryRank(card) {
  return masteryKey(card).rank
}

/** 「依赖」顺序只认这两种边：主干（父→子，天然前置）+ 标签写了前置语义的关联线。 */
export const DEP_LABEL = /依赖|前置|需要|前提|based on|requires/i
export function isDependencyEdge(edge) {
  if (!edge) return false
  if (edge.kind === 'tree') return true
  return DEP_LABEL.test(String(edge.label || ''))
}

/** 依赖顺序：优先主干拓扑，再把「依赖/前置/需要」这类关联线当作硬依赖。 */
function dependencyPath(cards, edges, view, roots) {
  const deps = new Map()
  const indegree = new Map()
  const add = (from, to) => {
    if (!view.visible.has(from) || !view.visible.has(to) || from === to) return
    if (!deps.has(from)) deps.set(from, [])
    if (!deps.get(from).includes(to)) {
      deps.get(from).push(to)
      indegree.set(to, (indegree.get(to) || 0) + 1)
    }
  }
  for (const e of edges || []) {
    if (!view.byId.has(e.from) || !view.byId.has(e.to)) continue
    if (isDependencyEdge(e)) add(e.from, e.to)
  }
  const byY = (a, b) => (Number(view.byId.get(a)?.y) || 0) - (Number(view.byId.get(b)?.y) || 0)
  const queue = [...view.visible].filter((id) => !indegree.get(id)).sort(byY)
  const out = []
  while (queue.length) {
    const id = queue.shift()
    if (out.includes(id)) continue
    out.push(id)
    for (const next of (deps.get(id) || []).sort(byY)) {
      indegree.set(next, (indegree.get(next) || 1) - 1)
      if ((indegree.get(next) || 0) <= 0) queue.push(next)
    }
  }
  // 有环或孤立的兜底：剩下的按位置补上
  const rest = [...view.visible].filter((id) => !out.includes(id)).sort(byY)
  return [...out, ...rest]
}


/** 掌握度统计（只算正文卡：标题卡不参与自测与计分）。state: none | mastered | review | doubt */
export function masteryStats(cards) {
  const stats = { total: 0, none: 0, mastered: 0, review: 0, doubt: 0, due: 0, nextDue: 0 }
  const now = Date.now()
  for (const card of cards || []) {
    if (card.level) continue
    stats.total += 1
    const state = card.state || 'none'
    if (state === 'mastered') stats.mastered += 1
    else if (state === 'review') stats.review += 1
    else if (state === 'doubt') stats.doubt += 1
    else stats.none += 1
    const due = Number(card.review && card.review.due) || 0
    if (state !== 'none' && due && due <= now) stats.due += 1
    if (state !== 'none' && due > stats.nextDue) stats.nextDue = due
  }
  return stats
}

/* ---------------------------------------------------------------- 间隔重复 */

const DAY = 24 * 60 * 60 * 1000
const SOON = 10 * 60 * 1000

/**
 * 轻量 SM-2：已会 → 间隔按 ease 增长（1 → 2 → 5 → 12 → 30 天封顶）；
 * 待复习 → 间隔减半并降 ease；有疑问 → 十分钟后再过一遍。
 * @returns 写回 card.review 的对象（含 due 时间戳）
 */
export function scheduleReview(prev, verdict, now = Date.now()) {
  const cur = prev && typeof prev === 'object' ? prev : {}
  let interval = Number(cur.interval) || 0
  let ease = Number(cur.ease) || 2.4
  let reps = Number(cur.reps) || 0
  let lapses = Number(cur.lapses) || 0

  if (verdict === 'mastered') {
    interval = interval <= 0 ? 1 : Math.min(30, Math.max(1, Math.round(interval * ease)))
    ease = Math.min(3, ease + 0.05)
    reps += 1
  } else if (verdict === 'review') {
    interval = Math.max(1, Math.round((interval || 1) * 0.5))
    ease = Math.max(1.3, ease - 0.2)
    lapses += 1
  } else {
    interval = 0
    ease = Math.max(1.3, ease - 0.35)
    lapses += 1
  }

  const due = verdict === 'doubt' ? now + SOON : now + interval * DAY
  return {
    interval,
    ease: Math.round(ease * 100) / 100,
    reps,
    lapses,
    due,
    last: now,
    verdict,
  }
}

/** 今天该复习的卡（标过状态且到期；有状态但没有 due 的老数据算作到期）。 */
export function dueCards(cards, now = Date.now()) {
  return (cards || []).filter((card) => {
    if (!card.state || card.state === 'none') return false
    const due = Number(card.review && card.review.due) || 0
    return !due || due <= now
  })
}

/** 人类可读的下次复习时间。 */
export function formatDue(due, now = Date.now()) {
  const diff = Number(due) - now
  if (!Number.isFinite(diff)) return ''
  if (diff <= 0) return '现在'
  const mins = Math.round(diff / 60000)
  if (mins < 60) return mins + ' 分钟后'
  const hours = Math.round(mins / 60)
  if (hours < 24) return hours + ' 小时后'
  return Math.round(hours / 24) + ' 天后'
}


/** 只保留主干连线在视口内的边（任一端被隐藏就整条不画）。 */
export function visibleEdges(edges, visible) {
  return (edges || []).filter((e) => visible.has(e.from) && visible.has(e.to))
}
