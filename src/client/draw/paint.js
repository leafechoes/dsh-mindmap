/**
 * 绘图板的渲染：把一份绘图（纸 + 底纹 + 元素 + 选中框）画进任意 2D 上下文。
 *
 * 调用前请自己设好变换，让 1 个用户单位 = 1 个纸坐标；主画布按 `dpr × 适配缩放`
 * 设，缩略图按 `小图宽 / 1200` 设。这样同一份数据在哪画都是同一张画。
 */
import { PAPER_W, PAPER_H, itemBox, textLines } from './model.js'

const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif'
const PAPER_COLOR = '#ffffff'
const ACCENT = '#2f6fe0'
const MINOR = '#eef1f6'
const MAJOR = '#e2e8f1'

export function paintDoc(ctx, doc, opts = {}) {
  const bg = doc && doc.bg ? doc.bg : 'grid'
  const items = doc && Array.isArray(doc.items) ? doc.items : []
  ctx.save()
  ctx.clearRect(0, 0, PAPER_W, PAPER_H)
  ctx.fillStyle = PAPER_COLOR
  ctx.fillRect(0, 0, PAPER_W, PAPER_H)
  paintBackground(ctx, bg)
  paintItems(ctx, items)
  if (opts.preview) {
    ctx.save()
    ctx.globalAlpha = 0.9
    paintItem(ctx, opts.preview)
    ctx.restore()
  }
  // 模板的「待放置」预览：整组按落点平移、半透明地画在现有笔画上面
  if (opts.ghost && Array.isArray(opts.ghost.items) && opts.ghost.items.length) {
    ctx.save()
    ctx.globalAlpha = 0.6
    ctx.translate(opts.ghost.dx || 0, opts.ghost.dy || 0)
    paintItems(ctx, opts.ghost.items)
    ctx.restore()
  }
  if (opts.selected) paintSelection(ctx, opts.selected)
  if (opts.ring) paintRing(ctx, opts.ring)
  ctx.restore()
}

/** 只画元素、不画纸：缩略图（模板预览）和整组 ghost 都用它。 */
export function paintItems(ctx, items, opts = {}) {
  for (const item of items || []) paintItem(ctx, item, opts)
}

function paintBackground(ctx, bg) {
  if (bg === 'grid') {
    ctx.save()
    ctx.setLineDash([])
    ctx.strokeStyle = MINOR
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = 40; x < PAPER_W; x += 40) {
      ctx.moveTo(x + 0.5, 0)
      ctx.lineTo(x + 0.5, PAPER_H)
    }
    for (let y = 40; y < PAPER_H; y += 40) {
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(PAPER_W, y + 0.5)
    }
    ctx.stroke()
    ctx.strokeStyle = MAJOR
    ctx.lineWidth = 1.2
    ctx.beginPath()
    for (let x = 200; x < PAPER_W; x += 200) {
      ctx.moveTo(x + 0.5, 0)
      ctx.lineTo(x + 0.5, PAPER_H)
    }
    for (let y = 180; y < PAPER_H; y += 180) {
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(PAPER_W, y + 0.5)
    }
    ctx.stroke()
    ctx.restore()
    return
  }
  if (bg === 'lines') {
    ctx.save()
    ctx.setLineDash([])
    ctx.strokeStyle = MINOR
    ctx.lineWidth = 1.2
    ctx.beginPath()
    for (let y = 44; y < PAPER_H; y += 44) {
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(PAPER_W, y + 0.5)
    }
    ctx.stroke()
    // 左边那道淡红竖线：横线纸的「页边距」，不抢内容
    ctx.strokeStyle = '#f3dcdc'
    ctx.beginPath()
    ctx.moveTo(96.5, 0)
    ctx.lineTo(96.5, PAPER_H)
    ctx.stroke()
    ctx.restore()
    return
  }
  if (bg === 'dots') {
    const pattern = dotsPattern(ctx)
    if (pattern) {
      ctx.save()
      ctx.fillStyle = pattern
      ctx.fillRect(0, 0, PAPER_W, PAPER_H)
      ctx.restore()
      return
    }
    ctx.save()
    ctx.fillStyle = '#d9dfe9'
    for (let x = 32; x < PAPER_W; x += 32) {
      for (let y = 32; y < PAPER_H; y += 32) {
        ctx.beginPath()
        ctx.arc(x, y, 1.6, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
  }
}

let dotTile = null

/** 点阵用一张 32×32 的小图平铺，比每次画上千个圆点省得多。 */
function dotsPattern(ctx) {
  try {
    if (!dotTile) {
      dotTile = document.createElement('canvas')
      dotTile.width = 32
      dotTile.height = 32
      const d = dotTile.getContext('2d')
      if (!d) {
        dotTile = null
        return null
      }
      d.fillStyle = '#d9dfe9'
      d.beginPath()
      d.arc(16, 16, 1.6, 0, Math.PI * 2)
      d.fill()
    }
    return ctx.createPattern(dotTile, 'repeat')
  } catch {
    return null
  }
}

function paintItem(ctx, item, opts = {}) {
  if (!item) return
  // 缩略图缩得很小时把线按「屏幕像素」兜一个下限，否则 2.5 的线缩到 0.5 会看不见
  const width = Math.max(Number(item.width) || 3, opts.minLine || 0)
  ctx.save()
  ctx.globalAlpha = Number.isFinite(item.alpha) ? Math.max(0.05, Math.min(1, item.alpha)) : 1
  ctx.strokeStyle = item.color || '#1f2430'
  ctx.fillStyle = item.color || '#1f2430'
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.setLineDash(item.dash ? [10, 8] : [])
  if (item.type === 'stroke') {
    paintStroke(ctx, item)
  } else if (item.type === 'line' || item.type === 'arrow') {
    paintLine(ctx, item)
  } else if (item.type === 'rect') {
    paintRect(ctx, item)
  } else if (item.type === 'ellipse') {
    paintEllipse(ctx, item)
  } else if (item.type === 'text') {
    paintText(ctx, item)
  }
  ctx.restore()
}

function paintStroke(ctx, item) {
  const pts = item.points || []
  if (!pts.length) return
  if (pts.length === 1) {
    ctx.beginPath()
    ctx.arc(pts[0][0], pts[0][1], Math.max(1, ctx.lineWidth / 2), 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.beginPath()
  ctx.moveTo(pts[0][0], pts[0][1])
  if (item.sharp) {
    // 折线 / 括号这类要直角，不能过中点二次曲线（会把角磨圆）
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1])
    ctx.stroke()
    return
  }
  // 中点二次曲线：手画的折线看起来是顺的，又比逐点 lineTo 稳
  for (let i = 1; i < pts.length - 1; i += 1) {
    const [x, y] = pts[i]
    const [nx, ny] = pts[i + 1]
    ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2)
  }
  const last = pts[pts.length - 1]
  ctx.lineTo(last[0], last[1])
  ctx.stroke()
}

function paintLine(ctx, item) {
  const x1 = item.x1
  const y1 = item.y1
  const x2 = item.x2
  const y2 = item.y2
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
  if (item.type !== 'arrow') return
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const head = Math.max(10, ctx.lineWidth * 3.4)
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - Math.cos(angle - 0.42) * head, y2 - Math.sin(angle - 0.42) * head)
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - Math.cos(angle + 0.42) * head, y2 - Math.sin(angle + 0.42) * head)
  ctx.stroke()
}

function paintRect(ctx, item) {
  const x = Math.min(item.x1, item.x2)
  const y = Math.min(item.y1, item.y2)
  const w = Math.abs(item.x2 - item.x1)
  const hgt = Math.abs(item.y2 - item.y1)
  const r = Math.max(0, Math.min(Number(item.radius) || 0, w / 2, hgt / 2))
  ctx.beginPath()
  if (r > 0.5 && typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, hgt, r)
  else ctx.rect(x, y, w, hgt)
  if (item.fill) {
    const fill = ctx.fillStyle
    ctx.fillStyle = item.fill
    ctx.fill()
    ctx.fillStyle = fill
  }
  ctx.stroke()
}

function paintEllipse(ctx, item) {
  const cx = (item.x1 + item.x2) / 2
  const cy = (item.y1 + item.y2) / 2
  const rx = Math.abs(item.x2 - item.x1) / 2
  const ry = Math.abs(item.y2 - item.y1) / 2
  ctx.beginPath()
  ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2)
  if (item.fill) {
    const fill = ctx.fillStyle
    ctx.fillStyle = item.fill
    ctx.fill()
    ctx.fillStyle = fill
  }
  ctx.stroke()
}

function paintText(ctx, item) {
  const size = Number(item.size) || 30
  ctx.setLineDash([])
  ctx.font = (item.bold ? '700 ' : '400 ') + size + 'px ' + FONT_FAMILY
  ctx.textBaseline = 'top'
  ctx.fillStyle = item.color || '#1f2430'
  const lineHeight = size * 1.35
  textLines(item.text).forEach((line, index) => {
    ctx.fillText(line, item.x, item.y + index * lineHeight)
  })
}

/** 选中框：虚线 + 四角小方块（跟常见绘图软件一致，看得出「这块能拖」）。 */
function paintSelection(ctx, item) {
  const box = itemBox(item)
  ctx.save()
  ctx.setLineDash([7, 5])
  ctx.lineWidth = 1.6
  ctx.strokeStyle = ACCENT
  ctx.strokeRect(box.x - 3, box.y - 3, box.w + 6, box.h + 6)
  ctx.setLineDash([])
  const s = 4
  ctx.fillStyle = '#ffffff'
  for (const [x, y] of [
    [box.x - 3, box.y - 3],
    [box.x + box.w + 3, box.y - 3],
    [box.x - 3, box.y + box.h + 3],
    [box.x + box.w + 3, box.y + box.h + 3],
  ]) {
    ctx.beginPath()
    ctx.rect(x - s, y - s, s * 2, s * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** 橡皮的光圈：白色描边 + 蓝边，在深色线条上也看得见。 */
function paintRing(ctx, ring) {
  ctx.save()
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.arc(ring.x, ring.y, Math.max(3, ring.r), 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255,255,255,.35)'
  ctx.fill()
  ctx.lineWidth = 1.6
  ctx.strokeStyle = 'rgba(47,111,224,.9)'
  ctx.stroke()
  ctx.restore()
}
