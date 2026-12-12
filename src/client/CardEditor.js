/**
 * 卡片编辑面：所见即所得的「文字 + 公式原子」。
 *
 * 内部不再用 textarea：正文里的 `$...$` / `$$...$$` 直接渲染成符号本身（KaTeX），
 * 存回文件时再序列化成原来的 markdown-lite 源码，所以数据格式一点没变。
 *
 * 复杂度控制在这里：
 *   · 公式是 contenteditable=false 的原子节点，光标跨过去、退格整块删，都靠浏览器原生行为；
 *   · 只改公式的显示方式，`**粗**`、列表、表格这些语法照旧按原文显示（不是所见即所得）；
 *   · 外层 div 只在挂载时灌一次 innerHTML，之后靠 onInput 序列化回源，避免每敲一个字就重置光标。
 *
 * 图片的「改大小 / 看大图」两个控件也只在这里出现：图片外面包一层 span，右下角拖大小、
 * 右上角看大图，跟展示态的图解卡是同一套手势（拖、Shift 自由、双击复位、Esc 取消）。
 */
const React = require('react')
const h = React.createElement

import { renderMath, imageKey } from './rich.js'
import { matchFormula, buildFormula, formTitle } from './formulaForms.js'

const TOKEN = /!\[([^\]]*)\]\(([^)\s]+)\)|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
function esc(text) {
  return String(text || '').replace(/[&<>"']/g, (c) => ESCAPES[c])
}

// 把手里的双向斜箭头（10×10）与「看大图」的四个角（24×24，和 ui.js 的 fit 图标同一条路径）
const HANDLE_SVG =
  '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.7 2.7L7.3 7.3M2.7 2.7H5.1M2.7 2.7V5.1M7.3 7.3H4.9M7.3 7.3V4.9" fill="none" stroke="#0d0d0f" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const ZOOM_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'

/**
 * 编辑面里的一张图。
 * `data-img` 保留原文路径（存回源码时一个字符都不改），src 用规范路径
 * （`![](./assets/x.png)` 这种带 `./` 的也要能加载出来）。
 */
function imageHtml(mapId, rawPath, sizes, controls) {
  const key = imageKey(rawPath)
  const src = '/dsh-mindmap/api/asset?id=' + encodeURIComponent(mapId || '') + '&path=' + encodeURIComponent(key)
  // 单独缩过的图片：编辑面也按同样的尺寸显示，别一进编辑就跳回默认大小
  const s = sizes && Array.isArray(sizes[key]) ? sizes[key] : null
  const style = s && Number(s[0]) > 0 && Number(s[1]) > 0 ? ' style="width:' + Math.round(s[0]) + 'px;height:' + Math.round(s[1]) + 'px;max-width:none;max-height:none"' : ''
  const img = '<img data-img="' + esc(rawPath) + '" src="' + esc(src) + '" contenteditable="false" class="mm-img" alt="" draggable="false"' + style + '>'
  if (!controls) return img
  return (
    '<span data-imgwrap="' + esc(key) + '" contenteditable="false" class="mm-imgwrap">' +
    img +
    '<button type="button" tabindex="-1" class="mm-imgctl" data-mm-img-handle="' + esc(key) + '" data-mm-keep-edit="1" title="拖动改大小（Shift 自由拉伸，双击复位）">' +
    HANDLE_SVG +
    '</button>' +
    '<button type="button" tabindex="-1" class="mm-imgctl" data-mm-imgzoom="' + esc(src) + '" data-mm-keep-edit="1" title="看大图">' +
    ZOOM_SVG +
    '</button>' +
    '</span>'
  )
}

const IMG_MIN_W = 40
const IMG_MIN_H = 20
const IMG_MAX_SIZE = 1600
const clampSize = (v, lo) => Math.max(lo, Math.min(IMG_MAX_SIZE, v))

/**
 * 拖编辑面里某张图的右下角把手。
 *
 * 尺寸直接改在 `img` 的 style 上（不重灌 innerHTML，光标不丢），松手才写回 card.imgSizes。
 * 位移换算看「渲染宽 ÷ 布局宽」：画布 zoom、固定尺寸卡的内容缩放都在里面。
 */
function beginImgDrag(wrap, handleEl, down, cbRef) {
  const img = wrap.querySelector('img[data-img]')
  if (!img) return
  const key = wrap.getAttribute('data-imgwrap') || ''
  const baseW = Math.max(1, img.offsetWidth)
  const baseH = Math.max(1, img.offsetHeight)
  // 图还没加载出来（宽度 0）：别拖，不然会按 40×20 写一个瞎尺寸回去
  if (baseW < 8 || baseH < 8) return
  const state = { x: down.clientX, y: down.clientY, w: baseW, h: baseH, ratio: baseH / baseW, moved: false }
  const originalStyle = img.getAttribute('style') || ''
  const prevCursor = document.body.style.cursor
  document.body.style.cursor = 'nwse-resize'

  const label = document.createElement('span')
  label.className = 'mm-imgsize-live'
  label.textContent = Math.round(baseW) + ' × ' + Math.round(baseH)
  wrap.appendChild(label)

  const paint = (w, h) => {
    img.style.width = Math.round(w) + 'px'
    img.style.height = Math.round(h) + 'px'
    img.style.maxWidth = 'none'
    img.style.maxHeight = 'none'
    label.textContent = Math.round(w) + ' × ' + Math.round(h)
  }
  const restore = () => {
    if (originalStyle) img.setAttribute('style', originalStyle)
    else img.removeAttribute('style')
  }
  const teardown = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    window.removeEventListener('keydown', esc, true)
    document.body.style.cursor = prevCursor
    if (label.parentNode) label.parentNode.removeChild(label)
    if (handleEl) handleEl.removeAttribute('data-dragging')
  }
  const move = (ev) => {
    const rect = img.getBoundingClientRect()
    const scale = Math.max(0.02, rect.width / Math.max(1, img.offsetWidth))
    const dx = (ev.clientX - state.x) / scale
    const dy = (ev.clientY - state.y) / scale
    state.x = ev.clientX
    state.y = ev.clientY
    if (!state.moved && Math.abs(dx) + Math.abs(dy) > 0.6) {
      state.moved = true
      if (handleEl) handleEl.setAttribute('data-dragging', '1')
      const cb = cbRef.current
      if (cb.onPushHistory) cb.onPushHistory()
    }
    if (!state.moved) return
    let nw
    let nh
    if (ev.shiftKey) {
      // Shift = 自由拉伸（允许变形）
      nw = clampSize(state.w + dx, IMG_MIN_W)
      nh = clampSize(state.h + dy, IMG_MIN_H)
    } else if (Math.abs(dx) >= Math.abs(dy)) {
      nw = clampSize(state.w + dx, IMG_MIN_W)
      nh = nw * state.ratio
    } else {
      nh = clampSize(state.h + dy, IMG_MIN_H)
      nw = nh / state.ratio
    }
    state.w = nw
    state.h = nh
    paint(nw, nh)
  }
  const up = () => {
    const moved = state.moved
    const next = [Math.round(state.w), Math.round(state.h)]
    teardown()
    if (!moved) {
      restore()
      return
    }
    const cb = cbRef.current
    if (cb.onImgSize) cb.onImgSize(key, next, { prev: [Math.round(baseW), Math.round(baseH)] })
  }
  const esc = (ev) => {
    if (ev.key !== 'Escape') return
    ev.stopPropagation()
    ev.preventDefault()
    state.moved = false
    restore()
    teardown()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
  window.addEventListener('keydown', esc, true)
}

function atomHtml(tex, display) {
  const inner = renderMath(tex, display) || esc(tex)
  return (
    '<span data-tex="' + esc(tex) + '"' + (display ? ' data-display="1"' : '') + ' contenteditable="false" class="mm-math" title="点一下改公式（右键直接改写法）">' + inner + '</span>'
  )
}

/** 源码 → 可编辑 HTML（公式变原子，换行变 <br>）。`controls` 为真时给图片挂上缩放/看大图控件。 */
export function sourceToHtml(text, mapId, sizes, controls) {
  const src = String(text || '')
  let out = ''
  let last = 0
  TOKEN.lastIndex = 0
  let m
  while ((m = TOKEN.exec(src))) {
    if (m.index > last) out += esc(src.slice(last, m.index)).replace(/\n/g, '<br>')
    if (m[2] !== undefined) out += imageHtml(mapId, m[2], sizes, controls)
    else if (m[3] !== undefined) out += atomHtml(m[3], true)
    else out += atomHtml(m[4], false)
    last = TOKEN.lastIndex
  }
  if (last < src.length) out += esc(src.slice(last)).replace(/\n/g, '<br>')
  return out
}

/** 编辑 HTML → 源码（原子还原成 $...$，<br> 还原成换行）。 */
export function htmlToSource(root) {
  if (!root) return ''
  let out = ''
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        out += child.nodeValue
        continue
      }
      if (child.nodeType !== 1) continue
      if (child.hasAttribute('data-img')) {
        out += '![](' + child.getAttribute('data-img') + ')'
        continue
      }
      if (child.hasAttribute('data-tex')) {
        const tex = child.getAttribute('data-tex')
        const wrap = child.getAttribute('data-display') === '1' ? '$$' : '$'
        out += wrap + tex + wrap
        continue
      }
      if (child.tagName === 'BR') {
        out += '\n'
        continue
      }
      // 浏览器按 Enter 可能生成 <div>/<p>：当作换行处理
      if (child.tagName === 'DIV' || child.tagName === 'P') {
        if (out && !out.endsWith('\n')) out += '\n'
        walk(child)
        continue
      }
      walk(child)
    }
  }
  walk(root)
  return out
}

/* ---------------------------------------------------------------- 公式改写法 */

const FORMULA_HINT = '上下限 / 底数 / 电荷写在花括号里：\\int_{0}^{1}、\\sum_{k=1}^{n}、\\ce{Fe^2+}'
// 表单模式下不需要教写法：只在格子里填内容
const FORM_HINT = '直接填数字或式子：0、n、x^2、\\infty；要改整条写法点下面的「高级」'

// 同一时刻只开一个小窗：换卡片、换公式都先把旧的关掉
let formulaEditor = null

/**
 * 点编辑面里的公式 → 弹出「改写法」小窗。
 *
 * 为什么是浮窗，而不是「把公式变回 `$…$` 原地编辑」：
 * 原地展开会让正文里露出 LaTeX 原文，而且符号面板不抢焦点（`pointerdown` 里 preventDefault），
 * 一边展开一边点符号会插进 `$…$` 里变成嵌套美元符。浮窗只改这一颗原子的 `data-tex` + 内部 HTML，
 * 周围文字、光标、撤销栈都不动，还能随手给实时预览。
 *
 * 位置用 body 级 `position:fixed`：画布的 zoom/pan 在祖先层、卡片又是 overflow:hidden，
 * 挂卡片里会被裁掉；挂 body 上才是屏幕坐标。
 */
function openFormulaEditor(atom, cb, opts = {}) {
  if (formulaEditor) formulaEditor.close()
  const before = atom.getAttribute('data-tex') || ''
  const display = atom.getAttribute('data-display') === '1'
  // 能认出形状就给表单（改上下限 / 底数 / 价数不用写 LaTeX）；右键进来或认不出才给写法框
  const matched = opts.raw ? null : matchFormula(before)
  const values = matched ? Object.assign({}, matched.values) : {}
  let tex = before
  let rawMode = !matched

  const box = document.createElement('div')
  box.className = 'mm-math-edit'
  box.setAttribute('data-mm-formula', '1')
  // 编辑面失焦时靠这个属性认出「点的是小窗，不是收工」（和符号面板同一套约定）
  box.setAttribute('data-mm-keep-edit', '1')

  const preview = document.createElement('div')
  preview.className = 'mm-math-edit-preview'

  const input = document.createElement('textarea')
  input.className = 'mm-math-edit-input'
  input.rows = 2
  input.spellcheck = false
  input.value = before

  const hint = document.createElement('div')
  hint.className = 'mm-math-edit-hint'
  hint.textContent = FORMULA_HINT

  // 表单区：一格一个中文标签（下限 / 上限 / 被积式…），填数字就行
  const formBox = document.createElement('div')
  formBox.className = 'mm-math-form'
  const advBtn = document.createElement('button')
  advBtn.type = 'button'
  advBtn.className = 'mm-math-adv'
  advBtn.textContent = '高级：直接写写法'

  const row = document.createElement('div')
  row.className = 'mm-math-edit-row'

  let closed = false
  const handle = {}
  const close = () => {
    if (closed) return
    closed = true
    document.removeEventListener('pointerdown', onOutside, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('resize', close)
    if (box.parentNode) box.parentNode.removeChild(box)
    if (formulaEditor === handle) formulaEditor = null
  }

  const paint = () => {
    const html = tex.trim() ? renderMath(tex, display) : ''
    preview.innerHTML = html || ''
    if (!html) preview.textContent = tex.trim() ? '写法有问题，检查花括号有没有配对' : '空公式 = 删掉这颗符号'
    // KaTeX 出错时自己会画成红字（throwOnError:false），这里再给外框一个红边，看得更清楚
    preview.setAttribute('data-bad', !html || html.includes('katex-error') ? '1' : '0')
  }

  /** 把 textarea 里的写法写回原子。`refocus` 只在键盘/按钮触发时为真：
   *  点外面时不能抢焦点，否则画布刚接到的这次点击会落空。 */
  const writeBack = (refocus) => {
    if (!atom.isConnected) {
      close()
      return
    }
    const next = tex.trim()
    const nextSibling = atom.nextSibling
    if (!next) {
      // 清空 = 删掉这颗公式
      if (cb.pushHistory) cb.pushHistory()
      if (atom.parentNode) atom.parentNode.removeChild(atom)
      cb.onChange()
      close()
      if (refocus) cb.focus(null, nextSibling)
      return
    }
    if (next !== before) {
      if (cb.pushHistory) cb.pushHistory()
      atom.setAttribute('data-tex', next)
      if (display) atom.setAttribute('data-display', '1')
      atom.innerHTML = renderMath(next, display) || esc(next)
      cb.onChange()
    }
    close()
    if (refocus) cb.focus(atom)
  }

  const removeAtom = () => {
    if (!atom.isConnected) {
      close()
      return
    }
    if (cb.pushHistory) cb.pushHistory()
    const next = atom.nextSibling
    if (atom.parentNode) atom.parentNode.removeChild(atom)
    cb.onChange()
    close()
    cb.focus(null, next)
  }

  const onOutside = (e) => {
    if (box.contains(e.target)) return
    // 点外面：改过就当「应用」，别让人白改一遍；没改直接收
    writeBack(false)
  }
  const onWheel = (e) => {
    if (box.contains(e.target)) return
    // 滚轮在缩放画布，位置马上就对不上了：先落盘再收
    writeBack(false)
  }

  const onKeyDown = (e) => {
    e.stopPropagation()
    // 中文输入法组字中的 Enter 是选词，不能当「应用」
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      cb.focus(atom)
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      writeBack(true)
    }
  }

  const makeButton = (label, cls, onPress) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'mm-math-edit-btn' + (cls ? ' ' + cls : '')
    btn.textContent = label
    // 别把焦点从 textarea 抢走（否则刚敲的字还没组完就失焦）
    btn.addEventListener('pointerdown', (e) => e.preventDefault())
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onPress()
    })
    return btn
  }
  const fieldInputs = []
  if (matched) {
    const head = document.createElement('div')
    head.className = 'mm-math-form-head'
    head.textContent = formTitle(matched.form, values) + ' · 改下面几格就行'
    formBox.appendChild(head)
    for (const field of matched.form.fields) {
      const line = document.createElement('label')
      line.className = 'mm-math-field'
      const name = document.createElement('span')
      name.textContent = field.label
      const el = document.createElement('input')
      el.type = 'text'
      el.spellcheck = false
      el.value = values[field.key] || ''
      el.addEventListener('input', () => {
        values[field.key] = el.value
        tex = buildFormula(matched.form, values)
        paint()
      })
      el.addEventListener('keydown', onKeyDown)
      line.appendChild(name)
      line.appendChild(el)
      formBox.appendChild(line)
      fieldInputs.push(el)
    }
  }

  // 认不出形状 / 想手写时才展开这一档
  const showRaw = (focusIt) => {
    rawMode = true
    formBox.style.display = 'none'
    advBtn.style.display = 'none'
    input.style.display = 'block'
    hint.style.display = 'block'
    input.value = tex
    if (focusIt) {
      input.focus()
      try {
        input.setSelectionRange(input.value.length, input.value.length)
      } catch (error) {
        /* 极老的浏览器没有 setSelectionRange */
      }
    }
  }
  advBtn.addEventListener('pointerdown', (e) => e.preventDefault())
  advBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    showRaw(true)
  })

  row.appendChild(makeButton('删除', 'is-danger', removeAtom))
  row.appendChild(makeButton('取消', '', () => {
    close()
    cb.focus(atom)
  }))
  row.appendChild(makeButton('应用', 'is-primary', () => writeBack(true)))

  box.appendChild(preview)
  if (matched) {
    box.appendChild(formBox)
    box.appendChild(advBtn)
  }
  box.appendChild(input)
  box.appendChild(hint)
  box.appendChild(row)
  document.body.appendChild(box)

  // 贴着公式下方；放不下就翻到上方，再不行夹在视口里
  const place = () => {
    const rect = atom.getBoundingClientRect()
    const size = box.getBoundingClientRect()
    const pad = 8
    const left = Math.min(Math.max(pad, rect.left), Math.max(pad, window.innerWidth - size.width - pad))
    let top = rect.bottom + 10
    if (top + size.height > window.innerHeight - pad) top = rect.top - size.height - 10
    if (top < pad) top = Math.max(pad, window.innerHeight - size.height - pad)
    box.style.left = Math.round(left) + 'px'
    box.style.top = Math.round(top) + 'px'
  }
  // 先把「小窗开着」记下来，再抢焦点：编辑面的 onBlur 一看这个变量就知道不是收工
  formulaEditor = handle
  handle.close = close

  paint()
  if (rawMode) {
    input.style.display = 'block'
    hint.textContent = FORMULA_HINT
    input.focus()
    // 光标停在末尾：改上下限不用先全选，直接退格改数字就行
    try {
      input.setSelectionRange(input.value.length, input.value.length)
    } catch (error) {
      /* 极老的浏览器没有 setSelectionRange */
    }
  } else {
    input.style.display = 'none'
    hint.textContent = FORM_HINT
    // 表单：光标落在第一格并全选，直接打就把占位字母换掉了
    if (fieldInputs.length) {
      fieldInputs[0].focus()
      fieldInputs[0].select()
    }
  }
  // 量尺寸要放在显隐都定下来之后：先量再藏，会按 textarea 还在时的高度去定位
  place()

  input.addEventListener('input', () => {
    tex = input.value
    paint()
  })
  input.addEventListener('keydown', onKeyDown)
  // 点预览 / 空白区别把焦点从输入框拿走（否则光标一飘就没法接着打字了）
  box.addEventListener('pointerdown', (e) => {
    if (e.target === input || e.target.tagName === 'INPUT') return
    e.preventDefault()
  })
  document.addEventListener('pointerdown', onOutside, true)
  window.addEventListener('wheel', onWheel, true)
  window.addEventListener('resize', close)

  return handle
}

export default function CardEditor({ card, mapId, editorApi, onChangeText, onCommit, style, placeholder, dataAttrs, onImgSize, onPushHistory, onZoomImage, imgHandleSize = 14, imgZoomSize = 18 }) {
  const ref = React.useRef(null)
  const composing = React.useRef(false)
  const savedRange = React.useRef(null)
  // 图片控件只在有 onImgSize 时挂（正文卡的图）；图解卡的图在图注上面，走 FigureImage
  const imgControls = Boolean(onImgSize)
  // 回调每次都可能是新函数：放 ref 里，事件监听不必跟着重装
  const imgCb = React.useRef({})
  imgCb.current = { onImgSize, onPushHistory, onZoomImage }

  const sync = React.useCallback(() => {
    const root = ref.current
    if (!root) return
    const src = htmlToSource(root)
    lastSource.current = src
    onChangeText(card.id, src)
  }, [card.id, onChangeText])

  const saveSelection = React.useCallback(() => {
    const root = ref.current
    const sel = window.getSelection()
    if (!root || !sel || !sel.rangeCount) return
    const range = sel.getRangeAt(0)
    if (root.contains(range.startContainer) && root.contains(range.endContainer)) savedRange.current = range.cloneRange()
  }, [])

  /** 改完公式把光标放回正文：`after` 之后 / `before` 之前（没有就落到末尾）。 */
  const focusInEditor = React.useCallback((after, before) => {
    const root = ref.current
    const sel = window.getSelection()
    if (!root || !sel) return
    const range = document.createRange()
    if (after && after.isConnected) {
      range.setStartAfter(after)
      range.collapse(true)
    } else if (before && before.isConnected) {
      range.setStartBefore(before)
      range.collapse(true)
    } else {
      range.selectNodeContents(root)
      range.collapse(false)
    }
    sel.removeAllRanges()
    sel.addRange(range)
    savedRange.current = range.cloneRange()
    root.focus()
  }, [])

  // 点公式 → 改写法小窗。回调放 ref 里，监听只挂一次（否则每次重渲染都会把开着的窗关掉）
  const formulaCb = React.useRef({})
  formulaCb.current = {
    onChange: sync,
    focus: focusInEditor,
    pushHistory: () => {
      const cb = imgCb.current
      if (cb.onPushHistory) cb.onPushHistory()
    },
  }

  React.useEffect(() => {
    const root = ref.current
    if (!root) return undefined
    const atomAt = (target) => {
      const atom = target && target.closest ? target.closest('.mm-math') : null
      return atom && root.contains(atom) ? atom : null
    }
    const onPointerDown = (e) => {
      if (e.button !== 0) return
      const atom = atomAt(e.target)
      if (!atom) return
      // 没有可填的格子就别弹窗：那只会变成「给用户看一串 markdown」
      if (!matchFormula(atom.getAttribute('data-tex') || '')) return
      const sel = window.getSelection()
      // 正在跨公式选字（拖选）时别弹窗，那一下是选字不是点它
      if (sel && !sel.isCollapsed) return
      e.preventDefault()
      e.stopPropagation()
      openFormulaEditor(atom, formulaCb.current)
    }
    // 右键公式 = 直接改写法：认不出形状的公式也有个入口，但不占左键
    const onContextMenu = (e) => {
      const atom = atomAt(e.target)
      if (!atom) return
      e.preventDefault()
      e.stopPropagation()
      openFormulaEditor(atom, formulaCb.current, { raw: true })
    }
    root.addEventListener('pointerdown', onPointerDown)
    root.addEventListener('contextmenu', onContextMenu)
    // 有的浏览器 preventDefault(pointerdown) 拦不住随后的 mousedown 默认行为——
    // 那一下会把焦点从小窗的输入框抢回编辑面，表现为「小窗开了但打字打不进去」。
    const onMouseDown = (e) => {
      if (!formulaEditor) return
      const atom = e.target && e.target.closest ? e.target.closest('.mm-math') : null
      if (atom && root.contains(atom)) e.preventDefault()
    }
    root.addEventListener('mousedown', onMouseDown)
    return () => {
      root.removeEventListener('pointerdown', onPointerDown)
      root.removeEventListener('contextmenu', onContextMenu)
      root.removeEventListener('mousedown', onMouseDown)
      if (formulaEditor) formulaEditor.close()
    }
  }, [])

  // 只在挂载时灌一次：之后内容由用户输入，重灌会把光标顶到开头（外部改文本见下面的 effect）
  const lastSource = React.useRef(String(card.text || ''))

  React.useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    root.innerHTML = sourceToHtml(card.text, mapId, card.imgSizes, imgControls)
    root.focus()
    // 光标放到末尾（新建卡直接接着打字）
    const range = document.createRange()
    range.selectNodeContents(root)
    range.collapse(false)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    savedRange.current = range.cloneRange()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 外部（比如「插图」按钮）改了 card.text：编辑面要跟着变，否则用户以为按钮没反应
  React.useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const src = String(card.text || '')
    if (src === lastSource.current) return
    lastSource.current = src
    root.innerHTML = sourceToHtml(src, mapId, card.imgSizes, imgControls)
    const range = document.createRange()
    range.selectNodeContents(root)
    range.collapse(false)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  }, [card.text, mapId])

  // imgSizes 变了（撤销/重做、Agent 改图、别处改了尺寸）：把编辑面里的原子按新尺寸刷一遍。
  // 只改 style，不重灌 innerHTML —— 否则光标会跳回开头。
  React.useLayoutEffect(() => {
    const root = ref.current
    if (!root || !imgControls) return
    const sizes = card.imgSizes && typeof card.imgSizes === 'object' ? card.imgSizes : {}
    for (const img of root.querySelectorAll('img[data-img]')) {
      const s = sizes[imageKey(img.getAttribute('data-img'))]
      if (Array.isArray(s) && Number(s[0]) > 0 && Number(s[1]) > 0) {
        img.style.width = Math.round(s[0]) + 'px'
        img.style.height = Math.round(s[1]) + 'px'
        img.style.maxWidth = 'none'
        img.style.maxHeight = 'none'
      } else {
        img.removeAttribute('style')
      }
    }
  }, [card.imgSizes, imgControls])

  // 编辑面里的图片控件：点右上角看大图、拖右下角改大小、双击把手复位。
  // 走事件代理（内容是一次性 innerHTML，没有 React 子节点），并在根节点上截住事件：
  // 既不让画布把这次按下当成「拖卡片/平移画布」，也不会让编辑面失焦收工。
  React.useEffect(() => {
    const root = ref.current
    if (!root || !imgControls) return undefined

    const wrapOf = (el) => {
      const wrap = el && el.closest ? el.closest('[data-imgwrap]') : null
      return wrap && root.contains(wrap) ? wrap : null
    }

    const onPointerDown = (e) => {
      if (e.button !== 0) return
      const target = e.target
      if (!target || !target.closest) return
      const zoomBtn = target.closest('[data-mm-imgzoom]')
      if (zoomBtn && root.contains(zoomBtn)) {
        e.preventDefault()
        e.stopPropagation()
        if (imgCb.current.onZoomImage) imgCb.current.onZoomImage(zoomBtn.getAttribute('data-mm-imgzoom'))
        return
      }
      const handleEl = target.closest('[data-mm-img-handle]')
      if (!handleEl || !root.contains(handleEl)) return
      e.preventDefault()
      e.stopPropagation()
      const wrap = wrapOf(handleEl)
      if (wrap) beginImgDrag(wrap, handleEl, e, imgCb)
    }

    // 双击把手 = 复位成自适应尺寸（跟展示态的图解卡一致）
    const onDoubleClick = (e) => {
      const target = e.target
      const handleEl = target && target.closest ? target.closest('[data-mm-img-handle]') : null
      if (!handleEl || !root.contains(handleEl)) return
      e.preventDefault()
      e.stopPropagation()
      const wrap = wrapOf(handleEl)
      const img = wrap && wrap.querySelector('img[data-img]')
      if (!img) return
      img.removeAttribute('style')
      if (imgCb.current.onPushHistory) imgCb.current.onPushHistory()
      if (imgCb.current.onImgSize) imgCb.current.onImgSize(wrap.getAttribute('data-imgwrap') || '', null, null)
    }

    root.addEventListener('pointerdown', onPointerDown)
    root.addEventListener('dblclick', onDoubleClick)
    return () => {
      root.removeEventListener('pointerdown', onPointerDown)
      root.removeEventListener('dblclick', onDoubleClick)
    }
  }, [card.id, imgControls])

  React.useEffect(() => {
    if (!editorApi) return
    editorApi.current = {
      el: ref.current,
      /** 在光标处插入一段源码（$...$ 会变成符号原子）。 */
      insert(text) {
        const root = ref.current
        if (!root) return
        const sel = window.getSelection()
        let range = null
        if (sel && sel.rangeCount && root.contains(sel.anchorNode)) range = sel.getRangeAt(0)
        else if (savedRange.current && root.contains(savedRange.current.startContainer)) range = savedRange.current.cloneRange()
        if (!range) {
          range = document.createRange()
          range.selectNodeContents(root)
          range.collapse(false)
        }
        const m = /^\$\$([\s\S]+)\$\$$/.exec(text) || /^\$([\s\S]+)\$$/.exec(text)
        let node
        if (m) {
          node = document.createElement('span')
          node.setAttribute('data-tex', m[1])
          if (text.startsWith('$$')) node.setAttribute('data-display', '1')
          node.setAttribute('contenteditable', 'false')
          node.className = 'mm-math'
          node.innerHTML = renderMath(m[1], text.startsWith('$$')) || esc(m[1])
        } else {
          node = document.createTextNode(text)
        }
        range.deleteContents()
        range.insertNode(node)
        const after = document.createRange()
        after.setStartAfter(node)
        after.collapse(true)
        sel.removeAllRanges()
        sel.addRange(after)
        savedRange.current = after.cloneRange()
        root.focus()
        sync()
        // 返回插进去的节点：符号面板插完要拿它弹「可修改的值」小窗
        return node
      },
      /**
       * 给刚插入（或已经存在）的公式弹「可修改的值」小窗。
       * 认不出形状就不弹——别为了单字符符号打扰人。
       */
      editFormula(node) {
        if (!node || node.nodeType !== 1 || !node.isConnected) return
        const tex = node.getAttribute('data-tex')
        if (tex === null) return
        if (!matchFormula(tex)) return
        openFormulaEditor(node, formulaCb.current)
      },
      focus() {
        const root = ref.current
        if (root) root.focus()
      },
      source() {
        return htmlToSource(ref.current)
      },
    }
    return () => {
      editorApi.current = null
    }
  }, [editorApi, sync])

  return h('div', {
    ...(dataAttrs || {}),
    ref,
    'data-mm-editor': card.id,
    'data-source': String(card.text || ''),
    contentEditable: true,
    suppressContentEditableWarning: true,
    spellCheck: false,
    onInput: () => {
      if (!composing.current) sync()
      const root = ref.current
      if (root) root.setAttribute('data-source', htmlToSource(root))
      saveSelection()
    },
    onCompositionStart: () => {
      composing.current = true
    },
    onCompositionEnd: () => {
      composing.current = false
      sync()
      saveSelection()
    },
    onKeyDown: (e) => {
      e.stopPropagation()
      if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
        e.preventDefault()
        sync()
        onCommit(card.id)
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        document.execCommand('insertLineBreak')
        sync()
      }
      saveSelection()
    },
    onKeyUp: saveSelection,
    onMouseUp: saveSelection,
    onFocus: saveSelection,
    onBlur: (e) => {
      const next = e.relatedTarget
      // 公式小窗开着：这次失焦是去改公式，不是收工（不依赖 relatedTarget，Safari 上它可能是 null）
      if (formulaEditor) return
      // 点符号面板不算收工：面板里的输入框会抢焦点，但用户还在编辑这张卡
      if (next && next.closest && (next.closest('[data-mm-symbols]') || next.closest('[data-mm-keep-edit]'))) return
      onCommit(card.id)
    },
    onPaste: (e) => {
      const text = e.clipboardData && e.clipboardData.getData('text/plain')
      if (!text) return
      e.preventDefault()
      document.execCommand('insertText', false, text)
      sync()
    },
    style: {
      minWidth: 260,
      minHeight: 34,
      boxSizing: 'border-box',
      outline: 'none',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      lineHeight: 1.55,
      // 图片控件按画布缩放反向补偿（画布缩到 30% 时 14px 的把手只剩 4px，点不到）
      ...(imgControls ? { '--mm-img-handle': Math.round(imgHandleSize) + 'px', '--mm-img-zoom': Math.round(imgZoomSize) + 'px' } : {}),
      ...style,
    },
    'data-placeholder': placeholder || '',
  })
}


