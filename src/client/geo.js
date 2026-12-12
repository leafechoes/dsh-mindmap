/** 几何：卡片矩形、连线路径（正交 + 贝塞尔）、树形自动布局。 */

import { isTrunkEdge } from './edges.js'

export function cardRect(card, size) {
  const w = Math.max(60, Number(size?.w ?? card.w ?? 240))
  const h = Math.max(28, Number(size?.h ?? card.h ?? 48))
  return { x: Number(card.x) || 0, y: Number(card.y) || 0, w, h }
}

export function center(rect) {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

export function nearestAnchor(rect, point) {
  const c = center(rect)
  const dx = point.x - c.x
  const dy = point.y - c.y
  if (Math.abs(dx) * rect.h > Math.abs(dy) * rect.w) {
    return dx >= 0 ? { x: rect.x + rect.w, y: c.y, side: 'right' } : { x: rect.x, y: c.y, side: 'left' }
  }
  return dy >= 0 ? { x: c.x, y: rect.y + rect.h, side: 'bottom' } : { x: c.x, y: rect.y, side: 'top' }
}

function orthPath(x1, y1, x2, y2, midX) {
  const r = 10
  const dy = Math.abs(y2 - y1)
  if (dy < 2) return 'M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2
  const dirX = Math.sign(midX - x1) || 1
  const dirY = Math.sign(y2 - y1) || 1
  const corner = Math.min(r, Math.abs(midX - x1) / 2, dy / 2)
  const ax = midX - dirX * corner
  const bx = midX + dirX * corner
  const ay = y1 + dirY * corner
  const by = y2 - dirY * corner
  return (
    'M ' + x1 + ' ' + y1 +
    ' L ' + ax + ' ' + y1 +
    ' Q ' + midX + ' ' + y1 + ' ' + midX + ' ' + ay +
    ' L ' + midX + ' ' + by +
    ' Q ' + midX + ' ' + y2 + ' ' + bx + ' ' + y2 +
    ' L ' + x2 + ' ' + y2
  )
}

function verticalHits(rects, x, y1, y2) {
  const lo = Math.min(y1, y2)
  const hi = Math.max(y1, y2)
  return rects.some((r) => x > r.x - 6 && x < r.x + r.w + 6 && hi > r.y + 2 && lo < r.y + r.h - 2)
}

/** 向下折线：父卡底 → 横向母线 → 子卡顶（向下分层）。 */
function downBusPath(x1, y1, x2, y2, busY) {
  const dx = x2 - x1
  const pts = resample([{ x: x1, y: y1 }, { x: x1, y: busY }, { x: x2, y: busY }, { x: x2, y: y2 }], 36)
  if (Math.abs(dx) < 2) {
    return { d: 'M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2, lx: x1, ly: (y1 + y2) / 2, pts }
  }
  const dir = Math.sign(dx) || 1
  const r = Math.max(2, Math.min(8, (busY - y1) / 2, (y2 - busY) / 2, Math.abs(dx) / 2))
  const d =
    'M ' + x1 + ' ' + y1 +
    ' L ' + x1 + ' ' + (busY - r) +
    ' Q ' + x1 + ' ' + busY + ' ' + (x1 + dir * r) + ' ' + busY +
    ' L ' + (x2 - dir * r) + ' ' + busY +
    ' Q ' + x2 + ' ' + busY + ' ' + x2 + ' ' + (busY + r) +
    ' L ' + x2 + ' ' + y2
  return { d, lx: (x1 + x2) / 2, ly: busY, pts }
}

function sampleCubic(p0, c1, c2, p1, steps) {
  const out = []
  const n = Math.max(2, Math.round(steps) || 24)
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    const a = u * u * u
    const b = 3 * u * u * t
    const c = 3 * u * t * t
    const d = t * t * t
    out.push({ x: a * p0.x + b * c1.x + c * c2.x + d * p1.x, y: a * p0.y + b * c1.y + c * c2.y + d * p1.y })
  }
  return out
}

/**
 * 折线按弧长均匀重采样。
 * 连线标注的落点要在「可见的那一段」上找，所以几何里顺便带一条等距折线
 * （`edgeGeometry().pts`），标点就在这条折线上挑，不用再拆 SVG path。
 */
function resample(points, steps) {
  if (!points || points.length < 2) return points ? points.slice() : []
  const n = Math.max(2, Math.round(steps) || 24)
  const lens = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    lens.push(d)
    total += d
  }
  if (total < 0.5) return [points[0], points[points.length - 1]]
  const out = [{ x: points[0].x, y: points[0].y }]
  let seg = 0
  let walked = 0
  for (let k = 1; k < n; k++) {
    const target = (total * k) / n
    while (seg < lens.length - 1 && walked + lens[seg] < target) {
      walked += lens[seg]
      seg++
    }
    const t = lens[seg] > 0 ? (target - walked) / lens[seg] : 0
    const a = points[seg]
    const b = points[seg + 1]
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  }
  out.push({ x: points[points.length - 1].x, y: points[points.length - 1].y })
  return out
}

/**
 * 连线几何。
 * @param mode 'tree' 主干（正交，纵向/横向通道）| 'curve' 支线（虚线/实线贝塞尔；老值 'related' 等价）
 *             | 'fan' 向右 / 左右发散的主干（从父卡左/右缘扇形弯出去）
 *             | 'fanV' 向下 / 上下发散的主干（从父卡上/下缘扇形弯出去）
 *             | 'org' 向下分层的主干（同层共用横向母线）
 * @returns {{ d: string, lx: number, ly: number, pts: {x:number,y:number}[] }}
 *   pts 是沿路径等距采样的一串点（含两端），给箭头与「可见段上的标注」用。
 */
export function edgeGeometry(fromRect, toRect, mode, obstacles) {
  const others = (obstacles || []).filter((r) => r !== fromRect && r !== toRect)
  const cf = center(fromRect)
  const ct = center(toRect)

  if (mode === 'fan' || mode === 'fanV' || mode === 'related' || mode === 'curve') {
    let a
    let b
    let c1
    let c2
    if (mode === 'fan' || mode === 'fanV') {
      const vertical = mode === 'fanV'
      const forward = vertical ? ct.y >= cf.y : ct.x >= cf.x
      a = vertical
        ? { x: cf.x, y: forward ? fromRect.y + fromRect.h : fromRect.y }
        : { x: forward ? fromRect.x + fromRect.w : fromRect.x, y: cf.y }
      b = vertical
        ? { x: ct.x, y: forward ? toRect.y : toRect.y + toRect.h }
        : { x: forward ? toRect.x : toRect.x + toRect.w, y: ct.y }
      const delta = vertical ? b.y - a.y : b.x - a.x
      const k = clamp(Math.abs(delta) * 0.55, 36, 180)
      c1 = vertical ? { x: a.x, y: a.y + (forward ? k : -k) } : { x: a.x + (forward ? k : -k), y: a.y }
      c2 = vertical ? { x: b.x, y: b.y - (forward ? k : -k) } : { x: b.x - (forward ? k : -k), y: b.y }
    } else {
      a = nearestAnchor(fromRect, ct)
      b = nearestAnchor(toRect, cf)
      const dx = b.x - a.x
      const k = clamp(Math.abs(dx) * 0.55, 36, 180)
      c1 = { x: a.x + (dx >= 0 ? k : -k), y: a.y }
      c2 = { x: b.x - (dx >= 0 ? k : -k), y: b.y }
    }
    const d = 'M ' + a.x + ' ' + a.y + ' C ' + c1.x + ' ' + c1.y + ', ' + c2.x + ' ' + c2.y + ', ' + b.x + ' ' + b.y
    const lx = (a.x + 3 * c1.x + 3 * c2.x + b.x) / 8
    const ly = (a.y + 3 * c1.y + 3 * c2.y + b.y) / 8
    return { d, lx, ly, pts: resample(sampleCubic(a, c1, c2, b, 48), 36) }
  }

  const ca = cf
  const cb = ct

  if (mode === 'org') {
    const x1 = ca.x
    const y1 = fromRect.y + fromRect.h
    const x2 = cb.x
    const y2 = toRect.y
    // 子卡被拖到父卡上方时没有「向下的通道」，退回下面那套普通正交走线
    if (y2 - y1 > 12) {
      const gap = y2 - y1
      return downBusPath(x1, y1, x2, y2, y2 - Math.max(10, Math.min(30, gap / 2)))
    }
  }

  // 上下叠放（水平方向大量重叠）时走纵向通道：从底边出、顶边进
  const overlapX = Math.min(fromRect.x + fromRect.w, toRect.x + toRect.w) - Math.max(fromRect.x, toRect.x)
  if (overlapX > 36 && Math.abs(cb.y - ca.y) > 36) {
    const downward = cb.y > ca.y
    const x1 = Math.max(fromRect.x + 10, Math.min(fromRect.x + fromRect.w - 10, cb.x))
    const x2 = Math.max(toRect.x + 10, Math.min(toRect.x + toRect.w - 10, ca.x))
    const y1 = downward ? fromRect.y + fromRect.h : fromRect.y
    const y2 = downward ? toRect.y : toRect.y + toRect.h
    const midY = (y1 + y2) / 2
    const dir = Math.sign(x2 - x1) || 1
    const r = Math.min(10, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2)
    const d =
      Math.abs(x2 - x1) < 2
        ? 'M ' + x1 + ' ' + y1 + ' L ' + x1 + ' ' + y2
        : 'M ' + x1 + ' ' + y1 +
          ' L ' + x1 + ' ' + (midY - r * (downward ? 1 : -1)) +
          ' Q ' + x1 + ' ' + midY + ' ' + (x1 + dir * r) + ' ' + midY +
          ' L ' + (x2 - dir * r) + ' ' + midY +
          ' Q ' + x2 + ' ' + midY + ' ' + x2 + ' ' + (midY + r * (downward ? 1 : -1)) +
          ' L ' + x2 + ' ' + y2
    return { d, lx: (x1 + x2) / 2, ly: midY, pts: resample([{ x: x1, y: y1 }, { x: x1, y: midY }, { x: x2, y: midY }, { x: x2, y: y2 }], 36) }
  }

  const rightward = cb.x >= ca.x
  const x1 = rightward ? fromRect.x + fromRect.w : fromRect.x
  const y1 = ca.y
  const x2 = rightward ? toRect.x : toRect.x + toRect.w
  const y2 = cb.y

  let midX = (x1 + x2) / 2
  if ((rightward && midX < x1) || (!rightward && midX > x1)) {
    midX = x1 + (rightward ? 60 : -60)
  }
  // 轻量避让：垂直通道撞到别的卡片就往外挪，最多试 6 次
  for (let i = 0; i < 6 && verticalHits(others, midX, y1, y2); i++) {
    midX += rightward ? 34 : -34
  }
  return {
    d: orthPath(x1, y1, x2, y2, midX),
    lx: midX,
    ly: (y1 + y2) / 2,
    pts: resample([{ x: x1, y: y1 }, { x: midX, y: y1 }, { x: midX, y: y2 }, { x: x2, y: y2 }], 36),
  }
}

/**
 * 树形布局：按 tree 边分层，子节点纵向居中堆叠。
 * @deprecated 界面已改走 layouts.js 的五种排版样式（layoutCards）；这里保留给外部调用与对照，
 *             新代码不要再接它（它只有一个「向右、正交走线」的形状，且没有防环）。
 */
export function layoutTree(cards, edges, sizes, opts = {}) {
  const colGap = opts.colGap || 460
  const rowGap = opts.rowGap || 28
  const byId = new Map(cards.map((c) => [c.id, c]))
  const kids = new Map()
  const hasParent = new Set()
  for (const e of edges || []) {
    if (!isTrunkEdge(e)) continue
    if (!byId.has(e.from) || !byId.has(e.to)) continue
    if (!kids.has(e.from)) kids.set(e.from, [])
    kids.get(e.from).push(e.to)
    hasParent.add(e.to)
  }
  const roots = cards.filter((c) => !hasParent.has(c.id)).map((c) => c.id)
  const size = (id) => cardRect(byId.get(id), sizes?.get(id))
  const h = new Map()
  const visiting = new Set()

  function measure(id) {
    if (h.has(id)) return h.get(id)
    if (visiting.has(id)) return 0
    visiting.add(id)
    const children = (kids.get(id) || []).filter((k) => !visiting.has(k))
    let total = 0
    for (const k of children) total += measure(k) + rowGap
    if (total > 0) total -= rowGap
    const own = size(id).h
    const value = Math.max(own, total)
    h.set(id, value)
    return value
  }

  const pos = new Map()
  function place(id, depth, top) {
    const total = h.get(id) || size(id).h
    const own = size(id)
    pos.set(id, { x: depth * colGap, y: top + (total - own.h) / 2 })
    const children = (kids.get(id) || []).filter((k) => byId.has(k))
    if (!children.length) return
    let childTotal = 0
    for (const k of children) childTotal += (h.get(k) || 0) + rowGap
    childTotal -= rowGap
    let cursor = top + (total - childTotal) / 2
    for (const k of children) {
      place(k, depth + 1, cursor)
      cursor += (h.get(k) || 0) + rowGap
    }
  }

  let cursorY = 0
  for (const root of roots) {
    measure(root)
    place(root, 0, cursorY)
    cursorY += (h.get(root) || 0) + rowGap * 2
  }
  return pos
}

/**
 * 「只看路径」时的临时收拢布局（只算显示位置，不写回卡片）。
 * - column：一根纵队（脉络），按传入顺序从上往下排、水平居中；
 * - rows：一层一行（推导），层内横排、行与行之间留大一点的缝。
 * 整块以「原路径包围盒的中心」为锚，切过去时不会整块跑出视野。
 *
 * @param {string[][]} lanes 分组；column 只用第一组
 * @param {Map<string, {x:number,y:number,w:number,h:number}>} rects 每张卡的原始矩形
 * @returns {Map<string, {x:number,y:number}>}
 */
export function layoutPath(lanes, rects, opts = {}) {
  const mode = opts.mode === 'rows' ? 'rows' : 'column'
  const gapX = Number(opts.gapX) || 56
  const gapY = Number(opts.gapY) || (mode === 'rows' ? 78 : 34)
  const size = (id) => rects.get(id) || { x: 0, y: 0, w: 200, h: 44 }
  const pos = new Map()
  let boxW = 0
  let boxH = 0

  if (mode === 'column') {
    const ids = (lanes[0] || []).filter((id) => rects.has(id))
    let y = 0
    const rows = ids.map((id) => {
      const r = size(id)
      const row = { id, y, w: r.w, h: r.h }
      boxW = Math.max(boxW, r.w)
      y += r.h + gapY
      return row
    })
    for (const row of rows) pos.set(row.id, { x: (boxW - row.w) / 2, y: row.y })
    boxH = Math.max(0, y - (rows.length ? gapY : 0))
  } else {
    const rowWidth = (ids) => ids.reduce((sum, id) => sum + size(id).w, 0) + gapX * Math.max(0, ids.length - 1)
    const widths = lanes.map((ids) => rowWidth(ids.filter((id) => rects.has(id))))
    boxW = Math.max(0, ...widths)
    let y = 0
    for (const ids of lanes) {
      const clean = ids.filter((id) => rects.has(id))
      let x = (boxW - rowWidth(clean)) / 2
      let rowH = 0
      for (const id of clean) {
        const r = size(id)
        pos.set(id, { x, y })
        x += r.w + gapX
        rowH = Math.max(rowH, r.h)
      }
      y += rowH + gapY
      if (clean.length) boxH = y - gapY
    }
  }

  // 平移到「原来那一坨」的中心
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const r of rects.values()) {
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.w)
    y1 = Math.max(y1, r.y + r.h)
  }
  const cx = Number.isFinite(x0) ? (x0 + x1) / 2 : 0
  const cy = Number.isFinite(y0) ? (y0 + y1) / 2 : 0
  const dx = cx - boxW / 2
  const dy = cy - boxH / 2
  const out = new Map()
  for (const [id, p] of pos) out.set(id, { x: Math.round(dx + p.x), y: Math.round(dy + p.y) })
  return out
}

export function bounds(cards, sizes) {
  if (!cards.length) return { x: 0, y: 0, w: 800, h: 600 }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const card of cards) {
    const r = cardRect(card, sizes?.get(card.id))
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.w)
    y1 = Math.max(y1, r.y + r.h)
  }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
}
