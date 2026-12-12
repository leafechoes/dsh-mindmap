/** 导出：Markdown / SVG / PNG。全部在客户端完成，不经过宿主。 */
import { bounds, cardRect, edgeGeometry } from './geo.js'
import { layoutStyleOf, edgeStyleOf, trunkModeOf, branchModeOf } from './layouts.js'
import { readable, headingColors, luminance, mix } from './theme.js'
import { branchDirOf, branchTypeOf, edgeChipText, isTrunkEdge } from './edges.js'
import { getKatexCss } from './rich.js'

function download(name, blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

function safeName(title) {
  return String(title || 'mindmap').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)
}

/* ------------------------------------------------------------------ Markdown */

export function toMarkdown(doc) {
  const cards = doc.cards || []
  const byId = new Map(cards.map((c) => [c.id, c]))
  const kids = new Map()
  const hasParent = new Set()
  const branches = []
  for (const e of doc.edges || []) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue
    if (!isTrunkEdge(e)) {
      branches.push(e)
      continue
    }
    if (!kids.has(e.from)) kids.set(e.from, [])
    kids.get(e.from).push(e.to)
    hasParent.add(e.to)
  }
  const roots = cards.filter((c) => !hasParent.has(c.id))
  const rootsHaveTitle = roots.some((c) => (c.level || 0) === 1)
  const lines = rootsHaveTitle ? [] : ['# ' + (doc.title || '未命名导图'), '']
  const seen = new Set()

  const walk = (id, depth) => {
    if (seen.has(id)) return
    seen.add(id)
    const card = byId.get(id)
    if (!card) return
    const text = String(card.text || '')
    const first = text.split('\n')[0] || ''
    const body = text.split('\n').slice(1).join('\n').trim()
    const stripped = first.replace(/^#{1,6}\s+/, '')
    const level = card.level || Math.min(6, depth + 1)
    lines.push('#'.repeat(Math.max(1, Math.min(6, level))) + ' ' + (stripped || '(空)'))
    if (body) lines.push('', body)
    // 主图（图解卡的那张，或图注改长之后仍带着的图）：在正文后面补一行图片
    if (card.image) lines.push('', '![' + (card.text || '图解') + '](' + card.image + ')')
    // 讲解是卡片的衍生内容：导出时缩进成引用块，跟正文分得开
    if (card.note) {
      lines.push('')
      for (const line of String(card.note).split('\n')) lines.push('> ' + line)
    }
    lines.push('')
    for (const kid of kids.get(id) || []) walk(kid, depth + 1)
  }
  for (const root of roots) walk(root.id, 0)
  if (branches.length) {
    lines.push('---', '', '## 支线', '')
    const name = (c) => String(c.text || '').split('\n')[0].replace(/^#{1,6}\s+/, '') || c.id
    for (const e of branches) {
      const a = byId.get(e.from)
      const b = byId.get(e.to)
      if (!a || !b) continue
      const type = branchTypeOf(e)
      const arrow = !type ? ' → ' : type.arrow === 'none' ? ' — ' : type.arrow === 'double' ? ' ↔ ' : branchDirOf(e) === 'back' ? ' ← ' : ' → '
      lines.push('- ' + name(a) + arrow + name(b) + '（' + (type ? type.name : '关联') + (e.label ? '：' + e.label : '') + '）')
    }
    lines.push('')
  }
  return lines.join('\n')
}

export function downloadMarkdown(doc) {
  download(safeName(doc.title) + '.md', new Blob([toMarkdown(doc)], { type: 'text/markdown;charset=utf-8' }))
}

/* ------------------------------------------------------------------ SVG */

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

async function inlineImages(html) {
  const urls = [...new Set([...html.matchAll(/src="([^"]+)"/g)].map((m) => m[1]).filter((u) => u.startsWith('/dsh-mindmap')))]
  let out = html
  for (const url of urls) {
    try {
      const res = await fetch(url)
      if (!res.ok) continue
      const dataUrl = await blobToDataUrl(await res.blob())
      out = out.split(url).join(dataUrl)
    } catch {
      /* 单张图失败不影响整图 */
    }
  }
  return out
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
}

/** 箭头：按折线端点的切线方向画一个小三角（导出图里没有 marker，直接画）。 */
function arrowHead(points, atStart, color) {
  const pts = points || []
  if (pts.length < 2) return ''
  const p = atStart ? pts[0] : pts[pts.length - 1]
  const q = atStart ? pts[1] : pts[pts.length - 2]
  const ang = Math.atan2(p.y - q.y, p.x - q.x)
  const len = 8
  const half = 3.6
  const bx = p.x - Math.cos(ang) * len
  const by = p.y - Math.sin(ang) * len
  const nx = -Math.sin(ang) * half
  const ny = Math.cos(ang) * half
  return (
    '<polygon points="' + p.x + ',' + p.y + ' ' + (bx + nx) + ',' + (by + ny) + ' ' + (bx - nx) + ',' + (by - ny) + '" fill="' + color + '"/>'
  )
}

export async function exportSvgString(doc, sizes, theme) {
  const cards = doc.cards || []
  const b = bounds(cards, sizes)
  const pad = 48
  const width = Math.ceil(b.w + pad * 2)
  const height = Math.ceil(b.h + pad * 2)
  const ox = -b.x + pad
  const oy = -b.y + pad
  const rects = new Map(cards.map((c) => [c.id, cardRect(c, sizes.get(c.id))]))
  // 浅底主题上支线颜色压深一点，跟画布里的处理一致
  const light = luminance(theme.bg) > 0.45
  const typeColor = (type) => (type ? (light ? mix(type.color, '#15171c', 0.28) : type.color) : theme.accent)
  const edgeParts = []
  const edgeStyle = edgeStyleOf(doc.settings)
  const trunkMode = trunkModeOf(layoutStyleOf(doc.settings), edgeStyle)
  const branchMode = branchModeOf(edgeStyle)
  for (const e of doc.edges || []) {
    const a = rects.get(e.from)
    const c = rects.get(e.to)
    if (!a || !c) continue
    const trunk = isTrunkEdge(e)
    const type = trunk ? null : branchTypeOf(e)
    const flip = Boolean(type && type.arrow === 'single' && branchDirOf(e) === 'back')
    const g = edgeGeometry(flip ? c : a, flip ? a : c, trunk ? trunkMode : branchMode, [...rects.values()])
    const color = trunk ? (theme.heading?.[3]?.border || theme.accent) + 'aa' : typeColor(type)
    const dash = type && type.dash ? ' stroke-dasharray="' + type.dash + '"' : ''
    edgeParts.push('<path d="' + g.d + '" fill="none" stroke="' + color + '" stroke-width="1.6" stroke-linecap="round"' + dash + '/>')
    if (type && type.arrow !== 'none') edgeParts.push(arrowHead(g.pts, false, color))
    if (type && type.arrow === 'double') edgeParts.push(arrowHead(g.pts, true, color))
    const text = trunk ? String(e.label || '') : edgeChipText(e)
    if (text) {
      edgeParts.push('<text x="' + g.lx + '" y="' + (g.ly - 5) + '" fill="' + (trunk ? theme.accent : color) + '" font-size="10.5" text-anchor="middle" style="paint-order:stroke;stroke:' + theme.bg + ';stroke-width:3">' + escapeAttr(text) + '</text>')
    }
  }

  const cardParts = []
  for (const card of cards) {
    const r = rects.get(card.id)
    const node = document.querySelector('[data-card-id="' + card.id + '"]')
    if (!node) continue
    const clone = node.cloneNode(true)
    clone.removeAttribute('data-card-id')
    clone.removeAttribute('data-mm-hover')
    clone.removeAttribute('data-mm-sel')
    clone.style.left = '0px'
    clone.style.top = '0px'
    clone.style.transform = 'none'
    clone.style.outline = 'none'
    clone.style.boxShadow = 'none'
    clone.style.zIndex = '1'
    clone.style.overflow = 'visible'
    clone.querySelectorAll('[data-mm-link]').forEach((el) => el.remove())
    clone.querySelectorAll('*').forEach((el) => {
      el.style.outline = 'none'
      el.style.boxShadow = 'none'
      el.removeAttribute('data-mm-hover')
      el.removeAttribute('data-mm-sel')
    })
    const html = await inlineImages(clone.outerHTML)
    cardParts.push(
      '<foreignObject x="' + r.x + '" y="' + r.y + '" width="' + Math.ceil(r.w + 4) + '" height="' + Math.ceil(r.h + 4) + '">' +
        '<div xmlns="http://www.w3.org/1999/xhtml" style="width:' + Math.ceil(r.w + 4) + 'px;height:' + Math.ceil(r.h + 4) + 'px;">' +
        html +
        '</div></foreignObject>',
    )
  }

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">' +
    '<style><![CDATA[' + getKatexCss() + ']]></style>' +
    '<rect width="100%" height="100%" fill="' + theme.bg + '"/>' +
    '<g transform="translate(' + ox + ',' + oy + ')">' + edgeParts.join('') + cardParts.join('') + '</g>' +
    '</svg>'
  )
}

export async function downloadSvg(doc, sizes, theme) {
  const svg = await exportSvgString(doc, sizes, theme)
  download(safeName(doc.title) + '.svg', new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
}

export async function downloadPng(doc, sizes, theme, scale = 2) {
  const svg = await exportSvgString(doc, sizes, theme)
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const img = new Image()
  await new Promise((resolve, reject) => {
    img.onload = resolve
    img.onerror = () => reject(new Error('渲染导出图失败'))
    img.src = url
  })
  const w = img.width || 1200
  const h = img.height || 800
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(h * scale)
  const ctx2d = canvas.getContext('2d')
  ctx2d.scale(scale, scale)
  ctx2d.drawImage(img, 0, 0)
  URL.revokeObjectURL(url)
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('导出 PNG 失败')
  download(safeName(doc.title) + '.png', png)
}
