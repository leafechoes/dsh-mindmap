/**
 * 排版样式：五种（这一版是按「一眼能看出区别」自己设计的，不再照抄参考图）。
 *
 *   向右展开  根在左，一层一列向右
 *   左右发散  根居中，向左右两侧
 *   向下分层  根在顶，同一层横向对齐
 *   上下发散  根居中，向上下两侧（竖着长）
 *   环形放射  根居中，子卡绕一圈、逐层向外
 *
 * 这里只算「每张卡的左上角坐标」；连线怎么弯由 geo.js 按同一个样式 id 决定（trunkModeOf），
 * 所以换样式是「位置 + 主干走线」一起换，不是只把卡片挪一挪。
 *
 * 收起的卡片（`card.collapsed`）：它自己照常排（画布上它就是那个「› N」），
 * **被它藏起来的整棵子树不参与排版、也不占位置**——收起就是为了腾地方，
 * 排完还给它留一块空白等于没收起。那些卡的坐标由 parkHidden 补在它右边，
 * 看不见不影响观感，展开时重排一次就又各归各位了。
 *
 * 一张画布上可以摆好几棵互不相干的树（见 splitTrees）：每棵树**只在自己的位置上重排**，
 * 根卡摆回它原来那个点，树与树的相对位置不动——以前是把所有根自上而下重新堆一遍，
 * 用户手摆好的几棵树会被挤成一列。
 *
 * 只靠**支线**挂着的卡也不算「又一根树」（见 indexTree）：它借对面那一端当父卡，
 * 跟主干子卡一样排进树里，线还是画那条支线。
 *
 * 纯函数：只读 cards / edges / 实测尺寸，不改文档。返回 Map<cardId, {x, y}>。
 */
import { cardRect } from './geo.js'
import { isTrunkEdge } from './edges.js'
import { childMap } from './learn.js'

export const LAYOUT_STYLES = [
  { id: 'right', name: '向右展开', hint: '根在左，一层一列向右展开' },
  { id: 'mindmap', name: '左右发散', hint: '根在中间，向左右两侧发散' },
  { id: 'down', name: '向下分层', hint: '根在顶，同一层横向对齐' },
  { id: 'split', name: '上下发散', hint: '根在中间，向上下两侧发散' },
  { id: 'radial', name: '环形放射', hint: '根居中，子卡绕成一圈、逐层向外' },
]

export const DEFAULT_LAYOUT_STYLE = 'right'

/** 连线样式：两种，切换后整张图的连线（主干 + 支线）统一成一种。 */
export const EDGE_STYLES = [
  { id: 'curve', name: '曲线', hint: '所有连线都用弧线' },
  { id: 'elbow', name: '折线', hint: '所有连线都横平竖直' },
]

export const DEFAULT_EDGE_STYLE = 'curve'

/** 老文档里存过的 id（第一版的手感不同，读到就按最近的新样式算，不写回文件）。 */
const LEGACY_STYLES = {
  logic: 'right',
  brace: 'right',
  org: 'down',
  tree: 'down',
}

export function isLayoutStyle(id) {
  return LAYOUT_STYLES.some((s) => s.id === id)
}

/** 文档里存着的样式；没存 / 存了不认识的值一律回落到向右展开。 */
export function layoutStyleOf(settings) {
  const raw = settings && settings.layoutStyle
  const id = LEGACY_STYLES[raw] || raw
  return isLayoutStyle(id) ? id : DEFAULT_LAYOUT_STYLE
}

/** 文档里存着的连线样式；没存 / 不认识的一律回落到曲线。 */
export function edgeStyleOf(settings) {
  const id = settings && settings.edgeStyle
  return EDGE_STYLES.some((s) => s.id === id) ? id : DEFAULT_EDGE_STYLE
}

/**
 * 主干连线的走线方式（传给 geo.edgeGeometry 的 mode）。
 * 先看连线样式，再按排版挑最合适的走法 —— 但两种样式内部一定是「同一个家族」：
 *   curve（曲线）：向右/左右 → fan；上下 → fanV；向下 → fanV；环形 → curve
 *   elbow（折线）：向下 → org（同层母线）；其余 → tree（正交折线）
 * 也就是说：选了曲线就整张图没有一处直角折线，选了折线就整张图没有一条弧线。
 */
export function trunkModeOf(style, edgeStyle) {
  if (edgeStyle === 'elbow') return style === 'down' ? 'org' : 'tree'
  if (style === 'down' || style === 'split') return 'fanV'
  if (style === 'radial') return 'curve'
  return 'fan'
}

/** 支线（推导 / 对比 / 举例 / 关联）的走线：跟着连线样式走，和主干同一个家族。 */
export function branchModeOf(edgeStyle) {
  return edgeStyle === 'elbow' ? 'tree' : 'curve'
}

/**
 * 主干父子关系：只认 tree 边。children 里保留边的先后顺序。
 *
 * 一个例外，只管**排版**：只靠**支线**挂着的卡（推导 / 对比 / 举例 / 解答 / 关联，
 * 以及题解对里的答案卡）没有主干父卡，照主干排会被当成「又一个根」，
 * 整棵甩到图下面去。这里让它**借对面那一端当父卡**——只借位置，不画主干线
 * （edges 一个字节都没改，走线还是 geo 按支线算），于是它像主干子卡一样排在树里。
 *
 * 规则：一条支线，一端已经有父卡、另一端还是根 → 把根挂到有父卡的那端下面。
 * 两端都还没有父卡（比如一张孤零零的「对比」对）不动：那会凭空造出层级，
 * 还可能把两棵本来并排的树合并掉。串成链的支线靠外层多扫几轮，逐级挂上。
 */
function indexTree(cards, edges) {
  const byId = new Map(cards.map((c) => [c.id, c]))
  const kids = new Map()
  const hasParent = new Set()
  for (const e of edges || []) {
    if (!e || !isTrunkEdge(e) || e.from === e.to) continue
    if (!byId.has(e.from) || !byId.has(e.to)) continue
    if (!kids.has(e.from)) kids.set(e.from, [])
    kids.get(e.from).push(e.to)
    hasParent.add(e.to)
  }
  // 每轮最多挂上一条「链」，轮数按卡数封顶（环上谁也挂不上，自然就停）
  for (let round = 0; round < cards.length; round += 1) {
    let changed = false
    for (const e of edges || []) {
      if (!e || isTrunkEdge(e) || e.from === e.to) continue
      if (!byId.has(e.from) || !byId.has(e.to)) continue
      let parent = null
      let child = null
      if (hasParent.has(e.from) && !hasParent.has(e.to)) {
        parent = e.from
        child = e.to
      } else if (hasParent.has(e.to) && !hasParent.has(e.from)) {
        parent = e.to
        child = e.from
      }
      if (!parent) continue
      if (!kids.has(parent)) kids.set(parent, [])
      kids.get(parent).push(child)
      hasParent.add(child)
      changed = true
    }
    if (!changed) break
  }
  // 题解对是**固定的一对**（题目 → 答案），就算题目卡自己也是一棵树的光杆根，
  // 答案卡也归它管：否则这一对会被拆成两棵树、各占一块地方。
  for (const e of edges || []) {
    if (!e || isTrunkEdge(e) || e.type !== 'answer' || e.from === e.to) continue
    if (hasParent.has(e.to) || !byId.has(e.from) || !byId.has(e.to)) continue
    if (!kids.has(e.from)) kids.set(e.from, [])
    kids.get(e.from).push(e.to)
    hasParent.add(e.to)
  }
  return {
    byId,
    childOf: (id) => kids.get(id) || [],
    roots: cards.filter((c) => !hasParent.has(c.id)).map((c) => c.id),
  }
}

function sizeReader(byId, sizes) {
  return (id) => cardRect(byId.get(id), sizes && typeof sizes.get === 'function' ? sizes.get(id) : undefined)
}

/** 子树高度（向右那几种）：父卡在自己那一段里垂直居中。 */
function heightMeasurer(childOf, size, rowGap) {
  const memo = new Map()
  const visiting = new Set()
  const measure = (id) => {
    if (memo.has(id)) return memo.get(id)
    if (visiting.has(id)) return 0
    visiting.add(id)
    let block = 0
    for (const k of childOf(id)) {
      if (visiting.has(k)) continue
      block += measure(k) + rowGap
    }
    if (block > 0) block -= rowGap
    visiting.delete(id)
    const value = Math.max(size(id).h, block)
    memo.set(id, value)
    return value
  }
  return measure
}

/**
 * 一列一列向右摆（向右展开）。
 * 列 x 按「上一列最宽的那张卡」算：图解卡这种宽卡不会压进下一列。
 * 多个根自上而下排；环上走不到根的节点也当根补排，保证每张卡都有新坐标。
 */
function layoutColumns(cards, idx, size, { gapX, rowGap }) {
  const pos = new Map()
  const measure = heightMeasurer(idx.childOf, size, rowGap)
  const seen = new Set()

  // 先收「深度 → 每列最宽」（真正摆放还是按树走一遍）
  const depthOf = new Map()
  const collect = (id, depth) => {
    if (depthOf.has(id)) return
    depthOf.set(id, depth)
    for (const k of idx.childOf(id)) if (k !== id && !depthOf.has(k)) collect(k, depth + 1)
  }
  for (const root of idx.roots) collect(root, 0)
  for (const card of cards) collect(card.id, 0)
  const colW = []
  for (const [id, d] of depthOf) colW[d] = Math.max(colW[d] || 0, size(id).w)
  const colX = [0]
  for (let d = 1; d < colW.length; d += 1) colX[d] = colX[d - 1] + (colW[d - 1] || 0) + gapX
  const columnAt = (depth) => colX[Math.min(depth, colX.length - 1)] || 0

  const walk = (id, depth, top) => {
    if (seen.has(id)) return
    seen.add(id)
    const own = size(id)
    const total = measure(id)
    pos.set(id, { x: columnAt(depth), y: top + (total - own.h) / 2 })
    const kids = idx.childOf(id).filter((k) => !seen.has(k))
    if (!kids.length) return
    let block = 0
    for (const k of kids) block += measure(k) + rowGap
    block -= rowGap
    let cursor = top + (total - block) / 2
    for (const k of kids) {
      walk(k, depth + 1, cursor)
      cursor += measure(k) + rowGap
    }
  }

  let cursorY = 0
  for (const root of idx.roots) {
    if (seen.has(root)) continue
    walk(root, 0, cursorY)
    cursorY += measure(root) + rowGap * 3
  }
  for (const card of cards) {
    if (seen.has(card.id)) continue
    walk(card.id, 0, cursorY)
    cursorY += measure(card.id) + rowGap * 3
  }
  return pos
}

/** 左右发散：根居中，子卡按子树高度分到左右两侧，左半边整体镜像。 */
function layoutMindmap(cards, idx, size) {
  const pos = new Map()
  const rowGap = 26
  const gapX = 190
  const groupGap = 88
  const measure = heightMeasurer(idx.childOf, size, rowGap)
  const seen = new Set()
  let cursorY = 0

  const placeGroup = (rootId) => {
    if (seen.has(rootId)) return
    seen.add(rootId)
    const root = size(rootId)
    const local = new Map()
    let minY = -root.h / 2
    let maxY = root.h / 2

    // 先按「子树高度」把子卡分给左右两列（哪边矮给哪边），保持原有先后顺序
    const buckets = [[], []]
    const weights = [0, 0]
    for (const k of idx.childOf(rootId)) {
      if (k === rootId || seen.has(k)) continue
      const side = weights[0] <= weights[1] ? 0 : 1
      buckets[side].push(k)
      weights[side] += measure(k) + rowGap
    }

    // 两侧共用一套列坐标（按每层最宽算）：左右对称，宽卡也不会压到下一列
    const depthOf = new Map()
    const collect = (id, depth) => {
      if (depthOf.has(id)) return
      depthOf.set(id, depth)
      for (const k of idx.childOf(id)) if (k !== id && k !== rootId && !depthOf.has(k)) collect(k, depth + 1)
    }
    for (const id of buckets[0]) collect(id, 1)
    for (const id of buckets[1]) collect(id, 1)
    const colW = [root.w]
    for (const [id, d] of depthOf) colW[d] = Math.max(colW[d] || 0, size(id).w)
    const colX = [0]
    for (let d = 1; d < colW.length; d += 1) colX[d] = colX[d - 1] + (colW[d - 1] || 0) + gapX
    const columnAt = (depth) => colX[Math.min(depth, colX.length - 1)] || 0

    const placeSide = (ids, mirror) => {
      if (!ids.length) return
      const block = new Map()
      let top = 0
      const walk = (id, depth, y) => {
        if (block.has(id) || seen.has(id) || id === rootId) return
        const own = size(id)
        const total = measure(id)
        block.set(id, { x: columnAt(depth), y: y + (total - own.h) / 2 })
        const kids = idx.childOf(id).filter((k) => k !== id && k !== rootId && !block.has(k) && !seen.has(k))
        if (!kids.length) return
        let sub = 0
        for (const k of kids) sub += measure(k) + rowGap
        sub -= rowGap
        let cursor = y + (total - sub) / 2
        for (const k of kids) {
          walk(k, depth + 1, cursor)
          cursor += measure(k) + rowGap
        }
      }
      for (const id of ids) {
        walk(id, 1, top)
        top += measure(id) + rowGap
      }
      const blockH = top - rowGap
      const shift = -blockH / 2
      for (const [id, p] of block) {
        const own = size(id)
        const x = mirror ? root.w - p.x - own.w : p.x
        const y = p.y + shift
        local.set(id, { x, y })
        seen.add(id)
        if (y < minY) minY = y
        if (y + own.h > maxY) maxY = y + own.h
      }
    }

    placeSide(buckets[0], false)
    placeSide(buckets[1], true)
    local.set(rootId, { x: 0, y: -root.h / 2 })
    for (const [id, p] of local) pos.set(id, { x: p.x, y: cursorY - minY + p.y })
    cursorY += maxY - minY + groupGap
  }

  for (const root of idx.roots) placeGroup(root)
  for (const card of cards) placeGroup(card.id)
  return pos
}

/** 子树宽度（向下 / 上下发散共用）：子卡横向排开。 */
function widthMeasurer(childOf, size, gapX) {
  const memo = new Map()
  const visiting = new Set()
  const measure = (id) => {
    if (memo.has(id)) return memo.get(id)
    if (visiting.has(id)) return size(id).w
    visiting.add(id)
    let block = 0
    let n = 0
    for (const k of childOf(id)) {
      if (k === id || visiting.has(k)) continue
      block += measure(k)
      n += 1
    }
    if (n > 0) block += gapX * (n - 1)
    visiting.delete(id)
    const value = Math.max(size(id).w, block)
    memo.set(id, value)
    return value
  }
  return measure
}

/** 向下分层：同一深度共用一个 y（组织结构图）。 */
function layoutDownward(cards, idx, size, { gapX, rowGap, rootGap }) {
  const pos = new Map()
  const widthOf = widthMeasurer(idx.childOf, size, gapX)

  // 深度：先从正常的根 BFS，再把环上没走到的节点当根补一遍（否则它们没有坐标）
  const depth = new Map()
  const roots = []
  const bfs = (start) => {
    depth.set(start, 0)
    roots.push(start)
    const queue = [start]
    while (queue.length) {
      const id = queue.shift()
      const d = depth.get(id)
      for (const k of idx.childOf(id)) {
        if (k === id || depth.has(k)) continue
        depth.set(k, d + 1)
        queue.push(k)
      }
    }
  }
  for (const root of idx.roots) if (!depth.has(root)) bfs(root)
  for (const card of cards) if (!depth.has(card.id)) bfs(card.id)

  const levelH = []
  let maxDepth = 0
  for (const [id, d] of depth) {
    levelH[d] = Math.max(levelH[d] || 0, size(id).h)
    if (d > maxDepth) maxDepth = d
  }
  const levelY = [0]
  for (let d = 1; d <= maxDepth; d += 1) levelY[d] = levelY[d - 1] + (levelH[d - 1] || 0) + rowGap

  const placed = new Set()
  const place = (id, slotX, top) => {
    if (placed.has(id)) return
    placed.add(id)
    const own = size(id)
    const w = widthOf(id)
    const d = depth.get(id) || 0
    pos.set(id, { x: slotX + (w - own.w) / 2, y: top })
    const kids = idx.childOf(id).filter((k) => k !== id && !placed.has(k) && depth.get(k) === d + 1)
    if (!kids.length) return
    let block = 0
    for (const k of kids) block += widthOf(k) + gapX
    block -= gapX
    let cursor = slotX + (w - block) / 2
    for (const k of kids) {
      place(k, cursor, levelY[d + 1])
      cursor += widthOf(k) + gapX
    }
  }

  let cursorX = 0
  for (const root of roots) {
    if (placed.has(root)) continue
    place(root, cursorX, 0)
    cursorX += widthOf(root) + rootGap
  }
  return pos
}

/**
 * 上下发散：根居中，子卡按子树宽度分到上下两侧，两侧各自横向排开；
 * 上侧的枝往上长（子卡的底边对齐在父卡上方），下侧的枝往下长。
 */
function layoutSplit(cards, idx, size) {
  const pos = new Map()
  const rowGap = 26
  const colGap = 56
  const groupGap = 120
  const wMemo = new Map()
  const hMemo = new Map()
  const visiting = new Set()

  const measure = (id) => {
    if (wMemo.has(id)) return { w: wMemo.get(id), h: hMemo.get(id) }
    const own = size(id)
    if (visiting.has(id)) return { w: own.w, h: own.h }
    visiting.add(id)
    let kidsW = 0
    let kidsH = 0
    let n = 0
    for (const k of idx.childOf(id)) {
      if (k === id || visiting.has(k)) continue
      const m = measure(k)
      kidsW += m.w
      kidsH = Math.max(kidsH, m.h)
      n += 1
    }
    if (n > 0) kidsW += rowGap * (n - 1)
    visiting.delete(id)
    const w = Math.max(own.w, kidsW)
    const h = n > 0 ? own.h + colGap + kidsH : own.h
    wMemo.set(id, w)
    hMemo.set(id, h)
    return { w, h }
  }

  const placed = new Set()
  const place = (id, slotX, top, dir) => {
    if (placed.has(id)) return
    placed.add(id)
    const own = size(id)
    const w = wMemo.get(id) || own.w
    pos.set(id, { x: slotX + (w - own.w) / 2, y: top })
    const kids = idx.childOf(id).filter((k) => k !== id && !placed.has(k))
    if (!kids.length) return
    let block = 0
    for (const k of kids) block += (wMemo.get(k) || size(k).w) + rowGap
    block -= rowGap
    let cursor = slotX + (w - block) / 2
    for (const k of kids) {
      const kw = wMemo.get(k) || size(k).w
      const kh = hMemo.get(k) || size(k).h
      const childTop = dir > 0 ? top + own.h + colGap : top - colGap - kh
      place(k, cursor, childTop, dir)
      cursor += kw + rowGap
    }
  }

  let cursorX = 0
  const roots = []
  for (const root of idx.roots) if (!placed.has(root)) roots.push(root)
  for (const card of cards) roots.push(card.id)
  for (const rootId of roots) {
    if (placed.has(rootId)) continue
    const own = size(rootId)
    const w = wMemo.get(rootId) || (measure(rootId).w)
    const kids = idx.childOf(rootId).filter((k) => k !== rootId && !placed.has(k))
    // 分上下两侧：哪边已经排掉的宽度小就把下一枝给它
    const buckets = [[], []]
    const used = [0, 0]
    for (const k of kids) {
      const side = used[0] <= used[1] ? 0 : 1
      buckets[side].push(k)
      used[side] += (measure(k).w || 0) + rowGap
    }
    const sideW = (ids) => ids.reduce((sum, k) => sum + measure(k).w, 0) + rowGap * Math.max(0, ids.length - 1)
    const widest = Math.max(w, sideW(buckets[0]), sideW(buckets[1]))
    pos.set(rootId, { x: cursorX + (widest - own.w) / 2, y: 0 })
    placed.add(rootId)

    const laySide = (ids, dir) => {
      let x = cursorX + (widest - sideW(ids)) / 2
      for (const k of ids) {
        const m = measure(k)
        const top = dir > 0 ? own.h + colGap : -colGap - m.h
        place(k, x, top, dir)
        x += m.w + rowGap
      }
    }
    laySide(buckets[0], -1) // 上侧：往上长
    laySide(buckets[1], 1) // 下侧：往下长
    cursorX += widest + groupGap
  }
  return pos
}

/**
 * 环形放射：根在圆心，同一层的卡按角度摆在一个圆环上，逐层向外。
 * 环半径由两件事决定：① 同一环上相邻卡按角度算出的弦长要放得下两张卡；
 * ② 相邻两环要有足够的径向间距（按每张卡在该角度上的径向半宽算）。
 */
function layoutRadial(cards, idx, size) {
  const pos = new Map()
  const gap = 40
  const ringGap = 44
  const groupGap = 160
  const weights = new Map()
  const weighing = new Set()
  const weightOf = (id) => {
    if (weights.has(id)) return weights.get(id)
    if (weighing.has(id)) return 1
    weighing.add(id)
    let n = 1
    for (const k of idx.childOf(id)) {
      if (k === id || weighing.has(k)) continue
      n += weightOf(k)
    }
    weighing.delete(id)
    weights.set(id, n)
    return n
  }

  // 沿某个方向的半宽（轴对齐矩形的支撑函数）；环形布局用它算「两张卡不重叠需要多长的弦」
  const supportHalf = (id, a) => {
    const s = size(id)
    return (s.w / 2) * Math.abs(Math.cos(a)) + (s.h / 2) * Math.abs(Math.sin(a))
  }

  const taken = new Set()
  let cursorX = 0
  const queue = [...idx.roots, ...cards.map((c) => c.id)]
  for (const rootId of queue) {
    if (taken.has(rootId)) continue
    const angle = new Map()
    const depthOf = new Map()
    const assign = (id, a0, a1, depth) => {
      if (angle.has(id) || taken.has(id)) return
      angle.set(id, (a0 + a1) / 2)
      depthOf.set(id, depth)
      const kids = idx.childOf(id).filter((k) => k !== id && !angle.has(k) && !taken.has(k))
      const total = kids.reduce((sum, k) => sum + weightOf(k), 0)
      if (!total) return
      let cursor = a0
      for (const k of kids) {
        const span = (a1 - a0) * (weightOf(k) / total)
        assign(k, cursor, cursor + span, depth + 1)
        cursor += span
      }
    }
    assign(rootId, -Math.PI / 2, Math.PI * 1.5, 0)

    const levels = []
    for (const [id, d] of depthOf) {
      if (d === 0) continue
      if (!levels[d]) levels[d] = []
      levels[d].push(id)
    }
    // 先按圆心在 (0,0) 算每一环的圆心，最后再整块平移
    const local = new Map()
    const root = size(rootId)
    local.set(rootId, { x: -root.w / 2, y: -root.h / 2 })
    const centerOf = new Map()
    centerOf.set(rootId, { cx: 0, cy: 0 })
    const radii = [0]
    for (let d = 1; d < levels.length; d += 1) {
      const ids = (levels[d] || []).slice().sort((a, b) => angle.get(a) - angle.get(b))
      let pairNeed = 0
      if (ids.length > 1) {
        for (let i = 0; i < ids.length; i += 1) {
          const j = (i + 1) % ids.length
          const a = angle.get(ids[i])
          const b = angle.get(ids[j])
          let delta = b - a
          if (delta <= 0) delta += Math.PI * 2
          if (delta < 0.0001) continue
          // 两张卡圆心的连线方向 ≈ 弦的方向（同一环上圆心都在同一半径）
          const chordDir = (a + b) / 2 + Math.PI / 2
          const needHere = (supportHalf(ids[i], chordDir) + supportHalf(ids[j], chordDir) + gap) / (2 * Math.sin(delta / 2))
          if (needHere > pairNeed) pairNeed = needHere
        }
      }
      let prevRad = 0
      for (const id of levels[d - 1] || [rootId]) prevRad = Math.max(prevRad, supportHalf(id, angle.get(id)))
      let thisRad = 0
      for (const id of ids) thisRad = Math.max(thisRad, supportHalf(id, angle.get(id)))
      let radius = Math.max(pairNeed, (radii[d - 1] || 0) + prevRad + thisRad + ringGap)
      // 角度错开时径向半宽不够用：真碰上了就整环往外让，直到和上一环分开
      for (let attempt = 0; attempt < 24; attempt += 1) {
        let hit = false
        for (const id of ids) {
          const s = size(id)
          const a = angle.get(id)
          const cx = Math.cos(a) * radius
          const cy = Math.sin(a) * radius
          for (const pid of levels[d - 1] || [rootId]) {
            const ps = size(pid)
            const pc = centerOf.get(pid)
            if (!pc) continue
            if (Math.abs(cx - pc.cx) < (s.w + ps.w) / 2 - 0.5 && Math.abs(cy - pc.cy) < (s.h + ps.h) / 2 - 0.5) {
              hit = true
              break
            }
          }
          if (hit) break
        }
        if (!hit) break
        radius += 50
      }
      radii[d] = radius
      for (const id of ids) {
        const own = size(id)
        const a = angle.get(id)
        const cx = Math.cos(a) * radius
        const cy = Math.sin(a) * radius
        centerOf.set(id, { cx, cy })
        local.set(id, { x: cx - own.w / 2, y: cy - own.h / 2 })
      }
    }
    let minX = Infinity
    let maxX = -Infinity
    for (const [id, p] of local) {
      const s = size(id)
      if (p.x < minX) minX = p.x
      if (p.x + s.w > maxX) maxX = p.x + s.w
      taken.add(id)
    }
    if (!Number.isFinite(minX)) {
      minX = 0
      maxX = 0
    }
    const shift = cursorX - minX
    for (const [id, p] of local) pos.set(id, { x: p.x + shift, y: p.y })
    cursorX += (maxX - minX) + groupGap
  }
  return pos
}

/** 整块平移到 (0,0) 起、取整：同一个样式重复套用结果稳定（不会一次比一次漂）。 */
function normalize(pos) {
  let minX = Infinity
  let minY = Infinity
  for (const p of pos.values()) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return pos
  for (const [id, p] of pos) pos.set(id, { x: Math.round(p.x - minX), y: Math.round(p.y - minY) })
  return pos
}

/**
 * 「收起」藏起来的卡片（只管排版用）。
 *
 * 语义必须和画布完全一致，否则会出现「排版的图里看得见、画布上却看不见」这种错位：
 * 所以和 learn.js 的 learningView 一样只认**主干边**（`childMap` 就是那一份）。
 * 靠「解答」支线挂着的答案卡**不算**题目卡的下级（收起题目卡时答案卡还在画布上），
 * 这里也就不会把它剪掉。
 */
export function hiddenByCollapse(cards, edges) {
  const hidden = new Set()
  const list = cards || []
  if (!list.some((c) => c && c.collapsed)) return hidden
  const kids = childMap(list, edges)
  for (const card of list) {
    if (!card || !card.collapsed) continue
    // 和 learn.js 的 descendantsOf 同一套走法，只是复用一次 childMap（几百张卡时省一半以上时间）
    const seen = new Set()
    const stack = [...(kids.get(card.id) || [])]
    while (stack.length) {
      const id = stack.pop()
      if (seen.has(id)) continue
      seen.add(id)
      hidden.add(id)
      stack.push(...(kids.get(id) || []))
    }
  }
  return hidden
}

/**
 * 给被藏起来的卡补一个「合法坐标」：贴在那张收起卡的右边，竖着排一列。
 *
 * 为什么不能干脆不给坐标：撤销一步、或把「只看路径」关掉之后它们会重新显示，
 * 那时按旧位置出现可能和别人叠在一起。贴着收起卡摆是最不容易出事的落点，
 * 而且它们本来就看不见，排得密一点无所谓。展开后会重排，这一列随即作废。
 */
function parkHidden(allCards, edges, hidden, pos, size, looseFallback = true) {
  const parentOf = new Map()
  for (const e of edges || []) {
    if (!e || !isTrunkEdge(e) || e.from === e.to) continue
    if (!parentOf.has(e.to)) parentOf.set(e.to, e.from)
  }
  // 往上找最近的、自己没被藏起来的祖先（可能就是那张收起卡；嵌套收起会连着往上走）
  const anchorOf = (id) => {
    const seen = new Set([id])
    let cur = parentOf.get(id)
    while (cur && hidden.has(cur)) {
      if (seen.has(cur)) return null
      seen.add(cur)
      cur = parentOf.get(cur)
    }
    return cur && pos.has(cur) ? cur : null
  }
  let minX = Infinity
  let maxY = -Infinity
  for (const p of pos.values()) {
    if (p.x < minX) minX = p.x
    if (p.y > maxY) maxY = p.y
  }
  if (!Number.isFinite(minX)) minX = 0
  if (!Number.isFinite(maxY)) maxY = 0
  const slots = new Map()
  let loose = 0
  for (const card of allCards) {
    if (!hidden.has(card.id) || pos.has(card.id)) continue
    const own = size(card.id)
    const anchorId = anchorOf(card.id)
    if (!anchorId) {
      // 只排一部分树时（looseFallback=false）别的树没参与排版：它们的隐藏卡不能按
      // 「整张图下面」甩出去，原样留在文件里存的位置上就行（看不见，展开会重排）。
      if (!looseFallback) continue
      // 找不到可见的祖先（环、断边）：整批甩到整张图下面，别叠在可见的卡上
      pos.set(card.id, { x: minX, y: maxY + 200 + loose * (own.h + 16) })
      loose += 1
      continue
    }
    const a = pos.get(anchorId)
    const at = slots.get(anchorId) || 0
    slots.set(anchorId, at + own.h + 16)
    pos.set(card.id, { x: a.x + size(anchorId).w + 160, y: a.y + at })
  }
}

/**
 * 把图切成「一棵一棵的树」：根 + 从根走得到的全部后代（含支线挂上来的那些）。
 * 环上走不到根的卡（互相当父子）从它自己起算一丛，至少保证每张卡都有坐标。
 */
function splitTrees(shown, idx) {
  const seen = new Set()
  const trees = []
  const collect = (start) => {
    const ids = []
    const stack = [start]
    while (stack.length) {
      const id = stack.pop()
      if (seen.has(id)) continue
      seen.add(id)
      ids.push(id)
      for (const k of idx.childOf(id)) if (!seen.has(k)) stack.push(k)
    }
    return ids
  }
  for (const root of idx.roots) if (!seen.has(root)) trees.push({ rootId: root, ids: collect(root) })
  for (const card of shown) if (!seen.has(card.id)) trees.push({ rootId: card.id, ids: collect(card.id) })
  return trees
}

/**
 * 一棵树单独排：`idx` 里的父子关系是整张图的，但只从这棵树的根往下走，
 * 所以出来的一定是它自己的坐标，互不相干的树不会互相撑开。
 */
function layoutOne(styleId, tree, idx, size) {
  const cards = tree.ids.map((cid) => idx.byId.get(cid))
  const localIdx = {
    byId: new Map(cards.map((card) => [card.id, card])),
    childOf: idx.childOf,
    roots: [tree.rootId],
  }
  if (styleId === 'mindmap') return layoutMindmap(cards, localIdx, size)
  if (styleId === 'down') return layoutDownward(cards, localIdx, size, { gapX: 40, rowGap: 96, rootGap: 130 })
  if (styleId === 'split') return layoutSplit(cards, localIdx, size)
  if (styleId === 'radial') return layoutRadial(cards, localIdx, size)
  return layoutColumns(cards, localIdx, size, { gapX: 220, rowGap: 28 })
}

/**
 * 一棵树在 pos 里的包围盒（没有坐标就当没有）。
 */
function treeBox(ids, pos, size) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const id of ids) {
    const p = pos.get(id)
    if (!p) continue
    const s = size(id)
    if (p.x < x0) x0 = p.x
    if (p.y < y0) y0 = p.y
    if (p.x + s.w > x1) x1 = p.x + s.w
    if (p.y + s.h > y1) y1 = p.y + s.h
  }
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * 两棵树之间「压得最深的那一对卡」在两根轴上各要推开多少；没有真正压上的卡就返回 null。
 * 用卡片级而不是包围盒级：两棵都是 L 形、包围盒重叠但卡片让得开时，一动不动。
 */
function cardClash(a, b, pos, size) {
  let needX = 0
  let needY = 0
  for (const ia of a.ids) {
    const pa = pos.get(ia)
    if (!pa) continue
    const sa = size(ia)
    for (const ib of b.ids) {
      const pb = pos.get(ib)
      if (!pb) continue
      const sb = size(ib)
      const ox = Math.min(pa.x + sa.w, pb.x + sb.w) - Math.max(pa.x, pb.x)
      if (ox <= 0) continue
      const oy = Math.min(pa.y + sa.h, pb.y + sb.h) - Math.max(pa.y, pb.y)
      if (oy <= 0) continue
      if (ox > needX) needX = ox
      if (oy > needY) needY = oy
    }
  }
  return needX > 0 ? { x: needX, y: needY } : null
}

/** 整棵树平移：只改这批卡的坐标，不碰别的树。 */
function shiftTree(tree, pos, dx, dy) {
  if (!dx && !dy) return
  for (const cardId of tree.ids) {
    const p = pos.get(cardId)
    if (p) pos.set(cardId, { x: p.x + dx, y: p.y + dy })
  }
}

/**
 * 第一段：对称推。两棵树各让一半（合起来刚好是「叠量 + 间隔」，位移最小），
 * 方向按**排版前**两张根卡谁在谁哪边来定，相对位置不会翻过来。两三棵树的常见情况到这就够了。
 */
function relaxTrees(trees, pos, size, gap, rounds) {
  for (let round = 0; round < rounds; round += 1) {
    let hit = false
    // 每轮重算一次包围盒做预筛：连框都不相交的一对根本不用翻卡片
    const boxes = trees.map((tree) => treeBox(tree.ids, pos, size))
    for (let i = 0; i < trees.length; i += 1) {
      const ba = boxes[i]
      if (!ba) continue
      for (let j = i + 1; j < trees.length; j += 1) {
        const bb = boxes[j]
        if (!bb) continue
        if (ba.x >= bb.x + bb.w || bb.x >= ba.x + ba.w || ba.y >= bb.y + bb.h || bb.y >= ba.y + ba.h) continue
        const clash = cardClash(trees[i], trees[j], pos, size)
        if (!clash) continue
        hit = true
        const totalX = clash.x + gap
        const totalY = clash.y + gap
        if (totalX <= totalY) {
          const dir = trees[i].anchorX <= trees[j].anchorX ? -1 : 1
          shiftTree(trees[i], pos, (dir * totalX) / 2, 0)
          shiftTree(trees[j], pos, (-dir * totalX) / 2, 0)
        } else {
          const dir = trees[i].anchorY <= trees[j].anchorY ? -1 : 1
          shiftTree(trees[i], pos, 0, (dir * totalY) / 2)
          shiftTree(trees[j], pos, 0, (-dir * totalY) / 2)
        }
      }
    }
    if (!hit) return
  }
}

/**
 * 第二段：收尾。几棵树挤成一团时对称推可能推不干净（互相把对方推到第三棵身上），
 * 这里按「原来谁的根更靠上（同高比左右）」的顺序，一棵一棵固定下来：
 * 只动**当前这一棵**，往背离冲突树的方向整段让开；实在让不开就落到已固定的那批下面。
 * 只往一个方向动 + 有兜底 = 一定收敛，重排不会来回摆。
 */
function settleTrees(trees, pos, size, gap) {
  const order = trees
    .map((tree, index) => ({ index, y: tree.anchorY, x: tree.anchorX }))
    .sort((a, b) => a.y - b.y || a.x - b.x || a.index - b.index)
  const fixed = []
  for (const { index } of order) {
    const tree = trees[index]
    let ok = false
    for (let iter = 0; iter < 30; iter += 1) {
      let clashAt = -1
      let clash = null
      for (const at of fixed) {
        const c = cardClash(tree, trees[at], pos, size)
        if (c) {
          clashAt = at
          clash = c
          break
        }
      }
      if (!clash) {
        ok = true
        break
      }
      const other = trees[clashAt]
      const totalX = clash.x + gap
      const totalY = clash.y + gap
      if (totalX <= totalY) {
        const dir = tree.anchorX <= other.anchorX ? -1 : 1
        shiftTree(tree, pos, dir * totalX, 0)
      } else {
        const dir = tree.anchorY <= other.anchorY ? -1 : 1
        shiftTree(tree, pos, 0, dir * totalY)
      }
    }
    if (!ok) {
      // 兜底：被几棵树夹在中间怎么让都还压着 → 整棵落到已固定的那批下面
      const box = treeBox(tree.ids, pos, size)
      let bottom = -Infinity
      for (const at of fixed) {
        const b = treeBox(trees[at].ids, pos, size)
        if (b) bottom = Math.max(bottom, b.y + b.h)
      }
      if (box && Number.isFinite(bottom)) shiftTree(tree, pos, 0, bottom + gap - box.y)
    }
    fixed.push(index)
  }
}

/**
 * 两棵树分开之后至少留多宽的缝（**世界坐标**，不是屏幕像素）。
 * 嫌两棵树挨得太近 / 离得太远，只调这一个数：对称推和收尾都用它。
 */
const TREE_GAP = 120

/**
 * 树与树压到一起时把**整棵树**挪开：只平移，不拆树、不改树里的排法。
 * 两段式：先对称推（位移小、相对位置不变），再按顺序收尾（保证分得开、不来回摆）。
 */
function separateTrees(trees, pos, size) {
  if (trees.length < 2) return
  relaxTrees(trees, pos, size, TREE_GAP, 8)
  settleTrees(trees, pos, size, TREE_GAP)
}

/**
 * 只排一部分树时：把这批树整块摆到**其余内容**的右边（`down` 样式摆到下面）。
 *
 * 和 host 端 `treePlace.js` 是同一套规则（右边缘 / 下边缘贴住已有区域 + 120 的缝，
 * 上对齐 / 左对齐），区别是这里拿到的是**实测尺寸**，所以不会像估算那样留一块空白
 * 或者排完又压上。只平移这批树，旧卡一个字节不动。
 *
 * @param {Array} picked 这次要排的树（`{ids}`，`splitTrees` 的产物）
 * @param {Map} pos     这批树的新坐标（就地平移）
 * @param {Map} byId    参与排版的卡片（用来算「其余内容」的包围盒）
 */
function placeTreesAfter(picked, pos, byId, size, styleId, gap) {
  if (!picked.length) return
  const pickedIds = new Set()
  for (const tree of picked) for (const cardId of tree.ids) pickedIds.add(cardId)

  let region = null
  for (const [cardId, card] of byId) {
    if (pickedIds.has(cardId)) continue
    const x = Number(card.x)
    const y = Number(card.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const s = size(cardId)
    if (!region) {
      region = { x0: x, y0: y, x1: x + s.w, y1: y + s.h }
      continue
    }
    if (x < region.x0) region.x0 = x
    if (y < region.y0) region.y0 = y
    if (x + s.w > region.x1) region.x1 = x + s.w
    if (y + s.h > region.y1) region.y1 = y + s.h
  }

  const down = String(styleId || '') === 'down'
  for (const tree of picked) {
    const box = treeBox(tree.ids, pos, size)
    if (!box) continue
    if (!region) {
      // 画布上还没有别的东西（AI 从零建图）：就按它自己排出来的位置放着
      region = { x0: box.x, y0: box.y, x1: box.x + box.w, y1: box.y + box.h }
      continue
    }
    const dx = down ? region.x0 - box.x : region.x1 + gap - box.x
    const dy = down ? region.y1 + gap - box.y : region.y0 - box.y
    if (dx || dy) shiftTree(tree, pos, dx, dy)
    const x0 = box.x + dx
    const y0 = box.y + dy
    const x1 = x0 + box.w
    const y1 = y0 + box.h
    region = {
      x0: Math.min(region.x0, x0),
      y0: Math.min(region.y0, y0),
      x1: Math.max(region.x1, x1),
      y1: Math.max(region.y1, y1),
    }
  }
}

/**
 * 按样式算整张图的新坐标。
 *
 * **每棵树各排各的**：算完把根卡摆回它原来那个点（左上的整体平移由最后的 normalize 收尾）。
 * 以前是把所有根按顺序自上而下堆一遍——一张画布上摆了几棵树，重排就把它们重新堆成一列，
 * 用户手摆的相对位置全没了。排完如果有树互相压上了，再由 separateTrees 整块推开。
 *
 * @param {string} style LAYOUT_STYLES 里的 id
 * @param {Array} cards
 * @param {Array} edges
 * @param {Map} sizes 实测尺寸（Canvas 量完回传的那份）
 * @param {Object} [options] `{ hidden, onlyTreeOf }`
 *   `hidden` 可显式指定「不参与排版」的卡片集合（默认按 card.collapsed 现算；
 *   调它可以一次传进画布已经算好的可见集合）。
 *   `onlyTreeOf` 给一批卡片 id：把这批卡从整张图里拎出来当独立的树排，排完整块摆到其余内容
 *   的右边（`down` 样式下面是下面），其余卡片一个字节不动。AI 另开一棵新树时走这条。
 * @returns {Map<string, {x:number, y:number}>}
 */
export function layoutCards(style, cards, edges, sizes, options) {
  const list = cards || []
  if (!list.length) return new Map()
  const hidden = options && options.hidden instanceof Set ? options.hidden : hiddenByCollapse(list, edges)
  // 收起的子树整棵从树里摘掉：后面五种样式全都只看「看得见的那棵树」，
  // 于是不占位、不撑宽、不拉长，一行代码也不用各改一遍。
  const shown = hidden.size ? list.filter((card) => !hidden.has(card.id)) : list
  const idx = indexTree(shown, edges)
  const size = sizeReader(idx.byId, sizes)
  const id = isLayoutStyle(style) ? style : DEFAULT_LAYOUT_STYLE
  const pos = new Map()
  const trees = splitTrees(shown, idx)
  // 只排一部分树（AI 另开了一棵新树）：把这批卡从整张图里拎出来，当独立的树各排各的。
  // 连到旧卡的支线只影响走线、不参与这里的定位——旧卡必须一个字节都不动。
  const only = options && options.onlyTreeOf instanceof Set && options.onlyTreeOf.size ? options.onlyTreeOf : null
  if (only) {
    const scopeCards = shown.filter((card) => only.has(card.id))
    if (!scopeCards.length) return pos
    const scopeEdges = (edges || []).filter((edge) => edge && only.has(edge.from) && only.has(edge.to))
    const scopeIdx = indexTree(scopeCards, scopeEdges)
    const scopeTrees = splitTrees(scopeCards, scopeIdx)
    for (const tree of scopeTrees) {
      const local = layoutOne(id, tree, scopeIdx, size)
      const anchorCard = idx.byId.get(tree.rootId)
      const x = Number(anchorCard && anchorCard.x) || 0
      const y = Number(anchorCard && anchorCard.y) || 0
      const rootPos = local.get(tree.rootId) || { x: 0, y: 0 }
      for (const [cardId, p] of local) {
        pos.set(cardId, { x: p.x + (x - rootPos.x), y: p.y + (y - rootPos.y) })
      }
    }
    // 根卡先钉在它原来的位置，排完把这批树整体摆到其余内容的右边 / 下面。
    // 不 normalize（那会把整批挪到 0,0，和已有内容的相对位置就没了）。
    placeTreesAfter(scopeTrees, pos, idx.byId, size, id, TREE_GAP)
    // 藏起来的卡只补这批树自己的：别的树没参与排版，不能拿它们的卡当锚点。
    if (hidden.size) {
      const all = new Map(list.map((card) => [card.id, card]))
      parkHidden(list, edges, hidden, pos, sizeReader(all, sizes), false)
    }
    return pos
  }
  for (const tree of trees) {
    const local = layoutOne(id, tree, idx, size)
    const anchorCard = idx.byId.get(tree.rootId)
    const x = Number(anchorCard && anchorCard.x) || 0
    const y = Number(anchorCard && anchorCard.y) || 0
    // 记下「排版前根卡在哪」：后面分开压在一起的树时，按这个判断原来谁在谁哪边
    tree.anchorX = x
    tree.anchorY = y
    const rootPos = local.get(tree.rootId) || { x: 0, y: 0 }
    for (const [cardId, p] of local) {
      pos.set(cardId, { x: p.x + (x - rootPos.x), y: p.y + (y - rootPos.y) })
    }
  }
  // 树与树互相压到了：整块推开（根卡跟着走，下次重排就按新位置算，不会来回摆）
  if (trees.length > 1) separateTrees(trees, pos, size)
  // 藏起来的那批：不占位，但还是得有个落点（见 parkHidden 的注释）。
  // 它们没被画布量过（不可见就没有节点），所以尺寸走「全部卡片」这份表 —— 量不到就退回
  // 文件里存着的 w/h（cardRect 本来就这么兜底）。
  if (hidden.size) parkHidden(list, edges, hidden, pos, sizeReader(new Map(list.map((card) => [card.id, card])), sizes))
  return normalize(pos)
}


