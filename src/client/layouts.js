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
 * 纯函数：只读 cards / edges / 实测尺寸，不改文档。返回 Map<cardId, {x, y}>。
 */
import { cardRect } from './geo.js'
import { isTrunkEdge } from './edges.js'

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
 * 一个例外，只管**排版**：只靠「解答」支线挂在题目卡上的答案卡没有主干父卡，
 * 照主干排会被当成第二个根、甩到整张图下面。这里让它借题目卡的位置占一格，
 * 画线仍然只画那条解答支线（edges 一个字节都没改，走线还是 geo 按矩形算）。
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
 * 按样式算整张图的新坐标。
 * @param {string} style LAYOUT_STYLES 里的 id
 * @param {Array} cards
 * @param {Array} edges
 * @param {Map} sizes 实测尺寸（Canvas 量完回传的那份）
 * @returns {Map<string, {x:number, y:number}>}
 */
export function layoutCards(style, cards, edges, sizes) {
  const list = cards || []
  if (!list.length) return new Map()
  const idx = indexTree(list, edges)
  const size = sizeReader(idx.byId, sizes)
  const id = isLayoutStyle(style) ? style : DEFAULT_LAYOUT_STYLE
  let pos
  if (id === 'mindmap') pos = layoutMindmap(list, idx, size)
  else if (id === 'down') pos = layoutDownward(list, idx, size, { gapX: 40, rowGap: 96, rootGap: 130 })
  else if (id === 'split') pos = layoutSplit(list, idx, size)
  else if (id === 'radial') pos = layoutRadial(list, idx, size)
  else pos = layoutColumns(list, idx, size, { gapX: 220, rowGap: 28 })
  return normalize(pos)
}
