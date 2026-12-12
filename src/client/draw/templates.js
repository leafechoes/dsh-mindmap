/**
 * 内置模板 = 「快速画出来的图」，不是纸面骨架。
 *
 * 每个模板就是一组普通元素（线 / 椭圆 / 文字），贴到纸上之后和手画的一模一样：
 * 能选中、拖走、擦掉、撤销。坐标围着原点写，落点由 `placeDelta` 决定（用户点哪贴哪）。
 * 所以想加一个「模板」，就是在这里多写一组元素，不需要新概念。
 */
import { PAPER_W, PAPER_H } from './model.js'

const INK = '#1f2430'
const EDGE = 2.8 // 立体图形的主轮廓
const THIN = 2.2 // 坐标轴
const HIDDEN = 2.4 // 被挡住的虚线

const round = (n) => Math.round(n * 10) / 10

function line(x1, y1, x2, y2, opt = {}) {
  return { type: 'line', x1: round(x1), y1: round(y1), x2: round(x2), y2: round(y2), color: opt.color || INK, width: opt.width || EDGE, dash: Boolean(opt.dash) }
}

function arrow(x1, y1, x2, y2, opt = {}) {
  return { type: 'arrow', x1: round(x1), y1: round(y1), x2: round(x2), y2: round(y2), color: opt.color || INK, width: opt.width || THIN, dash: false }
}

function stroke(points, opt = {}) {
  return {
    type: 'stroke',
    points: points.map(([x, y]) => [round(x), round(y)]),
    color: opt.color || INK,
    width: opt.width || EDGE,
    dash: Boolean(opt.dash),
    alpha: 1,
    sharp: Boolean(opt.sharp),
  }
}

function ellipse(cx, cy, rx, ry, opt = {}) {
  return {
    type: 'ellipse',
    x1: round(cx - rx),
    y1: round(cy - ry),
    x2: round(cx + rx),
    y2: round(cy + ry),
    color: opt.color || INK,
    width: opt.width || EDGE,
    dash: Boolean(opt.dash),
    fill: opt.fill || null,
  }
}

function rect(x, y, w, hgt, opt = {}) {
  return {
    type: 'rect',
    x1: round(x),
    y1: round(y),
    x2: round(x + w),
    y2: round(y + hgt),
    color: opt.color || INK,
    width: opt.width || EDGE,
    dash: Boolean(opt.dash),
    radius: opt.radius || 0,
    fill: opt.fill || null,
  }
}

function text(x, y, value, opt = {}) {
  return { type: 'text', x: round(x), y: round(y), text: value, size: opt.size || 26, color: opt.color || INK, bold: Boolean(opt.bold) }
}

/** 椭圆弧采样成折线（上半/下半、实线/虚线由调用方决定）。 */
function arc(cx, cy, rx, ry, from, to, opt = {}) {
  const steps = opt.steps || 44
  const points = []
  for (let i = 0; i <= steps; i += 1) {
    const t = from + ((to - from) * i) / steps
    points.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)])
  }
  return stroke(points, opt)
}

/** 折线（不闭合）；闭合轮廓用 poly。 */
function path(points, opt = {}) {
  return stroke(points, { ...opt, sharp: true })
}

function poly(points, opt = {}) {
  return stroke([...points, points[0]], { ...opt, sharp: true })
}

/** 小圆点：电子、端点、圆心。用填充椭圆画，不受线宽影响。 */
function dot(cx, cy, r = 5, opt = {}) {
  return ellipse(cx, cy, r, r, { width: 1, fill: opt.color || INK, color: opt.color || INK })
}

/* ---------------------------------------------------------------- 立体图形 */

/**
 * 棱柱/长方体：前面一个矩形，背面一个错开的矩形，四条棱连起来。
 * 被挡住的那条（左下）画虚线。
 */
function prismItems(w, hgt, depthX, depthY) {
  const x0 = -w / 2
  const y0 = -hgt / 2
  const x1 = w / 2
  const y1 = hgt / 2
  const bx0 = x0 + depthX
  const by0 = y0 + depthY
  const bx1 = x1 + depthX
  const by1 = y1 + depthY
  return [
    rect(bx0, by0, w, hgt, { width: EDGE }),
    line(x0, y1, bx0, by1, { width: HIDDEN, dash: true }),
    line(x0, y0, bx0, by0, { width: EDGE }),
    line(x1, y0, bx1, by0, { width: EDGE }),
    line(x1, y1, bx1, by1, { width: EDGE }),
    rect(x0, y0, w, hgt, { width: EDGE }),
  ]
}

function cylinderItems() {
  const rx = 132
  const ry = 40
  const top = -170
  const bottom = 170
  return [
    arc(0, bottom, rx, ry, Math.PI, Math.PI * 2, { width: HIDDEN, dash: true }),
    ellipse(0, top, rx, ry, { width: EDGE }),
    line(-rx, top, -rx, bottom, { width: EDGE }),
    line(rx, top, rx, bottom, { width: EDGE }),
    arc(0, bottom, rx, ry, 0, Math.PI, { width: EDGE }),
  ]
}

function coneItems() {
  const rx = 132
  const ry = 40
  const base = 170
  const apex = -212
  return [
    arc(0, base, rx, ry, Math.PI, Math.PI * 2, { width: HIDDEN, dash: true }),
    arc(0, base, rx, ry, 0, Math.PI, { width: EDGE }),
    line(0, apex, -rx, base, { width: EDGE }),
    line(0, apex, rx, base, { width: EDGE }),
  ]
}

function sphereItems() {
  const r = 152
  return [
    ellipse(0, 0, r, r, { width: EDGE }),
    arc(0, 26, r, 52, Math.PI, Math.PI * 2, { width: HIDDEN, dash: true }),
    arc(0, 26, r, 52, 0, Math.PI, { width: HIDDEN }),
  ]
}

function tetraItems() {
  const s = [0, -198]
  const a = [-152, 122]
  const b = [152, 122]
  const c = [0, 236]
  return [
    line(a[0], a[1], b[0], b[1], { width: HIDDEN, dash: true }),
    line(a[0], a[1], c[0], c[1], { width: EDGE }),
    line(b[0], b[1], c[0], c[1], { width: EDGE }),
    line(s[0], s[1], a[0], a[1], { width: EDGE }),
    line(s[0], s[1], b[0], b[1], { width: EDGE }),
    line(s[0], s[1], c[0], c[1], { width: EDGE }),
  ]
}

function pyramidItems() {
  const s = [8, -208]
  const a = [-160, 118]
  const b = [70, 92]
  const c = [200, 168]
  const d = [-30, 232]
  return [
    line(a[0], a[1], b[0], b[1], { width: HIDDEN, dash: true }),
    line(b[0], b[1], c[0], c[1], { width: EDGE }),
    line(c[0], c[1], d[0], d[1], { width: EDGE }),
    line(d[0], d[1], a[0], a[1], { width: EDGE }),
    line(s[0], s[1], a[0], a[1], { width: EDGE }),
    line(s[0], s[1], b[0], b[1], { width: EDGE }),
    line(s[0], s[1], c[0], c[1], { width: EDGE }),
    line(s[0], s[1], d[0], d[1], { width: EDGE }),
  ]
}

/* ---------------------------------------------------------------- 函数曲线 */

/**
 * 坐标系 + 曲线。`fn` 是数学函数（纸坐标里 y 朝下，画的时候要取负）。
 * 出界/发散的点跳过并断开线段 —— y = 1/x 在 0 附近那一下就是这样分两支的。
 */
function graphItems({ fn, from, to, step = 0.03, sx = 100, sy = 100, clipX = 378, clipY = 278, label, labelAt }) {
  const items = []
  items.push(arrow(-clipX, 0, clipX, 0, { width: THIN }))
  items.push(arrow(0, clipY, 0, -clipY, { width: THIN }))
  // 刻度：每个「1 单位」一格；x 轴刻度跟着横向比例走
  const unitX = sx >= 70 ? 1 : 2
  for (let u = -4; u <= 4; u += unitX) {
    if (!u) continue
    const x = u * sx
    if (Math.abs(x) > clipX - 6) continue
    items.push(line(x, -7, x, 7, { width: 1.8 }))
  }
  for (let v = -3; v <= 3; v += 1) {
    if (!v) continue
    const y = -v * sy
    if (Math.abs(y) > clipY - 6) continue
    items.push(line(-7, y, 7, y, { width: 1.8 }))
  }
  items.push(text(clipX - 34, -34, 'x', { size: 26, bold: true }))
  items.push(text(12, -clipY + 4, 'y', { size: 26, bold: true }))
  items.push(text(-26, 8, 'O', { size: 22 }))

  const segments = []
  let seg = []
  const flush = () => {
    if (seg.length > 1) segments.push(seg)
    seg = []
  }
  for (let x = from; x <= to + 1e-9; x += step) {
    const y = fn(x)
    if (!Number.isFinite(y)) {
      flush()
      continue
    }
    const px = x * sx
    const py = -y * sy
    if (Math.abs(px) > clipX || Math.abs(py) > clipY) {
      flush()
      continue
    }
    if (seg.length) {
      const [lx, ly] = seg[seg.length - 1]
      // 跨度太大 = 中间断开了（渐近线 / 出界），别用一条直线连过去
      if (Math.hypot(px - lx, py - ly) > 140) flush()
    }
    seg.push([px, py])
  }
  flush()
  for (const points of segments) items.push(stroke(points, { width: 3 }))

  if (label) items.push(text(labelAt ? labelAt[0] : clipX * 0.4, labelAt ? labelAt[1] : -clipY * 0.8, label, { size: 27, bold: true }))
  return items
}

/* ---------------------------------------------------------------- 平面几何 */

function numberLineItems() {
  const items = [arrow(-360, 0, 360, 0, { width: 2.4 })]
  for (let i = -3; i <= 3; i += 1) {
    items.push(line(i * 100, -9, i * 100, 9, { width: 1.8 }))
    const label = i === 0 ? 'O' : String(i)
    items.push(text(i * 100 - label.length * 7, 18, label, { size: 24 }))
  }
  return items
}

function planeAxesItems() {
  const items = [arrow(-340, 0, 340, 0, { width: THIN }), arrow(0, 280, 0, -280, { width: THIN })]
  for (const x of [-300, -200, -100, 100, 200, 300]) items.push(line(x, -8, x, 8, { width: 1.8 }))
  for (const y of [-200, -100, 100, 200]) items.push(line(-8, y, 8, y, { width: 1.8 }))
  items.push(text(346, -34, 'x', { size: 26, bold: true }))
  items.push(text(12, -270, 'y', { size: 26, bold: true }))
  items.push(text(-26, 10, 'O', { size: 22 }))
  return items
}

/** 单位圆：半径 OP、角 θ、sin/cos 两条投影线。 */
function unitCircleItems() {
  const r = 170
  const a = (55 * Math.PI) / 180
  const px = r * Math.cos(a)
  const py = -r * Math.sin(a)
  return [
    ellipse(0, 0, r, r, { width: 2.6 }),
    arrow(-235, 0, 235, 0, { width: 2 }),
    arrow(0, 210, 0, -210, { width: 2 }),
    line(0, 0, px, py, { width: 2.6 }),
    line(px, py, px, 0, { width: 2, dash: true }),
    line(px, py, 0, py, { width: 2, dash: true }),
    dot(px, py, 5),
    text(px + 9, py - 22, 'P', { size: 26, bold: true }),
    text(24, -34, 'θ', { size: 26 }),
    text(-26, 8, 'O', { size: 22 }),
    text(r - 4, -26, '1', { size: 22 }),
    text(px + 10, py / 2 - 12, 'sin θ', { size: 24 }),
    text(28, 12, 'cos θ', { size: 24 }),
  ]
}

function triangleAltitudeItems() {
  const a = [-190, 140]
  const b = [190, 140]
  const c = [-40, -150]
  return [
    poly([a, b, c], { width: 2.8 }),
    line(c[0], c[1], c[0], a[1], { width: 2.2, dash: true }),
    line(-22, 140, -22, 122, { width: 1.8 }),
    line(-22, 122, -40, 122, { width: 1.8 }),
    dot(c[0], c[1], 4),
    text(a[0] - 26, a[1] + 10, 'A', { size: 26, bold: true }),
    text(b[0] + 8, b[1] + 10, 'B', { size: 26, bold: true }),
    text(c[0] + 10, c[1] - 34, 'C', { size: 26, bold: true }),
    text(-24, 0, 'h', { size: 24 }),
  ]
}

/** 圆：半径、弦、过 A 的切线。 */
function circleTangentItems() {
  const r = 168
  return [
    ellipse(0, 0, r, r, { width: 2.8 }),
    line(-r, -150, -r, 150, { width: 2.6 }),
    line(0, 0, -r, 0, { width: 2.4 }),
    line(-84, 145.5, 84, 145.5, { width: 2.6 }),
    dot(0, 0, 4),
    dot(-r, 0, 4),
    text(-26, 6, 'O', { size: 22 }),
    text(-190, 8, 'A', { size: 24, bold: true }),
    text(-92, 8, 'r', { size: 24 }),
    text(-14, 110, '弦', { size: 24 }),
    text(-226, -178, '切线', { size: 24 }),
  ]
}

/* ---------------------------------------------------------------- 圆锥曲线 */

function conicEllipseItems() {
  const a = 240
  const b = 150
  const c = Math.sqrt(a * a - b * b)
  return [
    arrow(-300, 0, 300, 0, { width: THIN }),
    arrow(0, 220, 0, -220, { width: THIN }),
    ellipse(0, 0, a, b, { width: 2.8 }),
    dot(c, 0, 4.5),
    dot(-c, 0, 4.5),
    text(c + 8, 8, 'F₂', { size: 24 }),
    text(-c - 40, 8, 'F₁', { size: 24 }),
    text(-24, 8, 'O', { size: 22 }),
  ]
}

function conicHyperbolaItems() {
  const a = 120
  const b = 150
  const tMax = 1.32
  const items = [arrow(-340, 0, 340, 0, { width: THIN }), arrow(0, 290, 0, -290, { width: THIN })]
  items.push(line(-232, -290, 232, 290, { width: 1.8, dash: true }))
  items.push(line(-232, 290, 232, -290, { width: 1.8, dash: true }))
  for (const sign of [1, -1]) {
    const pts = []
    for (let t = -tMax; t <= tMax + 1e-9; t += 0.05) {
      pts.push([sign * a * Math.cosh(t), b * Math.sinh(t)])
    }
    items.push(stroke(pts, { width: 3 }))
  }
  const c = Math.sqrt(a * a + b * b)
  items.push(dot(c, 0, 4), dot(-c, 0, 4))
  items.push(text(c + 8, 8, 'F₂', { size: 24 }), text(-c - 40, 8, 'F₁', { size: 24 }))
  items.push(text(-24, 8, 'O', { size: 22 }))
  return items
}

/* ---------------------------------------------------------------- 微积分 */

function spaceAxesItems() {
  return [
    arrow(0, 100, 310, 100, { width: THIN }),
    arrow(0, 100, -200, -20, { width: THIN }),
    arrow(0, 100, 0, -210, { width: THIN }),
    dot(0, 100, 4),
    text(322, 86, 'x', { size: 26, bold: true }),
    text(-216, -36, 'y', { size: 26, bold: true }),
    text(12, -224, 'z', { size: 26, bold: true }),
    text(-26, 110, 'O', { size: 22 }),
  ]
}

/** 曲线 + 切点 + 切线 / 法线。 */
function tangentNormalItems() {
  const pts = []
  for (let x = -260; x <= 260; x += 8) pts.push([x, (x * x) / 300 - 40])
  const px = 120
  const py = 8
  const len = Math.hypot(1, 0.8)
  const ux = 1 / len
  const uy = -0.8 / len
  const nx = -uy
  const ny = ux
  return [
    stroke(pts, { width: 2.8 }),
    line(px - 190 * ux, py - 190 * uy, px + 190 * ux, py + 190 * uy, { width: 2.2 }),
    line(px - 140 * nx, py - 140 * ny, px + 140 * nx, py + 140 * ny, { width: 2, dash: true }),
    dot(px, py, 5),
    text(px + 8, py - 28, 'P', { size: 24, bold: true }),
    text(px + 160 * ux + 8, py + 160 * uy - 18, '切线', { size: 24 }),
    text(px + 118 * nx + 8, py + 118 * ny - 10, '法线', { size: 24 }),
    text(-300, 146, 'y = f(x)', { size: 24 }),
  ]
}

/** 定积分：曲线、区间 [a, b]、两条竖直虚线。 */
function integralItems() {
  const f = (x) => 180 - (x * x) / 600
  const pts = []
  for (let x = -300; x <= 300; x += 8) pts.push([x, f(x)])
  const a = -180
  const b = 200
  return [
    arrow(-360, 210, 360, 210, { width: THIN }),
    stroke(pts, { width: 2.8 }),
    line(a, 210, a, f(a), { width: 2, dash: true }),
    line(b, 210, b, f(b), { width: 2, dash: true }),
    text(a - 8, 220, 'a', { size: 24 }),
    text(b - 6, 220, 'b', { size: 24 }),
    text(-334, f(-300) - 46, 'y = f(x)', { size: 24 }),
    text(10, 118, 'S', { size: 30, bold: true }),
  ]
}

/** 极坐标：极轴 + 极角 θ + 点 P。 */
function polarAxesItems() {
  const ox = -180
  const oy = 80
  const r = 260
  const a = (38 * Math.PI) / 180
  const px = ox + r * Math.cos(a)
  const py = oy - r * Math.sin(a)
  const arcPts = []
  for (let i = 0; i <= 24; i += 1) {
    const t = (a * i) / 24
    arcPts.push([ox + 70 * Math.cos(t), oy - 70 * Math.sin(t)])
  }
  return [
    arrow(ox - 80, oy, ox + 360, oy, { width: THIN }),
    line(ox, oy, px, py, { width: 2.6 }),
    stroke(arcPts, { width: 2 }),
    dot(px, py, 5),
    dot(ox, oy, 4),
    text(px + 10, py - 22, 'P', { size: 24, bold: true }),
    text(ox + 84, oy - 6, 'θ', { size: 24 }),
    text(ox + 100, oy - 96, 'r', { size: 24 }),
    text(ox - 26, oy + 8, 'O', { size: 22 }),
  ]
}

/* ---------------------------------------------------------------- 线性代数 */

/** 向量加法：a、b、a+b 和平行四边形虚线。 */
function vectorSumItems() {
  const o = [-180, 120]
  const A = [100, 70]
  const B = [-60, -80]
  const C = [220, -130]
  return [
    line(A[0], A[1], C[0], C[1], { width: 2, dash: true }),
    line(B[0], B[1], C[0], C[1], { width: 2, dash: true }),
    arrow(o[0], o[1], A[0], A[1], { width: 2.6 }),
    arrow(o[0], o[1], B[0], B[1], { width: 2.6 }),
    arrow(o[0], o[1], C[0], C[1], { width: 2.8 }),
    dot(o[0], o[1], 4),
    text(-48, 86, 'a', { size: 26, bold: true }),
    text(-138, 0, 'b', { size: 26, bold: true }),
    text(18, -30, 'a+b', { size: 24, bold: true }),
    text(o[0] - 26, o[1] + 8, 'O', { size: 22 }),
  ]
}

/** 2×2 矩阵 / 行列式的方括号 + 写字的虚线格。 */
function matrixItems() {
  return [
    path([[-88, -128], [-124, -128], [-124, 128], [-88, 128]], { width: 2.6 }),
    path([[88, -128], [124, -128], [124, 128], [88, 128]], { width: 2.6 }),
    line(0, -128, 0, 128, { width: 1.6, dash: true }),
    line(-124, 0, 124, 0, { width: 1.6, dash: true }),
  ]
}

/* ---------------------------------------------------------------- 概率统计 */

/** 两级概率树：第一层 p / 1−p，第二层 q / 1−q。 */
function probTreeItems() {
  const root = [0, -180]
  const l1 = [[-150, 20], [150, 20]]
  const l2 = [[-232, 205], [-78, 205], [78, 205], [232, 205]]
  const items = []
  for (const n of l1) items.push(line(root[0], root[1], n[0], n[1], { width: 2.2 }))
  for (const n of l2) {
    const parent = n[0] < 0 ? l1[0] : l1[1]
    items.push(line(parent[0], parent[1], n[0], n[1], { width: 2.2 }))
  }
  for (const n of [root, ...l1, ...l2]) items.push(dot(n[0], n[1], 6))
  items.push(text(-30, -212, '开始', { size: 24 }))
  items.push(text(-98, -98, 'p', { size: 24 }))
  items.push(text(58, -98, '1−p', { size: 24 }))
  items.push(text(-218, 106, 'q', { size: 24 }))
  items.push(text(-138, 106, '1−q', { size: 24 }))
  items.push(text(92, 106, 'q', { size: 24 }))
  items.push(text(190, 106, '1−q', { size: 24 }))
  return items
}

function vennItems() {
  return [
    rect(-330, -215, 660, 430, { width: 2.2, dash: true }),
    ellipse(-85, 0, 150, 150, { width: 2.8 }),
    ellipse(85, 0, 150, 150, { width: 2.8 }),
    text(-318, -202, 'Ω', { size: 26, bold: true }),
    text(-218, -12, 'A', { size: 34, bold: true }),
    text(202, -12, 'B', { size: 34, bold: true }),
    text(-36, 2, 'A∩B', { size: 22, bold: true }),
  ]
}

/** 正态分布：钟形曲线 + μ、μ±σ。 */
function normalCurveItems() {
  const sigma = 105
  const pts = []
  for (let x = -350; x <= 350; x += 5) {
    pts.push([x, 210 - 215 * Math.exp(-(x * x) / (2 * sigma * sigma))])
  }
  return [
    arrow(-360, 210, 360, 210, { width: THIN }),
    stroke(pts, { width: 3 }),
    line(0, 210, 0, -6, { width: 2, dash: true }),
    line(-sigma, 210, -sigma, 80, { width: 2, dash: true }),
    line(sigma, 210, sigma, 80, { width: 2, dash: true }),
    text(-8, 218, 'μ', { size: 24 }),
    text(-sigma - 24, 218, 'μ−σ', { size: 22 }),
    text(sigma - 10, 218, 'μ+σ', { size: 22 }),
    text(42, 58, '68.3%', { size: 22 }),
  ]
}

/* ---------------------------------------------------------------- 物理 */

/** 斜面受力分析：斜面、物块、G / N / f。 */
function inclineItems() {
  const A = [-300, 160]
  const B = [300, 160]
  const C = [300, -80]
  const dx = C[0] - A[0]
  const dy = C[1] - A[1]
  const len = Math.hypot(dx, dy)
  const ux = dx / len
  const uy = dy / len
  const nx = uy
  const ny = -ux
  const M = [30, 28]
  const center = [M[0] + 32 * nx, M[1] + 32 * ny]
  const half = 40
  const depth = 30
  const corners = [
    [center[0] + half * ux + depth * nx, center[1] + half * uy + depth * ny],
    [center[0] + half * ux - depth * nx, center[1] + half * uy - depth * ny],
    [center[0] - half * ux - depth * nx, center[1] - half * uy - depth * ny],
    [center[0] - half * ux + depth * nx, center[1] - half * uy + depth * ny],
  ]
  const angle = Math.atan2(dy, dx)
  const arcPts = []
  for (let i = 0; i <= 16; i += 1) {
    const t = (angle * i) / 16
    arcPts.push([A[0] + 72 * Math.cos(t), A[1] + 72 * Math.sin(t)])
  }
  return [
    poly([A, B, C], { width: 2.8 }),
    poly(corners, { width: 2.8 }),
    stroke(arcPts, { width: 2 }),
    arrow(center[0], center[1], center[0], center[1] + 130, { width: 2.4 }),
    arrow(center[0], center[1], center[0] + 140 * nx, center[1] + 140 * ny, { width: 2.4 }),
    arrow(center[0], center[1], center[0] - 110 * ux, center[1] - 110 * uy, { width: 2.4 }),
    text(center[0] + 10, center[1] + 84, 'G', { size: 24, bold: true }),
    text(center[0] + 140 * nx - 14, center[1] + 140 * ny - 32, 'N', { size: 24, bold: true }),
    text(center[0] - 110 * ux - 28, center[1] - 110 * uy - 8, 'f', { size: 24, bold: true }),
    text(A[0] + 96, A[1] - 46, 'θ', { size: 24 }),
  ]
}

function leverItems() {
  const y = -40
  return [
    line(-300, y, 300, y, { width: 3.4 }),
    poly([[-55, 60], [55, 60], [0, y]], { width: 2.6 }),
    dot(0, y, 5),
    arrow(-250, y, -250, 100, { width: 2.6 }),
    arrow(250, y, 250, 130, { width: 2.6 }),
    line(-250, 152, 0, 152, { width: 1.8, dash: true }),
    line(0, 152, 250, 152, { width: 1.8, dash: true }),
    line(-250, 142, -250, 162, { width: 1.8 }),
    line(250, 142, 250, 162, { width: 1.8 }),
    text(-274, 110, 'F₁', { size: 24 }),
    text(260, 140, 'F₂', { size: 24 }),
    text(-134, 158, 'l₁', { size: 22 }),
    text(118, 158, 'l₂', { size: 22 }),
    text(-26, 62, 'O', { size: 22 }),
  ]
}

/** 定滑轮：天花板、吊杆、滑轮、绳、重物和拉力。 */
function pulleyItems() {
  const items = [
    line(-170, -195, 170, -195, { width: 2.6 }),
    line(0, -195, 0, -95, { width: 2.4 }),
    ellipse(0, -95, 55, 55, { width: 2.8 }),
    dot(0, -95, 4),
    line(-55, -95, -55, 120, { width: 2.2 }),
    line(55, -95, 55, 150, { width: 2.2 }),
    arc(0, -95, 55, 55, Math.PI, Math.PI * 2, { width: 2.2 }),
    rect(-95, 120, 80, 80, { width: 2.6 }),
    text(-88, 140, 'G', { size: 24, bold: true }),
    arrow(55, 108, 55, 178, { width: 2.4 }),
    text(68, 152, 'F', { size: 24, bold: true }),
  ]
  for (let x = -160; x <= 160; x += 40) items.push(line(x, -195, x - 14, -209, { width: 1.5 }))
  return items
}

/** 凸透镜成像：主轴、透镜、焦点、物、两条特殊光线、像。 */
function lensItems() {
  return [
    arrow(-400, 0, 400, 0, { width: 2 }),
    ellipse(0, 0, 18, 95, { width: 2.8 }),
    line(-220, -8, -220, 8, { width: 1.8 }),
    line(-110, -8, -110, 8, { width: 1.8 }),
    line(110, -8, 110, 8, { width: 1.8 }),
    line(220, -8, 220, 8, { width: 1.8 }),
    text(-236, 12, '2F', { size: 24 }),
    text(-122, 12, 'F', { size: 24 }),
    text(100, 12, 'F', { size: 24 }),
    text(228, 12, '2F', { size: 24 }),
    text(-24, 12, 'O', { size: 22 }),
    arrow(-220, 0, -220, -70, { width: 2.8 }),
    line(-220, -70, 0, -70, { width: 2 }),
    line(0, -70, 300, 121, { width: 2 }),
    line(-220, -70, 300, 96, { width: 2 }),
    arrow(220, 0, 220, 70, { width: 2.8 }),
    text(230, 40, '像', { size: 22 }),
  ]
}

function batteryOnWireY(x, y) {
  return [
    line(x - 34, y - 10, x + 34, y - 10, { width: 3.2 }),
    line(x - 20, y + 10, x + 20, y + 10, { width: 3.2 }),
  ]
}

function lampItems(cx, cy, r = 26) {
  return [
    ellipse(cx, cy, r, r, { width: 2.6, fill: '#ffffff' }),
    line(cx - r * 0.7, cy - r * 0.7, cx + r * 0.7, cy + r * 0.7, { width: 2.2 }),
    line(cx - r * 0.7, cy + r * 0.7, cx + r * 0.7, cy - r * 0.7, { width: 2.2 }),
  ]
}

/** 串联：电池、开关、两只灯泡在同一个回路里。 */
function seriesCircuitItems() {
  return [
    line(-260, -120, -260, -10, { width: 2.4 }),
    line(-260, 10, -260, 120, { width: 2.4 }),
    line(-260, -120, 30, -120, { width: 2.4 }),
    line(110, -120, 260, -120, { width: 2.4 }),
    line(260, -120, 260, -26, { width: 2.4 }),
    line(260, 26, 260, 120, { width: 2.4 }),
    line(260, 120, 26, 120, { width: 2.4 }),
    line(-26, 120, -260, 120, { width: 2.4 }),
    ...batteryOnWireY(-260, 0),
    ...lampItems(260, 0),
    ...lampItems(0, 120),
    line(30, -120, 100, -158, { width: 2.4 }),
    dot(30, -120, 4),
    dot(108, -120, 4),
    text(294, -16, 'L₁', { size: 22 }),
    text(32, 94, 'L₂', { size: 22 }),
  ]
}

/** 并联：电池和两只灯泡分别在三条并排支路上。 */
function parallelCircuitItems() {
  return [
    line(-260, -150, -260, -10, { width: 2.4 }),
    line(-260, 10, -260, 150, { width: 2.4 }),
    line(-260, -150, 260, -150, { width: 2.4 }),
    line(-260, 150, 260, 150, { width: 2.4 }),
    line(0, -150, 0, -26, { width: 2.4 }),
    line(0, 26, 0, 150, { width: 2.4 }),
    line(260, -150, 260, -26, { width: 2.4 }),
    line(260, 26, 260, 150, { width: 2.4 }),
    ...batteryOnWireY(-260, 0),
    ...lampItems(0, 0),
    ...lampItems(260, 0),
    text(26, -74, 'L₁', { size: 22 }),
    text(294, -16, 'L₂', { size: 22 }),
  ]
}

/** 光的折射：界面、法线、入射/折射光线、两种介质。 */
function refractionItems() {
  return [
    line(-320, 60, 320, 60, { width: 2.6 }),
    line(0, -170, 0, 240, { width: 2, dash: true }),
    arrow(-220, -150, 0, 60, { width: 2.4 }),
    arrow(0, 60, 140, 220, { width: 2.4 }),
    text(-316, -52, '空气', { size: 24 }),
    text(-316, 90, '玻璃', { size: 24 }),
    text(-76, -24, 'i', { size: 24 }),
    text(62, 108, 'r', { size: 24 }),
  ]
}

/* ---------------------------------------------------------------- 化学 */

/** 原子结构：核 + 三层电子。 */
function atomItems() {
  const items = [
    ellipse(0, 0, 175, 175, { width: 1.8, dash: true }),
    ellipse(0, 0, 130, 130, { width: 1.8, dash: true }),
    ellipse(0, 0, 80, 80, { width: 1.8, dash: true }),
    ellipse(0, 0, 28, 28, { width: 2.6, fill: '#f1f1f1' }),
  ]
  const shells = [
    [80, [0, 180]],
    [130, [30, 75, 120, 165, 210, 255, 300, 345]],
    [175, [60, 240]],
  ]
  for (const [r, angles] of shells) {
    for (const deg of angles) {
      const a = (deg * Math.PI) / 180
      items.push(dot(r * Math.cos(a), r * Math.sin(a), 5))
    }
  }
  return items
}

/** 苯环：六边形 + 内圈 + 六个 H。 */
function benzeneItems() {
  const r = 150
  const angles = [-90, -30, 30, 90, 150, 210]
  const pts = angles.map((deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)])
  const items = [poly(pts, { width: 2.8 }), ellipse(0, 0, 95, 95, { width: 2.4 })]
  for (const [x, y] of pts) {
    items.push(text(x * 1.27 - 8, y * 1.27 - 14, 'H', { size: 24, bold: true }))
  }
  return items
}

/** 水分子：O 和两个 H，夹角约 105°。 */
function waterItems() {
  return [
    line(-18, 16, -74, 58, { width: 2.6 }),
    line(18, 16, 74, 58, { width: 2.6 }),
    text(-18, -24, 'O', { size: 44, bold: true }),
    text(-106, 38, 'H', { size: 40, bold: true }),
    text(78, 38, 'H', { size: 40, bold: true }),
  ]
}

/** 试管：圆底、管口、液面。 */
function testTubeItems() {
  return [
    line(-40, -170, -40, 110, { width: 2.6 }),
    line(40, -170, 40, 110, { width: 2.6 }),
    arc(0, 110, 40, 40, 0, Math.PI, { width: 2.6 }),
    line(-52, -170, -40, -170, { width: 2.4 }),
    line(40, -170, 52, -170, { width: 2.4 }),
    line(-40, 30, 40, 30, { width: 1.8, dash: true }),
  ]
}

/** 烧杯：杯身 + 尖嘴 + 刻度，液面用虚线。 */
function beakerItems() {
  const items = [
    path([[-132, -168], [-100, -145], [-100, 110], [100, 110], [100, -145]], { width: 2.6 }),
    line(-100, 20, 100, 20, { width: 1.8, dash: true }),
  ]
  for (const y of [-60, -10, 40]) items.push(line(-100, y, -78, y, { width: 1.6 }))
  return items
}

/** 锥形瓶：细颈 + 锥形瓶身 + 液面。 */
function flaskItems() {
  return [
    path([[-30, -190], [-30, -60], [-112, 118], [112, 118], [30, -60], [30, -190]], { width: 2.6 }),
    line(-84, 60, 84, 60, { width: 1.8, dash: true }),
  ]
}

/** 原电池：两只烧杯、两根电极、导线（带电流表）、盐桥。 */
function galvanicItems() {
  return [
    path([[-260, -30], [-260, 170], [-60, 170], [-60, -30]], { width: 2.4 }),
    path([[60, -30], [60, 170], [260, 170], [260, -30]], { width: 2.4 }),
    rect(-200, -150, 44, 250, { width: 2.6 }),
    rect(156, -150, 44, 250, { width: 2.6 }),
    line(-178, -150, -178, -235, { width: 2.4 }),
    line(-178, -235, 178, -235, { width: 2.4 }),
    line(178, -235, 178, -150, { width: 2.4 }),
    ellipse(0, -235, 26, 26, { width: 2.4, fill: '#ffffff' }),
    text(-8, -251, 'A', { size: 22, bold: true }),
    path([[-150, 45], [-150, -80], [-110, -115], [110, -115], [150, -80], [150, 45]], { width: 7 }),
    text(-28, -152, '盐桥', { size: 22 }),
    text(-246, -96, 'Zn', { size: 24, bold: true }),
    text(196, -96, 'Cu', { size: 24, bold: true }),
  ]
}

/* ---------------------------------------------------------------- 表格 */

/** 可自定义行列的表格：一张外框 + 内部横竖线，全部用普通线条画。 */
export function tableItems(rows = 4, cols = 3) {
  const r = Math.max(2, Math.min(12, Math.round(Number(rows) || 4)))
  const c = Math.max(2, Math.min(10, Math.round(Number(cols) || 3)))
  const cellW = Math.min(190, (PAPER_W * 0.78) / c)
  const cellH = Math.min(120, (PAPER_H * 0.7) / r)
  const width = cellW * c
  const hgt = cellH * r
  const x0 = -width / 2
  const y0 = -hgt / 2
  const items = [rect(x0, y0, width, hgt, { width: 3 })]
  for (let i = 1; i < c; i += 1) items.push(line(x0 + i * cellW, y0, x0 + i * cellW, y0 + hgt, { width: 2.4 }))
  for (let j = 1; j < r; j += 1) items.push(line(x0, y0 + j * cellH, x0 + width, y0 + j * cellH, { width: 2.4 }))
  return items
}

/* ---------------------------------------------------------------- 清单 */

export const TEMPLATE_GROUPS = [
  {
    id: 'solid',
    name: '立体图形',
    hint: '常见几何体，贴上去就能标尺寸',
    items: [
      { id: 'cube', name: '正方体', hint: '棱长 / 体积', items: prismItems(260, 260, 80, -80) },
      { id: 'box', name: '长方体', hint: '长 · 宽 · 高', items: prismItems(340, 200, 70, -70) },
      { id: 'cylinder', name: '圆柱', hint: '底面积 / 侧面积', items: cylinderItems() },
      { id: 'cone', name: '圆锥', hint: '母线 / 体积', items: coneItems() },
      { id: 'sphere', name: '球', hint: '半径 / 表面积', items: sphereItems() },
      { id: 'tetrahedron', name: '三棱锥', hint: '四面体', items: tetraItems() },
      { id: 'pyramid', name: '四棱锥', hint: '金字塔形', items: pyramidItems() },
    ],
  },
  {
    id: 'plane',
    name: '平面几何',
    hint: '尺规作图的底子',
    items: [
      { id: 'number-line', name: '数轴', hint: '标正负、写区间', items: numberLineItems() },
      { id: 'plane-axes', name: '直角坐标系', hint: '空的 x-y 轴', items: planeAxesItems() },
      { id: 'unit-circle', name: '单位圆', hint: 'sin θ / cos θ 投影', items: unitCircleItems() },
      { id: 'triangle-altitude', name: '三角形与高', hint: '底边、高、直角', items: triangleAltitudeItems() },
      { id: 'circle-tangent', name: '圆 · 弦 · 切线', hint: '半径 / 弦 / 切线', items: circleTangentItems() },
    ],
  },
  {
    id: 'curve',
    name: '函数曲线',
    hint: '自带坐标系和刻度',
    items: [
      {
        id: 'parabola',
        name: '抛物线',
        hint: 'y = x²',
        items: graphItems({ fn: (x) => x * x, from: -2.8, to: 2.8, sx: 110, sy: 45, label: 'y = x²', labelAt: [150, -248] }),
      },
      {
        id: 'sine',
        name: '正弦曲线',
        hint: 'y = sin x',
        items: graphItems({ fn: Math.sin, from: -6.4, to: 6.4, step: 0.04, sx: 55, sy: 110, label: 'y = sin x', labelAt: [214, -238] }),
      },
      {
        id: 'cosine',
        name: '余弦曲线',
        hint: 'y = cos x',
        items: graphItems({ fn: Math.cos, from: -6.4, to: 6.4, step: 0.04, sx: 55, sy: 110, label: 'y = cos x', labelAt: [214, -238] }),
      },
      {
        id: 'exponential',
        name: '指数曲线',
        hint: 'y = 2^x',
        items: graphItems({ fn: (x) => Math.pow(2, x), from: -3.2, to: 2.6, step: 0.02, sx: 100, sy: 60, label: 'y = 2^x', labelAt: [140, -240] }),
      },
      {
        id: 'log',
        name: '对数曲线',
        hint: 'y = ln x',
        items: graphItems({ fn: Math.log, from: 0.03, to: 3.8, step: 0.01, sx: 100, sy: 100, label: 'y = ln x', labelAt: [210, -232] }),
      },
      {
        id: 'hyperbola',
        name: '反比例曲线',
        hint: 'y = 1/x',
        items: graphItems({ fn: (x) => 1 / x, from: -3.6, to: 3.6, step: 0.02, sx: 105, sy: 90, label: 'y = 1/x', labelAt: [168, -236] }),
      },
      { id: 'ellipse', name: '椭圆（焦点）', hint: 'x²/a² + y²/b² = 1', items: conicEllipseItems() },
      { id: 'conic-hyperbola', name: '双曲线（焦点）', hint: '两支 + 渐近线', items: conicHyperbolaItems() },
    ],
  },
  {
    id: 'calculus',
    name: '微积分',
    hint: '高数里最常画的那几张',
    items: [
      { id: 'space-axes', name: '空间直角坐标系', hint: 'x / y / z 三轴', items: spaceAxesItems() },
      { id: 'tangent-normal', name: '切线与法线', hint: '过曲线上一点', items: tangentNormalItems() },
      { id: 'integral', name: '定积分面积', hint: '区间 [a, b]', items: integralItems() },
      { id: 'polar', name: '极坐标', hint: '极轴 + 极角 + r', items: polarAxesItems() },
    ],
  },
  {
    id: 'linalg',
    name: '线性代数',
    hint: '向量与矩阵',
    items: [
      { id: 'vector-sum', name: '向量加法', hint: '平行四边形法则', items: vectorSumItems() },
      { id: 'matrix', name: '矩阵括号', hint: '2×2，带写字虚线', items: matrixItems() },
    ],
  },
  {
    id: 'probability',
    name: '概率统计',
    hint: '树状图 / 韦恩图 / 正态分布',
    items: [
      { id: 'prob-tree', name: '概率树状图', hint: '两层，p / 1−p', items: probTreeItems() },
      { id: 'venn', name: '韦恩图', hint: '两集合 + Ω', items: vennItems() },
      { id: 'normal', name: '正态分布', hint: 'μ、μ±σ', items: normalCurveItems() },
    ],
  },
  {
    id: 'physics',
    name: '物理',
    hint: '受力、电路、光路、透镜',
    items: [
      { id: 'incline', name: '斜面受力', hint: 'G / N / f', items: inclineItems() },
      { id: 'lever', name: '杠杆', hint: '支点 + 两力 + 力臂', items: leverItems() },
      { id: 'pulley', name: '定滑轮', hint: '绳、重物、拉力', items: pulleyItems() },
      { id: 'lens', name: '凸透镜成像', hint: '2F 成像 + 两条光线', items: lensItems() },
      { id: 'series', name: '串联电路', hint: '电池 + 开关 + 两灯', items: seriesCircuitItems() },
      { id: 'parallel', name: '并联电路', hint: '电池 + 两条支路', items: parallelCircuitItems() },
      { id: 'refraction', name: '光的折射', hint: '界面 + 法线 + 两束光', items: refractionItems() },
    ],
  },
  {
    id: 'chemistry',
    name: '化学',
    hint: '原子、分子、实验器皿',
    items: [
      { id: 'atom', name: '原子结构', hint: '核 + 三层电子', items: atomItems() },
      { id: 'benzene', name: '苯环', hint: '六元环 + 内圈 + H', items: benzeneItems() },
      { id: 'water', name: '水分子', hint: 'H₂O 夹角', items: waterItems() },
      { id: 'test-tube', name: '试管', hint: '圆底 + 液面', items: testTubeItems() },
      { id: 'beaker', name: '烧杯', hint: '刻度 + 液面', items: beakerItems() },
      { id: 'flask', name: '锥形瓶', hint: '细颈锥形', items: flaskItems() },
      { id: 'galvanic', name: '原电池', hint: '电极 + 导线 + 盐桥', items: galvanicItems() },
    ],
  },
]

/** 表格不进模板卡列表：它要现设行列，抽屉里单独给一块配置。 */
export const TEMPLATE_TABLE_GROUP = { id: 'table', name: '表格', hint: '行、列自己定' }

