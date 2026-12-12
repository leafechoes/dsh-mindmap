/**
 * 卡片内容渲染：markdown-lite + KaTeX。
 * 语法：标题、$公式$、\ce{}、![]()、**粗**、*斜*、~~删~~、`码`、- 列表、> 引用、((卡id))、①②③
 */
const React = require('react')
const h = React.createElement

import katex from 'katex'
import 'katex/contrib/mhchem'
import katexCssRaw from 'katex/dist/katex.min.css'

const FONT_BASE = '/dsh-mindmap/static/katex/fonts/'

// 编辑面用：公式原子看起来是可点选的「方块」，空卡片给一个灰占位
const EDITOR_CSS =
  '.mm-math{display:inline-block;padding:0 3px;margin:0 1px;border-radius:4px;background:rgba(127,127,140,.16);cursor:pointer;vertical-align:baseline}' +
  '.mm-math:hover{background:rgba(122,162,255,.3)}' +
  '.mm-math .katex{font-size:1em}' +
  '[data-mm-editor]:empty:before{content:attr(data-placeholder);opacity:.35}' +
  '[data-mm-editor]:focus{outline:none}' +
  '.mm-img{display:inline-block;max-height:220px;max-width:100%;border-radius:6px;vertical-align:middle;margin:2px 4px}' +
  // 编辑面里的图片包一层：右下角「改大小」方块 + 右上角「看大图」都贴在这层上，
  // 和展示态的图解卡（ResizableImage）长得一样。尺寸走 CSS 变量，画布缩放时只改变量。
  // max-height 必须和展示态一致（rich.js 里 inlineNodes 的 maxH 也是 220）：
  // 不一致的话双击进编辑、图会先缩一下（老版就是 120，用户看到的是「图片大小乱跳」）。
  '.mm-imgwrap{position:relative;display:inline-block;line-height:0;vertical-align:middle;margin:2px 4px;max-width:100%}' +
  '.mm-imgwrap>.mm-img{display:block;max-width:100%;max-height:220px;border-radius:6px;vertical-align:middle;margin:0}' +
  '.mm-imgctl{position:absolute;z-index:6;display:flex;align-items:center;justify-content:center;padding:0;box-sizing:border-box;touch-action:none;-webkit-appearance:none}' +
  '.mm-imgctl>svg{display:block;width:64%;height:64%}' +
  '.mm-imgctl[data-mm-img-handle]{right:4px;bottom:4px;width:var(--mm-img-handle,14px);height:var(--mm-img-handle,14px);border-radius:4px;background:#7aa2ff;border:1.5px solid rgba(13,13,15,.9);cursor:nwse-resize}' +
  '.mm-imgctl[data-mm-imgzoom]{right:4px;top:4px;width:var(--mm-img-zoom,18px);height:var(--mm-img-zoom,18px);border-radius:5px;border:1px solid rgba(255,255,255,.2);background:rgba(13,13,15,.6);color:#e8e9ee;cursor:zoom-in}' +
  '.mm-imgctl[data-mm-img-handle]:hover{background:#93b4ff}' +
  '.mm-imgctl[data-mm-imgzoom]:hover{background:rgba(13,13,15,.85)}' +
  '.mm-imgsize-live{position:absolute;left:4px;top:4px;padding:1px 5px;border-radius:4px;background:rgba(13,13,15,.88);color:#cfd6ff;font-size:10px;line-height:1.4;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;z-index:6}' +
  // 公式「改写法」小窗：挂在 body 上（position:fixed），所以画布缩放、卡片裁切都影响不到它
  '.mm-math-edit{position:fixed;z-index:95;width:320px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:8px;background:#16171c;border:1px solid rgba(127,127,140,.32);border-radius:10px;box-shadow:0 16px 40px rgba(0,0,0,.55);color:#e8e9ee}' +
  '.mm-math-edit-preview{display:flex;align-items:center;justify-content:center;min-height:34px;max-height:96px;padding:4px 8px;margin-bottom:6px;border-radius:7px;background:rgba(0,0,0,.3);overflow:auto;font-size:15px}' +
  '.mm-math-edit-preview[data-bad="1"]{box-shadow:inset 0 0 0 1px rgba(226,86,86,.65)}' +
  '.mm-math-edit-input{display:block;width:100%;box-sizing:border-box;min-height:44px;padding:6px 8px;border-radius:7px;border:1px solid rgba(127,127,140,.3);background:rgba(0,0,0,.35);color:#e8e9ee;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:1.5;resize:vertical;outline:none}' +
  '.mm-math-edit-input:focus{border-color:rgba(122,162,255,.6)}' +
  // 表单模式：一格一个中文标签（下限 / 上限 / 被积式…），不用写 LaTeX
  '.mm-math-form{display:flex;flex-direction:column;gap:5px}' +
  '.mm-math-form-head{font-size:10.5px;color:#7aa2ff}' +
  '.mm-math-field{display:flex;align-items:center;gap:8px;font-size:11.5px;color:#9aa0ad}' +
  '.mm-math-field>span{flex:0 0 auto;min-width:52px;text-align:right}' +
  '.mm-math-field>input{flex:1 1 auto;min-width:0;height:28px;box-sizing:border-box;padding:0 8px;border-radius:6px;border:1px solid rgba(127,127,140,.3);background:rgba(0,0,0,.35);color:#e8e9ee;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;outline:none}' +
  '.mm-math-field>input:focus{border-color:rgba(122,162,255,.6)}' +
  '.mm-math-adv{align-self:flex-start;margin-top:6px;padding:0;border:0;background:transparent;color:#7f8595;font-size:10.5px;cursor:pointer;text-decoration:underline dotted}' +
  '.mm-math-adv:hover{color:#b9bfcd}' +
  // 窄屏：格子和按钮都抬高一点，手指点得到
  '@media (max-width:600px){.mm-math-field>input{height:34px}.mm-math-edit-btn{height:32px}}' +
  '.mm-math-edit-hint{margin:5px 0 0;font-size:10.5px;line-height:1.5;color:#8b90a0}' +
  '.mm-math-edit-row{display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-top:6px}' +
  '.mm-math-edit-btn{height:26px;padding:0 10px;border-radius:7px;border:1px solid rgba(127,127,140,.3);background:transparent;color:#c7ccd8;font-size:12px;cursor:pointer}' +
  '.mm-math-edit-btn:hover{color:#fff;border-color:rgba(127,127,140,.55)}' +
  '.mm-math-edit-btn.is-primary{background:rgba(122,162,255,.22);border-color:rgba(122,162,255,.6);color:#dce7ff}' +
  '.mm-math-edit-btn.is-danger{margin-right:auto;color:#e25656;border-color:rgba(226,86,86,.35)}'

let cssInjected = false
export function getKatexCss() {
  return String(katexCssRaw || '').replace(/url\((?:"|')?(?:\.\/)?fonts\/([^)"']+)(?:"|')?\)/g, (_m, file) => 'url(' + FONT_BASE + file + ')')
}

export function ensureKatexCss() {
  if (cssInjected || typeof document === 'undefined') return
  cssInjected = true
  const style = document.createElement('style')
  style.setAttribute('data-dsh-mindmap', 'katex')
  style.textContent = getKatexCss() + EDITOR_CSS
  document.head.appendChild(style)
}

export function renderMath(tex, display) {
  try {
    return katex.renderToString(String(tex || ''), {
      displayMode: Boolean(display),
      throwOnError: false,
      strict: 'ignore',
      output: 'html',
      trust: false,
    })
  } catch {
    return null
  }
}

const INLINE = /!\[([^\]]*)\]\(([^)\s]+)\)|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\(\(([A-Za-z0-9_-]+)\)\)|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*|`([^`]+)`/g

function assetUrl(mapId, path) {
  return '/dsh-mindmap/api/asset?id=' + encodeURIComponent(mapId) + '&path=' + encodeURIComponent(path)
}

/* ---------------------------------------------------------------- 图片 */

/** 图片身份：`![](path)` 与图解卡的 card.image 用同一套 key（去掉 ./ 前缀）。 */
export function imageKey(path) {
  return String(path || '').trim().replace(/^\.?\//, '')
}

const IMG_MIN_W = 40
const IMG_MAX_SIZE = 1600
const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

/**
 * 卡片里的一张图片：悬停时右下角冒出小把手，拖它单独改这张图的大小（默认等比，Shift 自由）。
 *
 * 缩放不看画布 zoom / 固定尺寸卡的内容缩放系数，而是每帧用「渲染宽 ÷ 布局宽」反推
 * 当前倍数再折算位移，所以卡片本身在缩放时图也始终跟得住指针。
 * 双击把手复位成自适应尺寸。
 */
export function ResizableImage({ src, alt, path, size, onSize, onPushHistory, maxW, maxH, showHandle = false, cursor, margin = '4px 0', handleOffset = -6, handleSize = 14 }) {
  const imgRef = React.useRef(null)
  const dragRef = React.useRef(null)
  const guardRef = React.useRef(0)
  const [live, setLive] = React.useState(null)

  const fixed = Array.isArray(size) && Number(size[0]) > 0 && Number(size[1]) > 0
  const w = live ? live[0] : fixed ? Math.max(IMG_MIN_W, Math.round(size[0])) : 0
  const hgt = live ? live[1] : fixed ? Math.max(20, Math.round(size[1])) : 0

  const begin = (e) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const img = imgRef.current
    if (!img || img.offsetWidth < 4) return
    const baseW = Math.max(IMG_MIN_W, img.offsetWidth)
    const baseH = Math.max(20, img.offsetHeight)
    const d = { x: e.clientX, y: e.clientY, w: baseW, h: baseH, ratio: baseH / baseW, moved: false, pushed: false }
    dragRef.current = d
    setLive([Math.round(baseW), Math.round(baseH)])
    const prevCursor = document.body.style.cursor
    document.body.style.cursor = 'nwse-resize'

    const move = (ev) => {
      const el = imgRef.current
      const cur = dragRef.current
      if (!el || !cur) return
      // 画布 zoom、固定尺寸卡的内容缩放都会改渲染尺寸：用「渲染宽 / 布局宽」反推倍数
      const scale = Math.max(0.02, el.getBoundingClientRect().width / Math.max(1, el.offsetWidth))
      const dx = (ev.clientX - cur.x) / scale
      const dy = (ev.clientY - cur.y) / scale
      cur.x = ev.clientX
      cur.y = ev.clientY
      if (!cur.moved && Math.abs(dx) + Math.abs(dy) > 0.6) {
        cur.moved = true
        if (onPushHistory && !cur.pushed) {
          cur.pushed = true
          onPushHistory()
        }
      }
      let nw
      let nh
      if (ev.shiftKey) {
        // Shift = 自由拉伸（允许变形）
        nw = cur.w + dx
        nh = cur.h + dy
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        nw = cur.w + dx
        nh = nw * cur.ratio
      } else {
        nh = cur.h + dy
        nw = nh / cur.ratio
      }
      nw = clampNum(nw, IMG_MIN_W, IMG_MAX_SIZE)
      nh = ev.shiftKey ? clampNum(nh, 20, IMG_MAX_SIZE) : nw * cur.ratio
      cur.w = nw
      cur.h = nh
      setLive([Math.round(nw), Math.round(nh)])
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', esc, true)
      document.body.style.cursor = prevCursor
      const cur = dragRef.current
      dragRef.current = null
      setLive(null)
      if (cur && cur.moved) {
        guardRef.current = Date.now()
        if (onSize) onSize([Math.round(cur.w), Math.round(cur.h)], { prev: [Math.round(baseW), Math.round(baseH)] })
      }
    }
    const esc = (ev) => {
      if (ev.key !== 'Escape') return
      ev.stopPropagation()
      ev.preventDefault()
      if (dragRef.current) dragRef.current.moved = false
      up()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('keydown', esc, true)
  }

  const sized = fixed || Boolean(live)
  // 只在卡片编辑界面出现：不悬停、不常驻，展示态就是一张干净的图
  const show = showHandle || Boolean(live)
  const boxStyle = {
    position: 'relative',
    display: 'inline-block',
    verticalAlign: 'top',
    lineHeight: 0,
    margin,
    borderRadius: 6,
    // 设过尺寸就按尺寸来；没设过才用默认上限（这样图不会撑破卡片）
    ...(sized ? { width: w, maxWidth: 'none' } : { maxWidth: maxW || '100%' }),
    outline: show ? '1px solid rgba(122,162,255,.55)' : 'none',
    outlineOffset: 1,
  }
  const imgStyle = sized
    ? { display: 'block', width: '100%', height: hgt, borderRadius: 6, cursor: cursor || 'inherit' }
    : { display: 'block', maxWidth: '100%', maxHeight: maxH || 220, borderRadius: 6, cursor: cursor || 'inherit' }

  return h(
    'span',
    {
      'data-mm-imgbox': '1',
      'data-mm-imgkey': path || '',
      'data-mm-imgsize': sized ? '1' : '0',
      style: boxStyle,
    },
    h('img', {
      ref: imgRef,
      src,
      alt: alt || '',
      draggable: false,
      'data-mm-img': path || '',
      style: imgStyle,
    }),
    show
      ? h(
          'div',
          {
            'data-mm-img-handle': path || '',
            // 编辑态里点它不算「收工」：不然一按就退出编辑、拖到一半断掉
            'data-mm-keep-edit': '1',
            title: '拖动缩放这张图（Shift 自由拉伸，双击复位）',
            onPointerDown: begin,
            onDoubleClick: (e) => {
              e.stopPropagation()
              e.preventDefault()
              if (!onSize) return
              if (onPushHistory) onPushHistory()
              onSize(null)
            },
            style: {
              position: 'absolute',
              right: handleOffset,
              bottom: handleOffset,
              width: handleSize,
              height: handleSize,
              borderRadius: Math.round(handleSize * 0.28),
              boxSizing: 'border-box',
              background: '#7aa2ff',
              border: '1.5px solid rgba(13,13,15,.9)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'nwse-resize',
              zIndex: 6,
              touchAction: 'none',
              opacity: 1,
            },
          },
          // 双向斜箭头：一眼就是「拉大小」
          h(
            'svg',
            { width: Math.round(handleSize * 0.64), height: Math.round(handleSize * 0.64), viewBox: '0 0 10 10', style: { display: 'block' } },
            h('path', {
              d: 'M2.7 2.7L7.3 7.3M2.7 2.7H5.1M2.7 2.7V5.1M7.3 7.3H4.9M7.3 7.3V4.9',
              fill: 'none',
              stroke: '#0d0d0f',
              strokeWidth: 1.5,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }),
          ),
        )
      : null,
    live
      ? h(
          'span',
          {
            style: {
              position: 'absolute',
              left: 4,
              top: 4,
              padding: '1px 5px',
              borderRadius: 4,
              background: 'rgba(13,13,15,.88)',
              color: '#cfd6ff',
              fontSize: 10,
              lineHeight: 1.4,
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
            },
          },
          live[0] + ' × ' + live[1],
        )
      : null,
  )
}

function inlineNodes(text, ctx, keyBase) {
  const out = []
  let last = 0
  let n = 0
  INLINE.lastIndex = 0
  let match
  while ((match = INLINE.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index))
    const key = keyBase + '_i' + n++
    if (match[1] !== undefined) {
      const ikey = imageKey(match[2])
      out.push(
        h(ResizableImage, {
          key,
          src: assetUrl(ctx.mapId, match[2]),
          alt: match[1] || '',
          path: ikey,
          size: ctx.imageSizes ? ctx.imageSizes[ikey] : null,
          onSize: ctx.onImageSize ? (s, prev) => ctx.onImageSize(ikey, s, prev) : null,
          onPushHistory: ctx.pushHistory,
          showHandle: Boolean(ctx.showHandle),
          handleSize: ctx.handleSize || 14,
          maxW: ctx.maxImgWidth || 420,
          maxH: 220,
        }),
      )
    } else if (match[3] !== undefined) {
      const html = renderMath(match[3], true)
      out.push(html ? h('span', { key, style: { display: 'block', margin: '6px 0' }, dangerouslySetInnerHTML: { __html: html } }) : h('span', { key }, match[0]))
    } else if (match[4] !== undefined) {
      const html = renderMath(match[4], false)
      out.push(html ? h('span', { key, style: { pointerEvents: 'none' }, dangerouslySetInnerHTML: { __html: html } }) : h('span', { key }, match[0]))
    } else if (match[5] !== undefined) {
      const target = ctx.cardsById && ctx.cardsById.get(match[5])
      out.push(
        h(
          'span',
          {
            key,
            title: target ? plainText(target).slice(0, 240) : '引用已失效',
            onClick: (e) => {
              e.stopPropagation()
              if (target && ctx.onOpenCard) ctx.onOpenCard(target.id)
            },
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: '0 6px',
              margin: '0 2px',
              borderRadius: 999,
              fontSize: '0.88em',
              background: target ? ctx.accent + '22' : 'rgba(255,90,90,.14)',
              border: '1px solid ' + (target ? ctx.accent + '55' : 'rgba(255,90,90,.4)'),
              color: target ? ctx.accent : '#f06565',
              cursor: target ? 'pointer' : 'default',
              whiteSpace: 'nowrap',
            },
          },
          target ? (plainText(target).split('\n')[0] || match[5]).slice(0, 18) : '引用失效',
        ),
      )
    } else if (match[6] !== undefined) {
      out.push(h('strong', { key, style: { fontWeight: 700 } }, match[6]))
    } else if (match[7] !== undefined) {
      out.push(h('span', { key, style: { textDecoration: 'line-through', opacity: 0.72 } }, match[7]))
    } else if (match[8] !== undefined) {
      out.push(h('em', { key, style: { fontStyle: 'italic' } }, match[8]))
    } else if (match[9] !== undefined) {
      out.push(
        h(
          'code',
          {
            key,
            style: {
              fontFamily: 'ui-monospace, Consolas, monospace',
              fontSize: '0.9em',
              padding: '1px 5px',
              borderRadius: 4,
              background: 'rgba(127,127,127,.18)',
            },
          },
          match[9],
        ),
      )
    }
    last = INLINE.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function plainText(card) {
  return String((card && card.text) || '')
}

/** 拆出标题行与正文行（标题只取首行开头的 #）。 */
export function splitCardText(text) {
  const raw = String(text || '')
  const lines = raw.split('\n')
  const m = /^(#{1,6})\s+(.*)$/.exec(lines[0] || '')
  if (!m) return { level: 0, title: '', body: raw }
  return { level: m[1].length, title: m[2], body: lines.slice(1).join('\n').replace(/^\n+/, '') }
}

export function renderInline(text, ctx) {
  return inlineNodes(String(text || ''), ctx || { cardsById: new Map(), mapId: '' }, 'i')
}

/** 表格：连续的 | ... | 行，第二行是 |---|---| 时识别为表头。 */
function isTableRow(line) {
  return /^\s*\|.*\|\s*$/.test(line)
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

function renderTable(lines, ctx, opts, key) {
  const rows = lines.map(splitRow)
  const hasHeader = rows.length > 1 && rows[1].every((cell) => /^:?-{2,}:?$/.test(cell))
  const header = hasHeader ? rows[0] : null
  const body = hasHeader ? rows.slice(2) : rows
  const cellStyle = { border: '1px solid ' + (opts.borderColor || 'rgba(127,127,140,.35)'), padding: '4px 7px', fontSize: (opts.fontSize || 14) - 1, verticalAlign: 'top' }
  return h(
    'table',
    { key, style: { borderCollapse: 'collapse', margin: '6px 0', width: '100%' } },
    header
      ? h('thead', null, h('tr', null, header.map((cell, i) => h('th', { key: i, style: { ...cellStyle, background: 'rgba(127,127,140,.14)', textAlign: 'left', fontWeight: 600 } }, inlineNodes(cell, ctx, key + 'h' + i)))))
      : null,
    h('tbody', null,
      body.map((row, ri) =>
        h('tr', { key: ri }, row.map((cell, ci) => h('td', { key: ci, style: cellStyle }, inlineNodes(cell, ctx, key + 'c' + ri + '_' + ci)))),
      ),
    ),
  )
}
export function renderBody(text, ctx, opts = {}) {
  const lines = String(text || '').split('\n')
  const blocks = []
  let i = 0
  let key = 0
  const fontSize = opts.fontSize || 14
  const color = opts.color || 'inherit'
  const lineHeight = opts.lineHeight || 1.62

  const pushParagraph = (buf) => {
    if (!buf.length) return
    blocks.push(
      h('div', { key: 'p' + key++, style: { margin: '3px 0', fontSize, lineHeight, color, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, inlineNodes(buf.join('\n'), ctx, 'p' + key)),
    )
  }

  let para = []
  while (i < lines.length) {
    const line = lines[i]
    if (/^\s*$/.test(line)) {
      pushParagraph(para)
      para = []
      i++
      continue
    }
    if (isTableRow(line)) {
      pushParagraph(para)
      para = []
      const tableLines = []
      while (i < lines.length && isTableRow(lines[i])) {
        tableLines.push(lines[i])
        i++
      }
      if (tableLines.length >= 2) {
        blocks.push(renderTable(tableLines, ctx, { ...opts, fontSize, borderColor: opts.borderColor }, 't' + key++))
      } else {
        para.push(...tableLines)
      }
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      pushParagraph(para)
      para = []
      const items = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''))
        i++
      }
      blocks.push(
        h(
          'ul',
          { key: 'u' + key++, style: { margin: '4px 0', paddingLeft: 18, fontSize, lineHeight, color } },
          items.map((item, idx) => h('li', { key: idx, style: { margin: '2px 0' } }, inlineNodes(item, ctx, 'li' + idx))),
        ),
      )
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      pushParagraph(para)
      para = []
      const items = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''))
        i++
      }
      blocks.push(
        h(
          'ol',
          { key: 'o' + key++, style: { margin: '4px 0', paddingLeft: 20, fontSize, lineHeight, color } },
          items.map((item, idx) => h('li', { key: idx, style: { margin: '2px 0' } }, inlineNodes(item, ctx, 'ol' + idx))),
        ),
      )
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      pushParagraph(para)
      para = []
      const items = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*>\s?/, ''))
        i++
      }
      blocks.push(
        h(
          'div',
          {
            key: 'q' + key++,
            style: {
              margin: '6px 0',
              padding: '4px 0 4px 10px',
              borderLeft: '2px solid ' + (opts.accent || '#7aa2ff') + '88',
              color,
              opacity: 0.92,
              fontSize: fontSize - 0.5,
              lineHeight,
            },
          },
          inlineNodes(items.join('\n'), ctx, 'q' + key),
        ),
      )
      continue
    }
    if (/^\s*\$\$/.test(line) && line.trim().endsWith('$$') && line.trim().length > 4) {
      pushParagraph(para)
      para = []
      const tex = line.trim().slice(2, -2)
      const html = renderMath(tex, true)
      blocks.push(html ? h('div', { key: 'm' + key++, dangerouslySetInnerHTML: { __html: html } }) : h('div', { key: 'm' + key++ }, line))
      i++
      continue
    }
    para.push(line)
    i++
  }
  pushParagraph(para)
  return blocks
}





