/**
 * 绘图板的数据模型：纸张、配色、工具、元素与命中测试。
 *
 * 坐标一律是「纸坐标」（0..1200 × 0..900），跟屏幕缩放无关 —— 同一份绘图在手机、
 * 桌面、4:3 缩略图和导出的 PNG 里都是同一张画。这里是纯函数，不碰 DOM：
 * 渲染在 paint.js，界面在 DrawingBoard.js，宿主也用 normalizeDoc 兜底。
 */

export const PAPER_W = 1200
export const PAPER_H = 900
export const INK = '#1f2430'

/** 图纸底纹。模板只能在这四种里挑，换别的会被 normalizeDoc 打回 grid。 */
export const BG_STYLES = [
  { id: 'grid', name: '网格', hint: '方格纸' },
  { id: 'dots', name: '点阵', hint: '点阵纸' },
  { id: 'lines', name: '横线', hint: '横线纸' },
  { id: 'plain', name: '空白', hint: '纯白纸' },
]

/** 8 个颜色：白纸上都够深，缩到缩略图里也分得清。 */
export const PALETTE = [
  { name: '墨黑', value: '#1f2430' },
  { name: '朱红', value: '#e0533b' },
  { name: '琥珀', value: '#e09a2b' },
  { name: '松绿', value: '#2f9e6a' },
  { name: '靛蓝', value: '#2f6fe0' },
  { name: '紫罗兰', value: '#7a5cd6' },
  { name: '品红', value: '#d64f9a' },
  { name: '石墨', value: '#7b879b' },
]

export const WIDTHS = [
  { value: 2, name: '细' },
  { value: 4, name: '中' },
  { value: 8, name: '粗' },
]

/** 工具顺序就是左侧工具条从上到下的顺序（快捷字母也标在这里）。 */
export const TOOLS = [
  { id: 'select', name: '选择', hint: '拖动元素，Delete 删除', key: 'V' },
  { id: 'pen', name: '画笔', hint: '按住拖动自由画', key: 'P' },
  { id: 'marker', name: '荧光笔', hint: '半透明粗线，用来划重点', key: 'H' },
  { id: 'line', name: '直线', hint: '按住 Shift 吸附 45°', key: 'L' },
  { id: 'arrow', name: '箭头', hint: '按住 Shift 吸附 45°', key: 'A' },
  { id: 'polyline', name: '折线', hint: '点一下加一个点，Enter / 完成结束', key: 'N' },
  { id: 'rect', name: '矩形', hint: '按住 Shift 画正方形', key: 'R' },
  { id: 'ellipse', name: '椭圆', hint: '按住 Shift 画圆', key: 'O' },
  { id: 'text', name: '文字', hint: '点一下输入，Enter 确认', key: 'T' },
  { id: 'eraser', name: '橡皮', hint: '划过即擦除', key: 'E' },
]

/** 能出现在绘图里的元素种类（宿主按这份名单过滤）。 */
export const SHAPES = ['line', 'arrow', 'rect', 'ellipse']

const MAX_ITEMS = 1200
const MAX_POINTS = 4000
const MAX_TEXT = 500

let seq = 0

export function newId(prefix = 'i') {
  seq += 1
  return prefix + Date.now().toString(36) + seq.toString(36)
}

export function newDoc(bg = 'grid') {
  return { version: 1, paper: { w: PAPER_W, h: PAPER_H }, bg: BG_STYLES.some((b) => b.id === bg) ? bg : 'grid', items: [] }
}

export function clamp(value, lo, hi) {
  if (!Number.isFinite(value)) return lo
  return Math.max(lo, Math.min(hi, value))
}

function num(value, lo, hi, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback
}

function colorOf(value, fallback) {
  const text = String(value || '')
  return /^#[0-9a-fA-F]{3,8}$/.test(text) ? text : fallback
}

export function cloneItem(item) {
  return JSON.parse(JSON.stringify(item))
}

export function cloneItems(items) {
  return (Array.isArray(items) ? items : []).map(cloneItem)
}

/**
 * 把外来数据（本地缓存 / 宿主返回的草稿 / 手写的模板）收拾成能画的样子：
 * 丢掉不认识的元素、夹住坐标、补上 id。和宿主的写入校验用的是同一份规则。
 */
export function normalizeDoc(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const bg = BG_STYLES.some((b) => b.id === src.bg) ? src.bg : 'grid'
  const items = []
  const list = Array.isArray(src.items) ? src.items.slice(0, MAX_ITEMS) : []
  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    const type = String(it.type || '')
    const base = {
      id: typeof it.id === 'string' && it.id ? it.id.slice(0, 32) : newId(),
      color: colorOf(it.color, INK),
      width: num(it.width, 0.5, 80, 3),
      dash: Boolean(it.dash),
    }
    if (type === 'stroke') {
      const points = []
      for (const p of Array.isArray(it.points) ? it.points.slice(0, MAX_POINTS) : []) {
        if (!Array.isArray(p) || p.length < 2) continue
        points.push([num(p[0], 0, PAPER_W, 0), num(p[1], 0, PAPER_H, 0)])
      }
      if (!points.length) continue
      items.push({ ...base, type, points, alpha: num(it.alpha, 0.05, 1, 1), sharp: Boolean(it.sharp) })
      continue
    }
    if (type === 'text') {
      const text = String(it.text || '').slice(0, MAX_TEXT)
      if (!text.trim()) continue
      items.push({
        ...base,
        type,
        x: num(it.x, 0, PAPER_W, 0),
        y: num(it.y, 0, PAPER_H, 0),
        text,
        size: num(it.size, 10, 160, 30),
        bold: Boolean(it.bold),
      })
      continue
    }
    if (SHAPES.includes(type)) {
      items.push({
        ...base,
        type,
        x1: num(it.x1, 0, PAPER_W, 0),
        y1: num(it.y1, 0, PAPER_H, 0),
        x2: num(it.x2, 0, PAPER_W, 0),
        y2: num(it.y2, 0, PAPER_H, 0),
        radius: num(it.radius, 0, 200, 0),
        fill: it.fill ? colorOf(it.fill, null) : null,
      })
    }
  }
  return { version: 1, paper: { w: PAPER_W, h: PAPER_H }, bg, items }
}

/* ---------------------------------------------------------------- 文字 */

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/

export function textLines(text) {
  return String(text == null ? '' : text).split('\n')
}

/** 估一行字有多宽（没有 DOM 可量，中文按 1em、其余按 0.56em）。 */
export function textWidth(text, size) {
  let width = 0
  for (const ch of String(text == null ? '' : text)) width += CJK.test(ch) ? size : size * 0.56
  return width
}

export function textBox(item) {
  const lines = textLines(item.text)
  const size = Number(item.size) || 30
  let width = 0
  for (const line of lines) width = Math.max(width, textWidth(line, size))
  return { x: item.x, y: item.y, w: Math.max(size, width), h: Math.max(1, lines.length) * size * 1.35 }
}

/* ---------------------------------------------------------------- 几何 */

export function itemBox(item) {
  if (!item) return { x: 0, y: 0, w: 0, h: 0 }
  if (item.type === 'stroke') {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const [x, y] of item.points) {
      if (x < x0) x0 = x
      if (y < y0) y0 = y
      if (x > x1) x1 = x
      if (y > y1) y1 = y
    }
    const pad = Math.max(1, item.width / 2)
    return { x: x0 - pad, y: y0 - pad, w: Math.max(2, x1 - x0 + pad * 2), h: Math.max(2, y1 - y0 + pad * 2) }
  }
  if (item.type === 'text') return textBox(item)
  return {
    x: Math.min(item.x1, item.x2),
    y: Math.min(item.y1, item.y2),
    w: Math.max(2, Math.abs(item.x2 - item.x1)),
    h: Math.max(2, Math.abs(item.y2 - item.y1)),
  }
}

function distToSeg(p, a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-6) return Math.hypot(p.x - a[0], p.y - a[1])
  let t = ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a[0] + dx * t), p.y - (a[1] + dy * t))
}

function inBox(p, box, pad = 0) {
  return p.x >= box.x - pad && p.x <= box.x + box.w + pad && p.y >= box.y - pad && p.y <= box.y + box.h + pad
}

/**
 * 点到元素的距离够不够近。tol 是纸坐标下的容差（调用方按屏幕像素 ÷ 缩放换算）。
 * 线宽也算进去：粗线在边上一点就该命中，不然橡皮要对着中轴擦。
 */
export function hitItem(item, p, tol = 10) {
  if (!item) return false
  const half = Math.max(1.5, (Number(item.width) || 2) / 2)
  if (item.type === 'stroke') {
    const reach = tol + half
    const pts = item.points
    if (pts.length === 1) return Math.hypot(p.x - pts[0][0], p.y - pts[0][1]) <= reach
    for (let i = 1; i < pts.length; i += 1) {
      if (distToSeg(p, pts[i - 1], pts[i]) <= reach) return true
    }
    return false
  }
  if (item.type === 'line' || item.type === 'arrow') {
    return distToSeg(p, [item.x1, item.y1], [item.x2, item.y2]) <= tol + half
  }
  if (item.type === 'text') return inBox(p, textBox(item), tol)
  if (item.type === 'rect') {
    const box = itemBox(item)
    const inside = inBox(p, box, 0)
    if (!inside) return false
    if (item.fill) return true
    const near = Math.min(Math.abs(p.x - box.x), Math.abs(p.x - (box.x + box.w)), Math.abs(p.y - box.y), Math.abs(p.y - (box.y + box.h)))
    return near <= tol + half
  }
  if (item.type === 'ellipse') {
    const cx = (item.x1 + item.x2) / 2
    const cy = (item.y1 + item.y2) / 2
    const rx = Math.max(0.5, Math.abs(item.x2 - item.x1) / 2)
    const ry = Math.max(0.5, Math.abs(item.y2 - item.y1) / 2)
    const dx = (p.x - cx) / rx
    const dy = (p.y - cy) / ry
    const r = Math.hypot(dx, dy)
    if (item.fill && r <= 1) return true
    // 把「归一化半径差」折回纸上尺度再和容差比 —— 近似但足够橡皮用
    return Math.abs(r - 1) * Math.min(rx, ry) <= tol + half
  }
  return false
}

/** 从最上面（数组末尾）往下找，返回第一个命中的元素。 */
export function pickItem(items, p, tol = 10) {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (hitItem(items[i], p, tol)) return items[i]
  }
  return null
}

export function moveItem(item, dx, dy) {
  if (!item) return
  if (item.type === 'stroke') {
    item.points = item.points.map(([x, y]) => [x + dx, y + dy])
    return
  }
  if (item.type === 'text') {
    item.x += dx
    item.y += dy
    return
  }
  item.x1 += dx
  item.y1 += dy
  item.x2 += dx
  item.y2 += dy
}

/** 拖动时把元素整体推回纸内（原来贴着边、只挪得出去的，就停在边上）。 */
export function clampItem(item) {
  if (!item) return
  if (item.type === 'stroke') {
    item.points = item.points.map(([x, y]) => [clamp(x, 0, PAPER_W), clamp(y, 0, PAPER_H)])
    return
  }
  const box = itemBox(item)
  let dx = 0
  let dy = 0
  if (box.x < 0) dx = -box.x
  else if (box.x + box.w > PAPER_W) dx = PAPER_W - (box.x + box.w)
  if (box.y < 0) dy = -box.y
  else if (box.y + box.h > PAPER_H) dy = PAPER_H - (box.y + box.h)
  if (dx || dy) moveItem(item, dx, dy)
}

/** 这图纸上有几笔（空图纸时界面会给一句提示）。 */
export function inkCount(doc) {
  return doc && Array.isArray(doc.items) ? doc.items.length : 0
}

/** 一组元素的包围盒（模板贴上纸时用它把整组对齐到落点）。 */
export function groupBox(items) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const item of items || []) {
    const box = itemBox(item)
    if (box.x < x0) x0 = box.x
    if (box.y < y0) y0 = box.y
    if (box.x + box.w > x1) x1 = box.x + box.w
    if (box.y + box.h > y1) y1 = box.y + box.h
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 0, h: 0 }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
}

/**
 * 模板落到纸上时整组要平移多少：组的中心对准落点，整组再夹回纸内。
 * 比纸还大的组（比如用户存了整页的模版）至少让左上角贴回纸边，别整块飘到纸外。
 */
export function placeDelta(items, point) {
  const box = groupBox(items)
  let dx = point.x - (box.x + box.w / 2)
  let dy = point.y - (box.y + box.h / 2)
  if (box.w > PAPER_W) dx = -box.x
  else {
    if (box.x + dx < 0) dx = -box.x
    else if (box.x + box.w + dx > PAPER_W) dx = PAPER_W - (box.x + box.w)
  }
  if (box.h > PAPER_H) dy = -box.y
  else {
    if (box.y + dy < 0) dy = -box.y
    else if (box.y + box.h + dy > PAPER_H) dy = PAPER_H - (box.y + box.h)
  }
  return { dx, dy }
}

