/**
 * 绘图板：导图顶栏右上角「绘图」打开的一块纸。
 *
 * 三件事：在纸上画（画笔 / 荧光笔 / 直线 / 箭头 / 矩形 / 椭圆 / 文字 / 橡皮 / 选择）、
 * 套内置模板或自制模板、画完「添加到」画布 / 模版 / 草稿。
 *
 * 纸坐标是 1200×900（见 draw/model.js），屏幕上按可用区域等比缩放；所有元素都能选中、
 * 拖动、擦掉 —— 模板只是预先摆好的元素，不是只读背景。
 */
const React = require('react')
const h = React.createElement

import { Icon, ToolButton, TextField } from './ui.js'
import { useEnv } from './env/index.js'
import {
  BG_STYLES,
  PALETTE,
  PAPER_H,
  PAPER_W,
  TOOLS,
  WIDTHS,
  clamp,
  clampItem,
  cloneItem,
  cloneItems,
  groupBox,
  hitItem,
  inkCount,
  moveItem,
  newDoc,
  newId,
  normalizeDoc,
  pickItem,
  placeDelta,
} from './draw/model.js'
import { paintDoc, paintItems } from './draw/paint.js'
import { TEMPLATE_GROUPS, TEMPLATE_TABLE_GROUP, tableItems } from './draw/templates.js'
import {
  listDrawDrafts,
  listDrawTemplates,
  removeDrawDraft,
  removeDrawTemplate,
  saveDrawDraft,
  saveDrawTemplate,
} from './api.js'

const FALLBACK_ACCENT = '#7aa2ff'
const PANEL = '#14151a'
const BORDER = 'rgba(127,127,140,.24)'
const TEXT = '#e8e9ee'
const MUTED = '#8b90a0'
const FONT = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif'
const CACHE_PREFIX = 'dsh-mindmap:draw:'

const TOOL_ICON = {
  select: 'cursor',
  pen: 'draw',
  marker: 'marker',
  line: 'shapeLine',
  arrow: 'shapeArrow',
  polyline: 'polyline',
  rect: 'shapeRect',
  ellipse: 'shapeCircle',
  text: 'textT',
  eraser: 'eraser',
}

const TABS = [
  { id: 'builtin', name: '模版库' },
  { id: 'mine', name: '我的模版' },
  { id: 'drafts', name: '草稿' },
]

/* ---------------------------------------------------------------- 小工具 */

function cacheKeyOf(mapId) {
  return CACHE_PREFIX + String(mapId || '')
}

function fmt(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const diff = (Date.now() - date.getTime()) / 1000
  if (diff < 60) return '刚刚'
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前'
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前'
  if (diff < 86400 * 7) return Math.floor(diff / 86400) + ' 天前'
  return date.toLocaleDateString()
}

/** 把当前画布渲成 PNG dataURL（缩略图之外唯一需要位图的地方：落到导图画布 / 下载）。 */
function renderPng(doc, scale = 2) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(PAPER_W * scale)
  canvas.height = Math.round(PAPER_H * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('这台浏览器开不了画布')
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  paintDoc(ctx, doc)
  return canvas.toDataURL('image/png')
}

/** 打开绘图板时把上次没放到画布上的草稿接回来（刷新 / 关掉面板都不丢）。 */
function readCache(mapId) {
  try {
    const raw = window.localStorage.getItem(cacheKeyOf(mapId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const doc = normalizeDoc(parsed && parsed.doc)
    if (!doc.items.length) return null
    return {
      doc,
      title: String((parsed && parsed.title) || ''),
      draftId: String((parsed && parsed.draftId) || ''),
    }
  } catch {
    return null
  }
}

/** Shift：直线/箭头吸到 45° 的整数倍，矩形/椭圆变正方形/圆。 */
function snapEnd(start, point, shift, type) {
  let x = point.x
  let y = point.y
  if (shift) {
    const dx = point.x - start.x
    const dy = point.y - start.y
    if (type === 'line' || type === 'arrow') {
      const length = Math.hypot(dx, dy)
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
      x = start.x + Math.cos(angle) * length
      y = start.y + Math.sin(angle) * length
    } else {
      const size = Math.max(Math.abs(dx), Math.abs(dy))
      x = start.x + (dx < 0 ? -size : size)
      y = start.y + (dy < 0 ? -size : size)
    }
  }
  return { x: clamp(x, 0, PAPER_W), y: clamp(y, 0, PAPER_H) }
}

function defaultDraftName() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return '草稿 ' + (now.getMonth() + 1) + '/' + now.getDate() + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes())
}

/* ---------------------------------------------------------------- 主组件 */

export default function DrawingBoard({ mapId, accent: accentProp, onClose, onAddToCanvas }) {
  const env = useEnv()
  const compact = env.compact
  const accent = accentProp || FALLBACK_ACCENT

  // 本地缓存只在第一次渲染时读一次；false 表示「读过了，没有」
  const startRef = React.useRef(undefined)
  if (startRef.current === undefined) startRef.current = readCache(mapId) || false
  const start = startRef.current || null

  const docRef = React.useRef(null)
  if (docRef.current === null) docRef.current = start ? start.doc : newDoc('grid')

  const past = React.useRef([])
  const future = React.useRef([])
  const previewRef = React.useRef(null)
  const dragRef = React.useRef(null)
  const hoverRef = React.useRef(null)
  const rafRef = React.useRef(0)
  const canvasRef = React.useRef(null)
  const stageRef = React.useRef(null)
  const textElRef = React.useRef(null)
  const textDraftRef = React.useRef(null)
  const cacheTimer = React.useRef(0)
  const cacheDoneRef = React.useRef(false)
  const keyRef = React.useRef(null)
  // 模板「待放置」：items 在选中的那一刻就拿好，点在纸上哪就贴哪
  const placingRef = React.useRef(null)
  const ghostRef = React.useRef(null)
  // 折线：正在画的那一条（元素已经在 doc.items 里，这里只记指针和收尾状态）
  const polyRef = React.useRef(null)

  const [docVer, setDocVer] = React.useState(0)
  const [tool, setTool] = React.useState('pen')
  const [color, setColor] = React.useState(PALETTE[0].value)
  const [width, setWidth] = React.useState(4)
  const [fit, setFit] = React.useState(0.7)
  const [selId, setSelId] = React.useState(null)
  const [textDraft, setTextDraft] = React.useState(null)
  const [title, setTitle] = React.useState(start ? start.title : '')
  const [draftId, setDraftId] = React.useState(start ? start.draftId : '')
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [drawer, setDrawer] = React.useState(null)
  const [dialog, setDialog] = React.useState(null)
  const [placing, setPlacing] = React.useState(null)
  const [polyActive, setPolyActive] = React.useState(false)
  const [templateGroup, setTemplateGroup] = React.useState('solid')
  const [tableRows, setTableRows] = React.useState(4)
  const [tableCols, setTableCols] = React.useState(3)
  const [busy, setBusy] = React.useState('')
  const [toast, setToast] = React.useState(start ? { text: '已恢复上次没放进画布的绘图', at: Date.now() } : null)
  const [myTemplates, setMyTemplates] = React.useState(null)
  const [drafts, setDrafts] = React.useState(null)
  const [listBusy, setListBusy] = React.useState('')
  const [listError, setListError] = React.useState('')

  const tablePreviewItems = React.useMemo(() => tableItems(tableRows, tableCols), [tableRows, tableCols])
  placingRef.current = placing

  const fitRef = React.useRef(fit)
  fitRef.current = fit
  const toolRef = React.useRef(tool)
  toolRef.current = tool
  const selIdRef = React.useRef(selId)
  selIdRef.current = selId
  const titleRef = React.useRef(title)
  titleRef.current = title
  const draftIdRef = React.useRef(draftId)
  draftIdRef.current = draftId

  const notify = React.useCallback((text) => setToast({ text, at: Date.now() }), [])
  const bump = React.useCallback(() => setDocVer((n) => n + 1), [])

  /* ------------------------------------------------------------ 画布渲染 */

  const paint = React.useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const scale = fitRef.current || 1
    const dpr = Math.min(2.5, window.devicePixelRatio || 1)
    const bw = Math.max(1, Math.round(PAPER_W * scale * dpr))
    const bh = Math.max(1, Math.round(PAPER_H * scale * dpr))
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw
      canvas.height = bh
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0)
    const selected = selIdRef.current ? docRef.current.items.find((item) => item.id === selIdRef.current) || null : null
    const pending = placingRef.current
    const ghostPoint = ghostRef.current
    let ghost = null
    if (pending && ghostPoint) {
      const delta = placeDelta(pending.items, ghostPoint)
      ghost = { items: pending.items, dx: delta.dx, dy: delta.dy }
    }
    paintDoc(ctx, docRef.current, {
      preview: previewRef.current,
      selected,
      ring: toolRef.current === 'eraser' ? hoverRef.current : null,
      ghost,
    })
  }, [])

  const paintRef = React.useRef(paint)
  paintRef.current = paint

  const requestPaint = React.useCallback(() => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      paintRef.current()
    })
  }, [])

  React.useEffect(() => {
    requestPaint()
  }, [docVer, fit, selId, tool, placing, requestPaint])

  React.useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    },
    [],
  )

  // 适配：整张纸要完整落在舞台里（留一圈余地给阴影和手抖）
  React.useEffect(() => {
    const stage = stageRef.current
    if (!stage) return undefined
    const report = () => {
      const w = stage.clientWidth
      const hgt = stage.clientHeight
      if (!w || !hgt) return
      const pad = compact ? 12 : 64
      const next = Math.max(0.16, Math.min((w - pad * 2) / PAPER_W, (hgt - pad * 2) / PAPER_H))
      setFit((prev) => (Math.abs(prev - next) < 0.002 ? prev : next))
    }
    report()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(report)
    ro.observe(stage)
    return () => ro.disconnect()
  }, [compact])

  /* ------------------------------------------------------------ 本地缓存 */

  const writeCache = React.useCallback(() => {
    if (cacheDoneRef.current) return
    try {
      window.localStorage.setItem(
        cacheKeyOf(mapId),
        JSON.stringify({ doc: docRef.current, title: titleRef.current, draftId: draftIdRef.current }),
      )
    } catch {
      /* 本地存储满了也不能让正在画的东西崩掉 */
    }
  }, [mapId])

  const scheduleCache = React.useCallback(() => {
    clearTimeout(cacheTimer.current)
    cacheTimer.current = setTimeout(writeCache, 450)
  }, [writeCache])

  React.useEffect(() => {
    scheduleCache()
  }, [docVer, scheduleCache])

  React.useEffect(() => {
    scheduleCache()
  }, [title, draftId, scheduleCache])

  React.useEffect(
    () => () => {
      clearTimeout(cacheTimer.current)
      writeCache()
    },
    [writeCache],
  )

  /* ------------------------------------------------------------ 历史 */

  const snapshot = () => ({ bg: docRef.current.bg, items: cloneItems(docRef.current.items) })

  const markHistory = () => {
    past.current.push(snapshot())
    if (past.current.length > 60) past.current.shift()
    future.current = []
  }

  const applySnapshot = (snapshotValue) => {
    docRef.current = { ...docRef.current, bg: snapshotValue.bg, items: cloneItems(snapshotValue.items) }
    // 撤销/重做会把正在画的折线整条换掉，指针也一并作废
    polyRef.current = null
    previewRef.current = null
    setPolyActive(false)
    setSelId(null)
    bump()
    scheduleCache()
    requestPaint()
  }

  const undo = (isRedo) => {
    if (isRedo) {
      const next = future.current.pop()
      if (!next) return
      past.current.push(snapshot())
      applySnapshot(next)
    } else {
      const prev = past.current.pop()
      if (!prev) return
      future.current.push(snapshot())
      applySnapshot(prev)
    }
  }

  /* ------------------------------------------------------------ 选中 / 文字 */

  const deleteSelected = () => {
    const id = selIdRef.current
    if (!id) return
    markHistory()
    docRef.current.items = docRef.current.items.filter((item) => item.id !== id)
    setSelId(null)
    bump()
    scheduleCache()
    requestPaint()
    notify('已删除，Ctrl+Z 可以撤回')
  }

  const openTextAt = (x, y, existing) => {
    const draft = existing
      ? { id: existing.id, x: existing.x, y: existing.y, value: existing.text, size: existing.size || 30 }
      : { id: null, x, y, value: '', size: 30 }
    textDraftRef.current = draft
    setTextDraft(draft)
  }

  const closeText = (commit) => {
    const draft = textDraftRef.current
    textDraftRef.current = null
    setTextDraft(null)
    if (!draft || !commit) return
    const value = String(draft.value || '').replace(/\s+$/, '')
    const items = docRef.current.items
    const index = draft.id ? items.findIndex((item) => item.id === draft.id) : -1
    if (!value) {
      if (index >= 0) {
        markHistory()
        items.splice(index, 1)
        bump()
        scheduleCache()
        requestPaint()
        notify('空文字已移除')
      }
      return
    }
    if (index >= 0 && items[index].text === value) return
    markHistory()
    if (index >= 0) items[index].text = value
    else items.push({ id: newId(), type: 'text', x: draft.x, y: draft.y, text: value, size: draft.size || 30, color, bold: false })
    setSelId(null)
    bump()
    scheduleCache()
    requestPaint()
  }

  React.useEffect(() => {
    if (!textDraft) return
    const el = textElRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [Boolean(textDraft)])

  /* ------------------------------------------------------------ 画布指针 */

  const paperPoint = (e) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const scale = fitRef.current || 1
    return {
      x: clamp((e.clientX - rect.left) / scale, 0, PAPER_W),
      y: clamp((e.clientY - rect.top) / scale, 0, PAPER_H),
    }
  }

  /* ------------------------------------------------------------ 模板放置 */

  /** 点一个模板：进入「待放置」，再在纸上点一下就把整组贴到那儿。 */
  const startPlacing = (name, items) => {
    if (!items || !items.length) {
      notify('这个模板是空的')
      return
    }
    if (polyRef.current) finishPolyline()
    if (textDraftRef.current) closeText(true)
    const pending = { name, items }
    placingRef.current = pending
    ghostRef.current = null
    setPlacing(pending)
    setSelId(null)
    setDrawer(null)
    setMenuOpen(false)
    notify('在纸上点一下放置「' + name + '」')
    requestPaint()
  }

  const cancelPlacing = () => {
    if (!placingRef.current) return
    placingRef.current = null
    ghostRef.current = null
    setPlacing(null)
    requestPaint()
  }

  /**
   * 贴到落点：整组按 placeDelta 平移、换新 id、作为**一步**历史塞进当前纸里。
   * 和手画出来的元素完全一样，之后照样能选中/拖动/擦掉/撤销。
   */
  const commitPlace = (point) => {
    const pending = placingRef.current
    if (!pending) return
    const delta = placeDelta(pending.items, point)
    markHistory()
    for (const item of pending.items) {
      const copy = cloneItem(item)
      copy.id = newId()
      moveItem(copy, delta.dx, delta.dy)
      docRef.current.items.push(copy)
    }
    placingRef.current = null
    ghostRef.current = null
    setPlacing(null)
    bump()
    scheduleCache()
    requestPaint()
    notify('已贴上「' + pending.name + '」，Ctrl+Z 可撤回')
  }

  /* ------------------------------------------------------------ 折线 */

  /** 折线第一下：元素直接进 doc（后面的点追加），抬手/Enter 只是「收笔」。 */
  const startPolyline = (point) => {
    markHistory()
    const item = {
      id: newId(),
      type: 'stroke',
      points: [[point.x, point.y]],
      color,
      width,
      alpha: 1,
      sharp: true,
    }
    docRef.current.items.push(item)
    polyRef.current = item
    previewRef.current = null
    setPolyActive(true)
    setSelId(null)
    bump()
    scheduleCache()
    requestPaint()
  }

  const addPolyPoint = (point) => {
    const item = polyRef.current
    if (!item) return
    const last = item.points[item.points.length - 1]
    if (Math.hypot(point.x - last[0], point.y - last[1]) < 2 / (fitRef.current || 1)) return
    item.points.push([point.x, point.y])
    previewRef.current = null
    bump()
    scheduleCache()
    requestPaint()
  }

  /** 收笔：至少两个点才算一条线；只点了一下就撤销这条空线。 */
  const finishPolyline = () => {
    const item = polyRef.current
    if (!item) return
    polyRef.current = null
    previewRef.current = null
    setPolyActive(false)
    if (item.points.length < 2) {
      docRef.current.items = docRef.current.items.filter((entry) => entry !== item)
    }
    bump()
    scheduleCache()
    requestPaint()
  }

  const cancelPolyline = () => {
    const item = polyRef.current
    if (!item) return
    polyRef.current = null
    previewRef.current = null
    setPolyActive(false)
    docRef.current.items = docRef.current.items.filter((entry) => entry !== item)
    bump()
    scheduleCache()
    requestPaint()
  }

  const eraseHit = (point, drag) => {
    const tol = (env.touch ? 16 : 9) / (fitRef.current || 1)
    const items = docRef.current.items
    let index = -1
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (hitItem(items[i], point, tol)) {
        index = i
        break
      }
    }
    if (index < 0) return
    if (!drag.started) {
      drag.started = true
      markHistory()
    }
    items.splice(index, 1)
    if (selIdRef.current && !items.some((item) => item.id === selIdRef.current)) setSelId(null)
    bump()
    requestPaint()
  }

  const onPointerDown = (e) => {
    if (e.button != null && e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 老浏览器没有指针捕获也能画，只是手滑出纸会断 */
    }
    if (textDraftRef.current) closeText(true)
    const point = paperPoint(e)
    // 正在放模板：这一下就是落点，不再走画笔/选择
    if (placingRef.current) {
      commitPlace(point)
      return
    }
    const current = toolRef.current
    if (current === 'polyline') {
      if (polyRef.current) addPolyPoint(point)
      else startPolyline(point)
      return
    }
    if (current === 'text') {
      openTextAt(point.x, point.y, null)
      return
    }
    if (current === 'select') {
      const hit = pickItem(docRef.current.items, point, (env.touch ? 16 : 9) / (fitRef.current || 1))
      if (!hit) {
        setSelId(null)
        requestPaint()
        return
      }
      // 已经选中的文字再点一下就直接改（触屏没有双击，这条路必须留）
      if (hit.type === 'text' && selIdRef.current === hit.id) {
        openTextAt(hit.x, hit.y, hit)
        return
      }
      setSelId(hit.id)
      dragRef.current = { kind: 'move', id: hit.id, orig: cloneItem(hit), start: point, started: false }
      requestPaint()
      return
    }
    if (current === 'eraser') {
      const drag = { kind: 'erase', started: false }
      dragRef.current = drag
      eraseHit(point, drag)
      return
    }
    if (current === 'pen' || current === 'marker') {
      markHistory()
      const item = {
        id: newId(),
        type: 'stroke',
        points: [[point.x, point.y]],
        color,
        width: current === 'marker' ? Math.max(10, width * 3.4) : width,
        alpha: current === 'marker' ? 0.3 : 1,
      }
      docRef.current.items.push(item)
      dragRef.current = { kind: 'draw', item, last: point }
      bump()
      requestPaint()
      return
    }
    // 图形：先在预览里跟着手走，抬手才真的落笔（太小的拖动直接丢掉，不记历史）
    const item = {
      id: newId(),
      type: current,
      x1: point.x,
      y1: point.y,
      x2: point.x,
      y2: point.y,
      color,
      width,
      dash: false,
      fill: null,
      radius: current === 'rect' ? 10 : 0,
    }
    previewRef.current = item
    dragRef.current = { kind: 'shape', item, start: point, started: false }
    requestPaint()
  }

  const onPointerMove = (e) => {
    const point = paperPoint(e)
    const drag = dragRef.current
    // 待放置：预览跟着鼠标走（触屏没有悬停，抬手点哪里就贴哪里）
    if (!drag && placingRef.current) {
      ghostRef.current = point
      requestPaint()
      return
    }
    // 折线：从最后一个点到指针拉一条虚线，点一下就落一段
    if (!drag && toolRef.current === 'polyline' && polyRef.current) {
      const item = polyRef.current
      const last = item.points[item.points.length - 1]
      previewRef.current = {
        id: 'poly-preview',
        type: 'stroke',
        points: [last, [point.x, point.y]],
        color: item.color,
        width: item.width,
        dash: true,
        alpha: 0.9,
        sharp: true,
      }
      requestPaint()
      return
    }
    if (!drag) {
      if (toolRef.current === 'eraser') {
        hoverRef.current = { x: point.x, y: point.y, r: Math.max(9, (env.touch ? 15 : 11) / (fitRef.current || 1)) }
        requestPaint()
      }
      return
    }
    if (drag.kind === 'draw') {
      const last = drag.last
      if (Math.hypot(point.x - last.x, point.y - last.y) < 1.2 / (fitRef.current || 1)) return
      drag.item.points.push([point.x, point.y])
      drag.last = point
      requestPaint()
      return
    }
    if (drag.kind === 'shape') {
      const end = snapEnd(drag.start, point, e.shiftKey, drag.item.type)
      drag.item.x2 = end.x
      drag.item.y2 = end.y
      if (!drag.started && (Math.abs(drag.item.x2 - drag.item.x1) > 3 || Math.abs(drag.item.y2 - drag.item.y1) > 3)) {
        drag.started = true
      }
      requestPaint()
      return
    }
    if (drag.kind === 'move') {
      const dx = point.x - drag.start.x
      const dy = point.y - drag.start.y
      if (!drag.started) {
        if (Math.hypot(dx, dy) < 2.5) return
        drag.started = true
        markHistory()
      }
      const next = cloneItem(drag.orig)
      moveItem(next, dx, dy)
      clampItem(next)
      const index = docRef.current.items.findIndex((item) => item.id === drag.id)
      if (index >= 0) docRef.current.items[index] = next
      requestPaint()
      return
    }
    if (drag.kind === 'erase') eraseHit(point, drag)
  }

  const finishDrag = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag) return
    if (drag.kind === 'shape') {
      previewRef.current = null
      const item = drag.item
      if (Math.abs(item.x2 - item.x1) > 3 || Math.abs(item.y2 - item.y1) > 3) {
        markHistory()
        docRef.current.items.push(item)
        bump()
        scheduleCache()
      }
      requestPaint()
      return
    }
    if (drag.kind === 'draw') {
      bump()
      scheduleCache()
      return
    }
    if (drag.kind === 'move' && drag.started) {
      bump()
      scheduleCache()
      return
    }
    if (drag.kind === 'erase' && drag.started) {
      scheduleCache()
    }
  }

  const onPointerUp = () => {
    finishDrag()
  }

  // 指针捕获在个别输入环境会丢（手指滑出窗口、系统手势抢走指针）：
  // 再挂一条 window 上的收尾，finishDrag 自己幂等，多调一次不会出问题。
  const finishRef = React.useRef(finishDrag)
  finishRef.current = finishDrag

  React.useEffect(() => {
    const onUp = () => finishRef.current()
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const onDoubleClick = (e) => {
    // 折线：双击 = 收笔（两次 pointerdown 会把同一个点去重，这里只管结束）
    if (polyRef.current) {
      finishPolyline()
      return
    }
    if (toolRef.current === 'text') return
    const point = paperPoint(e)
    const hit = pickItem(docRef.current.items, point, (env.touch ? 16 : 10) / (fitRef.current || 1))
    if (hit && hit.type === 'text') {
      setTool('select')
      setSelId(hit.id)
      openTextAt(hit.x, hit.y, hit)
    }
  }

  /* ------------------------------------------------------------ 动作 */

  const changeTool = (id) => {
    // 切工具时把没收完的折线收掉（已经是一笔了，不该丢）
    if (polyRef.current) finishPolyline()
    if (placingRef.current) cancelPlacing()
    if (textDraftRef.current) closeText(true)
    setTool(id)
    if (id !== 'select') setSelId(null)
    requestPaint()
  }

  const clearAll = () => {
    if (!docRef.current.items.length) {
      notify('纸上还是空的')
      return
    }
    markHistory()
    docRef.current.items = []
    polyRef.current = null
    previewRef.current = null
    setPolyActive(false)
    setSelId(null)
    bump()
    scheduleCache()
    requestPaint()
    notify('已清空，Ctrl+Z 可以撤回')
  }

  const setPaper = (bg) => {
    if (docRef.current.bg === bg) return
    markHistory()
    docRef.current.bg = bg
    bump()
    scheduleCache()
    requestPaint()
    notify('换成' + (BG_STYLES.find((item) => item.id === bg)?.name || bg) + '纸')
  }

  const applyBg = (bg) => setPaper(bg)

  const openDraft = (draft) => {
    const next = normalizeDoc(draft.doc)
    markHistory()
    docRef.current.bg = next.bg
    docRef.current.items = next.items
    polyRef.current = null
    previewRef.current = null
    setPolyActive(false)
    setTitle(draft.title || '')
    setDraftId(draft.id)
    setSelId(null)
    setDrawer(null)
    bump()
    scheduleCache()
    requestPaint()
    notify('已打开草稿「' + draft.title + '」')
  }

  const addToCanvas = async () => {
    if (!inkCount(docRef.current)) {
      notify('纸上还是空的，先画点什么')
      return
    }
    setBusy('放到画布…')
    try {
      const dataUrl = renderPng(docRef.current, 2)
      await onAddToCanvas({ dataUrl, title: (titleRef.current || '').trim() || '绘图' })
      cacheDoneRef.current = true
      try {
        window.localStorage.removeItem(cacheKeyOf(mapId))
      } catch {
        /* 清不掉也无所谓，下一次打开会再清 */
      }
      onClose()
    } catch (error) {
      setBusy('')
      notify('放不上画布：' + String((error && error.message) || error))
    }
  }

  const downloadPng = () => {
    if (!inkCount(docRef.current)) {
      notify('纸上还是空的，先画点什么')
      return
    }
    try {
      const url = renderPng(docRef.current, 2)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = ((titleRef.current || '绘图').replace(/[\\/:*?"<>|]/g, '_') || '绘图') + '.png'
      anchor.click()
      notify('已导出 PNG')
    } catch (error) {
      notify('导出失败：' + String((error && error.message) || error))
    }
  }

  /* ------------------------------------------------------------ 草稿 / 模版 */

  const loadMyTemplates = React.useCallback(async () => {
    setListBusy('读取中…')
    setListError('')
    try {
      const data = await listDrawTemplates()
      setMyTemplates(Array.isArray(data.templates) ? data.templates : [])
    } catch (error) {
      setListError(String((error && error.message) || error))
      setMyTemplates([])
    } finally {
      setListBusy('')
    }
  }, [])

  const loadDrafts = React.useCallback(async () => {
    setListBusy('读取中…')
    setListError('')
    try {
      const data = await listDrawDrafts()
      setDrafts(Array.isArray(data.drafts) ? data.drafts : [])
    } catch (error) {
      setListError(String((error && error.message) || error))
      setDrafts([])
    } finally {
      setListBusy('')
    }
  }, [])

  const openDrawer = (tab) => {
    setMenuOpen(false)
    setDrawer(tab)
    setListError('')
    if (tab === 'mine' && myTemplates === null) loadMyTemplates()
    if (tab === 'drafts' && drafts === null) loadDrafts()
  }

  const openNameDialog = (kind) => {
    setMenuOpen(false)
    const fallback = kind === 'draft' ? defaultDraftName() : '我的模版'
    setDialog({ kind, name: (titleRef.current || '').trim() || fallback })
  }

  const doSaveDraft = async (name) => {
    setDialog(null)
    setBusy('保存中…')
    try {
      const data = await saveDrawDraft({ id: draftIdRef.current || undefined, mapId, title: name, doc: docRef.current })
      const item = data.draft
      setDraftId(item.id)
      draftIdRef.current = item.id
      setDrafts((list) => (list ? [item, ...list.filter((entry) => entry.id !== item.id)] : list))
      notify('已存到草稿箱')
    } catch (error) {
      notify('保存失败：' + String((error && error.message) || error))
    } finally {
      setBusy('')
    }
  }

  const doSaveTemplate = async (name) => {
    setDialog(null)
    setBusy('保存中…')
    try {
      const data = await saveDrawTemplate({ title: name, doc: docRef.current })
      const item = data.template
      // 列表还没读过就整份拉一次，别让「刚存的那个」把别的模版顶掉
      if (myTemplates === null) loadMyTemplates()
      else setMyTemplates((list) => (list ? [item, ...list.filter((entry) => entry.id !== item.id)] : [item]))
      setDrawer('mine')
      notify('已存进「我的模版」')
    } catch (error) {
      notify('保存失败：' + String((error && error.message) || error))
    } finally {
      setBusy('')
    }
  }

  const submitDialog = () => {
    const current = dialog
    if (!current || current.kind === 'confirm') return
    const name = String(current.name || '').trim().slice(0, 60) || '未命名'
    if (current.kind === 'template') doSaveTemplate(name)
    else doSaveDraft(name)
  }

  const doDelete = async () => {
    const current = dialog
    setDialog(null)
    if (!current || current.kind !== 'confirm') return
    setBusy('删除中…')
    try {
      if (current.what === 'draft') {
        await removeDrawDraft(current.id)
        setDrafts((list) => (list ? list.filter((entry) => entry.id !== current.id) : list))
        if (draftIdRef.current === current.id) setDraftId('')
      } else {
        await removeDrawTemplate(current.id)
        setMyTemplates((list) => (list ? list.filter((entry) => entry.id !== current.id) : list))
      }
      notify('已删除')
    } catch (error) {
      notify('删除失败：' + String((error && error.message) || error))
    } finally {
      setBusy('')
    }
  }

  const askDelete = (what, item) => {
    setDialog({ kind: 'confirm', what, id: item.id, name: item.title })
  }

  /* ------------------------------------------------------------ 键盘 */

  keyRef.current = {
    menuOpen,
    drawer,
    dialog,
    placing,
    polyActive,
    selId,
    onClose,
    notify,
    undo,
    changeTool,
    deleteSelected,
    cancelPlacing,
    finishPolyline,
    cancelPolyline,
    requestPaint,
    setColor,
  }

  React.useEffect(() => {
    const onKey = (e) => {
      const state = keyRef.current
      if (!state) return
      const tag = (e.target && e.target.tagName) || ''
      const typing = tag === 'INPUT' || tag === 'TEXTAREA'
      // 绘图板是模态的：别让身后的画布收到 Ctrl+Z / Delete / 空格
      if (!typing) e.stopPropagation()
      if (typing) return
      const mod = e.ctrlKey || e.metaKey
      const key = String(e.key || '').toLowerCase()
      if (mod && key === 'z') {
        e.preventDefault()
        state.undo(Boolean(e.shiftKey))
        return
      }
      if (mod && key === 'y') {
        e.preventDefault()
        state.undo(true)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        if (state.placing) {
          state.cancelPlacing()
          return
        }
        if (state.menuOpen) {
          setMenuOpen(false)
          return
        }
        if (state.dialog) {
          setDialog(null)
          return
        }
        if (state.drawer) {
          setDrawer(null)
          return
        }
        if (state.polyActive) {
          state.cancelPolyline()
          return
        }
        if (state.selId) {
          setSelId(null)
          state.requestPaint()
          return
        }
        state.onClose()
        return
      }
      if (e.key === 'Enter' && state.polyActive) {
        e.preventDefault()
        state.finishPolyline()
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!state.selId) return
        e.preventDefault()
        state.deleteSelected()
        return
      }
      if (!mod && !e.altKey && key.length === 1) {
        const found = TOOLS.find((item) => item.key.toLowerCase() === key)
        if (found) {
          e.preventDefault()
          state.changeTool(found.id)
          return
        }
        const index = Number(key)
        if (index >= 1 && index <= PALETTE.length) {
          e.preventDefault()
          state.setColor(PALETTE[index - 1].value)
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /* ------------------------------------------------------------ 浮层计时 */

  React.useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 2400)
    return () => clearTimeout(timer)
  }, [toast])

  /* ------------------------------------------------------------ 渲染 */

  const total = inkCount(docRef.current)
  const canUndo = past.current.length > 0
  const canRedo = future.current.length > 0
  const paperWidth = Math.max(80, Math.round(PAPER_W * fit))
  const paperHeight = Math.max(60, Math.round(PAPER_H * fit))
  const toolbarHeight = compact ? 38 : 32

  const topBar = h(
    'div',
    {
      style: {
        flex: '0 0 auto',
        display: 'flex',
        alignItems: 'center',
        gap: compact ? 6 : 8,
        padding: compact ? '7px 10px' : '9px 14px',
        borderBottom: '1px solid ' + BORDER,
        background: 'rgba(16,17,22,.94)',
        position: 'relative',
        zIndex: 6,
      },
    },
    h(ToolButton, {
      icon: 'back',
      title: '关闭绘图板（画的东西会先存在本机）',
      onClick: onClose,
    }),
    h(
      'div',
      { style: { display: compact ? 'none' : 'flex', alignItems: 'center', gap: 7, flex: '0 0 auto', color: MUTED } },
      h(Icon, { name: 'draw', size: 17, color: accent }),
      h('span', { style: { fontSize: 13, fontWeight: 600, letterSpacing: 0.2 } }, '绘图板'),
      h('span', { style: { fontSize: 11, color: 'rgba(139,144,160,.7)' } }, '· ' + total + ' 笔'),
    ),
    h('input', {
      'data-mm-draw-title': '1',
      value: title,
      placeholder: '未命名绘图',
      onChange: (e) => setTitle(e.target.value),
      onKeyDown: (e) => {
        e.stopPropagation()
        if (e.key === 'Enter') e.currentTarget.blur()
      },
      style: {
        minWidth: 0,
        flex: '1 1 auto',
        maxWidth: compact ? 'none' : 300,
        height: toolbarHeight,
        padding: '0 8px',
        borderRadius: 8,
        border: '1px solid transparent',
        background: 'transparent',
        color: TEXT,
        fontSize: compact ? 16 : 14,
        fontWeight: 600,
        outline: 'none',
      },
      onFocus: (e) => (e.currentTarget.style.border = '1px solid ' + accent + '88'),
      onBlur: (e) => (e.currentTarget.style.border = '1px solid transparent'),
    }),
    h('div', { style: { flex: '1 1 auto' } }),
    h(ToolButton, {
      icon: 'gallery',
      label: compact ? undefined : '模版',
      title: '模版库 / 我的模版',
      active: drawer === 'builtin' || drawer === 'mine',
      onClick: () => (drawer ? setDrawer(null) : openDrawer('builtin')),
    }),
    h(ToolButton, {
      icon: 'folder',
      label: compact ? undefined : '草稿',
      title: '草稿箱',
      active: drawer === 'drafts',
      onClick: () => (drawer ? setDrawer(null) : openDrawer('drafts')),
    }),
    h(
      'button',
      {
        type: 'button',
        'data-mm-draw-add': '1',
        title: '画完了：放到画布 / 存成模版 / 存到草稿',
        onClick: () => setMenuOpen((value) => !value),
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          height: compact ? 38 : 32,
          flex: '0 0 auto',
          padding: '0 12px',
          borderRadius: 8,
          border: '1px solid ' + accent + 'cc',
          background: accent,
          color: '#0b0c10',
          fontSize: 13,
          fontWeight: 700,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          boxShadow: '0 4px 14px ' + accent + '33',
        },
      },
      h(Icon, { name: 'plus', size: 15, color: '#0b0c10' }),
      '添加到',
      h(Icon, { name: 'chevDown', size: 13, color: '#0b0c10' }),
    ),
  )

  const stage = h(
    'div',
    {
      ref: stageRef,
      style: {
        position: 'relative',
        flex: '1 1 auto',
        minWidth: 0,
        minHeight: 0,
        display: 'grid',
        placeItems: 'center',
        overflow: 'hidden',
        padding: compact ? 8 : 16,
      },
    },
    h(
      'div',
      {
        'data-mm-draw-paper': '1',
        style: {
          position: 'relative',
          width: paperWidth + 'px',
          height: paperHeight + 'px',
          borderRadius: 10,
          overflow: 'hidden',
          background: '#ffffff',
          boxShadow: '0 24px 70px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.07)',
          touchAction: 'none',
        },
      },
      h('canvas', {
        ref: canvasRef,
        'data-mm-draw-canvas': '1',
        style: {
          display: 'block',
          width: '100%',
          height: '100%',
          touchAction: 'none',
          cursor: placing ? 'copy' : tool === 'select' ? 'default' : 'crosshair',
        },
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel: onPointerUp,
        onPointerLeave: () => {
          hoverRef.current = null
          ghostRef.current = null
          if (polyRef.current) previewRef.current = null
          requestPaint()
        },
        onDoubleClick,
      }),
      textDraft
        ? h('textarea', {
            ref: textElRef,
            'data-mm-draw-text': '1',
            value: textDraft.value,
            placeholder: '输入文字',
            onPointerDown: (e) => e.stopPropagation(),
            onChange: (e) => {
              const next = { ...(textDraftRef.current || textDraft), value: e.target.value }
              textDraftRef.current = next
              setTextDraft(next)
            },
            onKeyDown: (e) => {
              e.stopPropagation()
              if (e.key === 'Escape') {
                e.preventDefault()
                closeText(false)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                closeText(true)
              }
            },
            onBlur: () => closeText(true),
            style: {
              position: 'absolute',
              left: Math.round(Math.min(textDraft.x * fit, Math.max(0, paperWidth - 104))) + 'px',
              top: Math.round(Math.min(textDraft.y * fit, Math.max(0, paperHeight - 34))) + 'px',
              width:
                Math.max(
                  96,
                  Math.min(
                    paperWidth - Math.round(textDraft.x * fit) - 4,
                    Math.max(140, 320 * fit),
                  ),
                ) + 'px',
              height:
                Math.round(
                  Math.max(
                    24,
                    String(textDraft.value || '').split('\n').length * Math.max(11, textDraft.size * fit) * 1.35 + 6,
                  ),
                ) + 'px',
              padding: 0,
              margin: 0,
              border: '1px dashed ' + accent,
              borderRadius: 3,
              background: 'rgba(255,255,255,.93)',
              color,
              font: '400 ' + Math.max(11, Math.round(textDraft.size * fit)) + 'px/1.35 ' + FONT,
              resize: 'none',
              outline: 'none',
              overflow: 'hidden',
              boxShadow: '0 6px 18px rgba(0,0,0,.2)',
              zIndex: 2,
            },
          })
        : null,
      total === 0 && !textDraft
        ? h(
            'div',
            {
              style: {
                position: 'absolute',
                left: 0,
                right: 0,
                top: '50%',
                transform: 'translateY(-50%)',
                textAlign: 'center',
                color: '#aab4c4',
                pointerEvents: 'none',
                fontSize: compact ? 12 : 13,
                lineHeight: 1.7,
              },
            },
            h('div', { style: { fontWeight: 600 } }, '选个工具，在纸上画点什么'),
            h(
              'div',
              { style: { fontSize: 11.5, opacity: 0.78 } },
              compact ? '也可以从「模版」贴一个现成的图' : '也可以从「模版」贴现成的图（几何体 / 函数 / 电路 / 化学器皿…）；画完点「添加到」→ 画布 / 模版 / 草稿',
            ),
          )
        : null,
    ),
    !compact
      ? h(
          'div',
          { style: { position: 'absolute', left: '50%', bottom: 12, transform: 'translateX(-50%)', zIndex: 3, maxWidth: 'calc(100% - 24px)' } },
          h(Palette, { color, width, onColor: setColor, onWidth: setWidth, accent }),
        )
      : null,
    // 待放模板：跟着鼠标的那点提示 + 取消（触屏没有悬停，靠这条说明知道下一步点纸）
    placing
      ? h(
          'div',
          {
            'data-mm-draw-placing': '1',
            style: {
              position: 'absolute',
              left: '50%',
              top: compact ? 8 : 12,
              transform: 'translateX(-50%)',
              zIndex: 5,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              maxWidth: 'calc(100% - 24px)',
              padding: '5px 6px 5px 12px',
              borderRadius: 999,
              background: 'rgba(20,21,26,.96)',
              border: '1px solid ' + accent + '66',
              boxShadow: '0 10px 26px rgba(0,0,0,.45)',
              fontSize: 12,
              color: TEXT,
              whiteSpace: 'nowrap',
            },
          },
          h(Icon, { name: 'plus', size: 13, color: accent }),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, '点纸面放置「' + placing.name + '」'),
          h(
            'button',
            {
              type: 'button',
              onClick: cancelPlacing,
              style: {
                height: 26,
                padding: '0 9px',
                borderRadius: 7,
                border: '1px solid ' + BORDER,
                background: 'rgba(127,127,140,.14)',
                color: '#cfd5e2',
                fontSize: 12,
                cursor: 'pointer',
              },
            },
            '取消',
          ),
        )
      : null,
    // 折线进行中：提示继续点，触屏没有 Enter，必须给「完成 / 取消」按钮
    polyActive && !placing
      ? h(
          'div',
          {
            'data-mm-draw-poly': '1',
            style: {
              position: 'absolute',
              left: '50%',
              top: compact ? 8 : 12,
              transform: 'translateX(-50%)',
              zIndex: 5,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              maxWidth: 'calc(100% - 24px)',
              padding: '5px 6px 5px 12px',
              borderRadius: 999,
              background: 'rgba(20,21,26,.96)',
              border: '1px solid ' + accent + '66',
              boxShadow: '0 10px 26px rgba(0,0,0,.45)',
              fontSize: 12,
              color: TEXT,
              whiteSpace: 'nowrap',
            },
          },
          h(Icon, { name: 'polyline', size: 13, color: accent }),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, '折线：继续点纸面加点'),
          h(
            'button',
            {
              type: 'button',
              onClick: finishPolyline,
              style: {
                height: 26,
                padding: '0 9px',
                borderRadius: 7,
                border: '1px solid ' + accent + '88',
                background: accent + '26',
                color: '#eef0f6',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              },
            },
            '完成',
          ),
          h(
            'button',
            {
              type: 'button',
              onClick: cancelPolyline,
              style: {
                height: 26,
                padding: '0 9px',
                borderRadius: 7,
                border: '1px solid ' + BORDER,
                background: 'rgba(127,127,140,.14)',
                color: '#cfd5e2',
                fontSize: 12,
                cursor: 'pointer',
              },
            },
            '取消',
          ),
        )
      : null,
    // 选中一个元素后的操作条：触屏没有 Delete 键，删除必须点得到
    selId
      ? h(
          'div',
          {
            style: {
              position: 'absolute',
              right: compact ? 8 : 14,
              top: compact ? 8 : 12,
              zIndex: 4,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 6px 5px 10px',
              borderRadius: 10,
              background: 'rgba(20,21,26,.95)',
              border: '1px solid ' + BORDER,
              boxShadow: '0 10px 26px rgba(0,0,0,.4)',
            },
          },
          h('span', { style: { fontSize: 11.5, color: MUTED, whiteSpace: 'nowrap' } }, '已选中'),
          h(
            'button',
            {
              type: 'button',
              title: '删除选中的元素（Delete）',
              onClick: deleteSelected,
              style: {
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                height: 28,
                padding: '0 9px',
                borderRadius: 7,
                border: '1px solid rgba(240,101,101,.4)',
                background: 'rgba(240,101,101,.12)',
                color: '#ff9a9a',
                fontSize: 12,
                cursor: 'pointer',
              },
            },
            h(Icon, { name: 'trash', size: 12 }),
            '删除',
          ),
        )
      : null,
  )

  const main = h(
    'div',
    { style: { flex: '1 1 auto', minHeight: 0, display: 'flex' } },
    !compact
      ? h(
          'div',
          { style: { flex: '0 0 auto', display: 'flex', alignItems: 'center', padding: '14px 0 14px 14px' } },
          h(ToolRail, {
            tool,
            onTool: changeTool,
            canUndo,
            canRedo,
            onUndo: undo,
            onRedo: () => undo(true),
            onClear: clearAll,
            accent,
          }),
        )
      : null,
    stage,
  )

  const bottomDock = compact
    ? h(
        'div',
        {
          style: {
            flex: '0 0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: '6px 10px',
            paddingBottom: 8,
            background: 'rgba(16,17,22,.94)',
            borderTop: '1px solid ' + BORDER,
          },
        },
        h(Palette, { color, width, onColor: setColor, onWidth: setWidth, accent, compact }),
        h(ToolRail, {
          tool,
          onTool: changeTool,
          canUndo,
          canRedo,
          onUndo: undo,
          onRedo: () => undo(true),
          onClear: clearAll,
          accent,
          horizontal: true,
        }),
      )
    : null

  // 每一行都先收起菜单：不然业务弹窗盖上来之后，菜单还挂在底下一层
  const pick = (fn) => () => {
    setMenuOpen(false)
    fn()
  }

  const menuRows = [
    menuRow('canvas', 'image', '添加到画布', '在当前视野中央放一张图解卡', pick(addToCanvas)),
    menuRow('template', 'bookmark', '保存为模版', '以后可以贴到别的纸上', pick(() => openNameDialog('template'))),
    menuRow('draft', 'folder', '保存到草稿', '放进草稿箱，下次接着画', pick(() => openNameDialog('draft'))),
    h('div', { key: 'sep', style: { height: 1, background: BORDER, margin: '4px 8px' } }),
    menuRow('png', 'download', '下载 PNG', '导出成图片文件', pick(downloadPng)),
  ]

  const menuNode = !menuOpen
    ? null
    : compact
      ? h(BoardSheet, { title: '添加到', onClose: () => setMenuOpen(false) }, menuRows)
      : h(
          React.Fragment,
          null,
          h('div', {
            key: 'back',
            style: { position: 'absolute', inset: 0, zIndex: 14 },
            onPointerDown: () => setMenuOpen(false),
          }),
          h(
            'div',
            {
              key: 'menu',
              'data-mm-draw-menu': '1',
              style: {
                position: 'absolute',
                right: 14,
                top: 58,
                width: 268,
                zIndex: 15,
                padding: 6,
                borderRadius: 12,
                background: '#16171c',
                border: '1px solid ' + BORDER,
                boxShadow: '0 20px 50px rgba(0,0,0,.55)',
              },
            },
            menuRows,
          ),
        )

  const drawerNode = !drawer
    ? null
    : h(
        'div',
        {
          style: {
            position: 'absolute',
            inset: 0,
            zIndex: 20,
            display: 'flex',
            justifyContent: 'flex-end',
            background: 'rgba(0,0,0,.42)',
          },
          onPointerDown: (e) => {
            if (e.target === e.currentTarget) setDrawer(null)
          },
        },
        h(
          'div',
          {
            'data-mm-draw-drawer': '1',
            onPointerDown: (e) => e.stopPropagation(),
            style: {
              width: compact ? '100%' : 430,
              maxWidth: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              background: '#14151a',
              borderLeft: compact ? 'none' : '1px solid ' + BORDER,
              boxShadow: '-24px 0 60px rgba(0,0,0,.5)',
            },
          },
          h(
            'div',
            { style: { flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: '1px solid ' + BORDER } },
            h('div', { style: { fontSize: 14, fontWeight: 600 } }, '模版与草稿'),
            h('div', { style: { flex: '1 1 auto' } }),
            h('button', {
              type: 'button',
              onClick: () => setDrawer(null),
              title: '关闭',
              style: {
                width: 32,
                height: 32,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 8,
                border: '1px solid ' + BORDER,
                background: 'transparent',
                color: '#c8ccd6',
                cursor: 'pointer',
              },
            }, h(Icon, { name: 'close', size: 14 })),
          ),
          h(
            'div',
            { style: { flex: '0 0 auto', display: 'flex', gap: 6, padding: '8px 12px', borderBottom: '1px solid ' + BORDER } },
            TABS.map((tab) =>
              h(
                'button',
                {
                  key: tab.id,
                  type: 'button',
                  onClick: () => openDrawer(tab.id),
                  style: {
                    height: 30,
                    padding: '0 12px',
                    borderRadius: 999,
                    border: '1px solid ' + (drawer === tab.id ? accent + '99' : 'transparent'),
                    background: drawer === tab.id ? accent + '22' : 'transparent',
                    color: drawer === tab.id ? TEXT : MUTED,
                    fontSize: 12.5,
                    cursor: 'pointer',
                  },
                },
                tab.name,
              ),
            ),
          ),
          h(
            'div',
            { style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 12, display: 'grid', gap: 10, alignContent: 'start' } },
            drawer === 'builtin'
              ? templateTab({
                  accent,
                  currentBg: docRef.current.bg,
                  onPaper: applyBg,
                  onPick: startPlacing,
                  group: templateGroup,
                  onGroup: setTemplateGroup,
                  rows: tableRows,
                  cols: tableCols,
                  onRows: setTableRows,
                  onCols: setTableCols,
                  previewItems: tablePreviewItems,
                  onTable: () => startPlacing('表格 ' + tableRows + '×' + tableCols, tableItems(tableRows, tableCols)),
                })
              : null,
            drawer === 'mine'
              ? mineTab({
                  accent,
                  items: myTemplates,
                  busy: listBusy,
                  error: listError,
                  onSave: () => openNameDialog('template'),
                  onApply: (template) => startPlacing(template.title, template.doc.items),
                  onDelete: (item) => askDelete('template', item),
                  onReload: loadMyTemplates,
                })
              : null,
            drawer === 'drafts'
              ? draftsTab({
                  accent,
                  items: drafts,
                  busy: listBusy,
                  error: listError,
                  onOpen: openDraft,
                  onDelete: (item) => askDelete('draft', item),
                  onReload: loadDrafts,
                })
              : null,
          ),
        ),
      )

  const dialogNode = !dialog
    ? null
    : h(
        BoardDialog,
        {
          title: dialog.kind === 'confirm' ? '确认删除' : dialog.kind === 'template' ? '保存为模版' : '保存到草稿',
          width: 380,
          onClose: () => setDialog(null),
          footer:
            dialog.kind === 'confirm'
              ? [
                  h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
                  h(ToolButton, { key: 'd', label: '删除', danger: true, onClick: doDelete }),
                ]
              : [
                  h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
                  h(ToolButton, { key: 's', label: '保存', onClick: submitDialog }),
                ],
        },
        dialog.kind === 'confirm'
          ? h('div', { style: { fontSize: 13, color: '#c8ccd6', lineHeight: 1.7 } }, '删除「' + dialog.name + '」？删除后找不回来。')
          : h(
              'div',
              {
                style: { display: 'grid', gap: 8 },
                // 焦点在名字输入框里时，键盘事件被上面那道「输入中放行」让过去了，Esc 得在这里收
                onKeyDown: (e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setDialog(null)
                  }
                },
              },
              h(
                'div',
                { style: { fontSize: 12, color: MUTED, lineHeight: 1.6 } },
                dialog.kind === 'template' ? '会存进「我的模版」，以后画同类图可以直接套。' : '会存进草稿箱，下次从「草稿」里接着画。',
              ),
              h(TextField, {
                value: dialog.name,
                onChange: (value) => setDialog((current) => (current ? { ...current, name: value } : current)),
                autoFocus: true,
                onEnter: submitDialog,
                name: 'draw-name',
              }),
            ),
      )

  return h(
    'div',
    {
      'data-mm-draw': '1',
      style: {
        position: 'absolute',
        inset: 0,
        // 只占画布那一块（Editor 给的定位容器），不是整屏。
        // z 30：压过画布自己的浮动工具条（25），但让顶栏的下拉/抽屉（40+）还能盖上来 ——
        // 绘图时点「外观 / 导出 / 历史版本」不该看起来像没反应。
        zIndex: 30,
        display: 'flex',
        flexDirection: 'column',
        background: '#0b0c10',
        backgroundImage: 'radial-gradient(1100px 520px at 50% -8%, rgba(122,162,255,.10), transparent 70%)',
        color: TEXT,
        font: '13px/1.55 ' + FONT,
        minHeight: 0,
        // 纸的投影别漏到画布区域外面去
        overflow: 'hidden',
      },
    },
    topBar,
    main,
    bottomDock,
    menuNode,
    drawerNode,
    dialogNode,
    busy
      ? h(
          'div',
          {
            style: {
              position: 'absolute',
              left: '50%',
              top: compact ? 64 : 74,
              transform: 'translateX(-50%)',
              zIndex: 40,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 16px',
              borderRadius: 999,
              background: 'rgba(20,21,26,.96)',
              border: '1px solid ' + BORDER,
              boxShadow: '0 14px 34px rgba(0,0,0,.45)',
              fontSize: 12.5,
            },
          },
          h('span', { style: { width: 7, height: 7, borderRadius: 999, background: accent, boxShadow: '0 0 0 3px ' + accent + '33' } }),
          busy,
        )
      : null,
    toast
      ? h(
          'div',
          {
            style: {
              position: 'absolute',
              left: '50%',
              bottom: compact ? 168 : 78,
              transform: 'translateX(-50%)',
              zIndex: 41,
              maxWidth: '90%',
              padding: '8px 14px',
              borderRadius: 999,
              background: 'rgba(26,28,36,.97)',
              border: '1px solid ' + accent + '55',
              color: TEXT,
              fontSize: 12.5,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              boxShadow: '0 16px 40px rgba(0,0,0,.5)',
            },
          },
          toast.text,
        )
      : null,
  )
}

/* ---------------------------------------------------------------- 子组件 */

/**
 * 绘图板里的对话框。
 * 不用 ui.js 的 Modal：那个是 position: fixed 铺满整屏的，会把顶栏和侧栏一起盖住；
 * 绘图板只占画布那一块，所以弹窗也必须是 board 内部的 absolute。
 */
function BoardDialog({ title, children, onClose, footer, width = 380 }) {
  return h(
    'div',
    {
      style: {
        position: 'absolute',
        inset: 0,
        zIndex: 60,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        background: 'rgba(0,0,0,.5)',
      },
      onPointerDown: (e) => {
        if (e.target === e.currentTarget) onClose()
      },
    },
    h(
      'div',
      {
        style: {
          width,
          maxWidth: '100%',
          maxHeight: '100%',
          display: 'flex',
          flexDirection: 'column',
          background: '#17181d',
          color: TEXT,
          border: '1px solid ' + BORDER,
          borderRadius: 14,
          boxShadow: '0 20px 60px rgba(0,0,0,.55)',
          overflow: 'hidden',
          font: '13px/1.6 ' + FONT,
        },
      },
      h(
        'div',
        { style: { flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid ' + BORDER } },
        h('div', { style: { fontWeight: 600 } }, title),
        h(
          'button',
          { type: 'button', onClick: onClose, title: '关闭', style: { background: 'none', border: 'none', color: '#9aa0ad', cursor: 'pointer', padding: 4 } },
          h(Icon, { name: 'close', size: 14 }),
        ),
      ),
      h('div', { style: { flex: '1 1 auto', minHeight: 0, padding: 16, overflowY: 'auto' } }, children),
      footer
        ? h('div', { style: { flex: '0 0 auto', padding: '10px 16px', borderTop: '1px solid ' + BORDER, display: 'flex', justifyContent: 'flex-end', gap: 8 } }, footer)
        : null,
    ),
  )
}

/** 窄屏的「添加到」抽屉：同样是 board 内部 absolute，不铺满整屏。 */
function BoardSheet({ title, children, onClose }) {
  return h(
    'div',
    {
      'data-mm-draw-sheet': '1',
      style: {
        position: 'absolute',
        inset: 0,
        zIndex: 70,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        background: 'rgba(0,0,0,.45)',
      },
      onPointerDown: (e) => {
        if (e.target === e.currentTarget) onClose()
      },
    },
    h(
      'div',
      {
        onPointerDown: (e) => e.stopPropagation(),
        style: {
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '84%',
          background: '#17181d',
          color: TEXT,
          borderTop: '1px solid ' + BORDER,
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          boxShadow: '0 -12px 40px rgba(0,0,0,.5)',
          font: '13px/1.55 ' + FONT,
          overflow: 'hidden',
        },
      },
      h(
        'div',
        { style: { flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + BORDER } },
        h('div', { style: { fontWeight: 600, fontSize: 14 } }, title),
        h('div', { style: { flex: '1 1 auto' } }),
        h(
          'button',
          {
            type: 'button',
            onClick: onClose,
            title: '关闭',
            style: {
              width: 34,
              height: 34,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 9,
              border: '1px solid ' + BORDER,
              background: 'transparent',
              color: '#c8ccd6',
              cursor: 'pointer',
            },
          },
          h(Icon, { name: 'close', size: 15 }),
        ),
      ),
      h(
        'div',
        { style: { flex: '1 1 auto', minHeight: 0, padding: '8px 12px 14px', overflowY: 'auto', display: 'grid', gap: 4, alignContent: 'start' } },
        children,
      ),
    ),
  )
}

function menuRow(key, icon, label, hint, onClick) {
  return h(
    'div',
    {
      key,
      role: 'button',
      onClick: () => onClick(),
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        minHeight: 44,
        padding: '6px 9px',
        borderRadius: 9,
        cursor: 'pointer',
      },
      onPointerEnter: (e) => (e.currentTarget.style.background = 'rgba(127,127,140,.14)'),
      onPointerLeave: (e) => (e.currentTarget.style.background = 'transparent'),
    },
    h(Icon, { name: icon, size: 16, color: '#b9c1cf' }),
    h(
      'div',
      { style: { display: 'grid', gap: 1, flex: '1 1 auto', minWidth: 0 } },
      h('span', { style: { fontSize: 13, color: TEXT } }, label),
      h('span', { style: { fontSize: 11, color: MUTED } }, hint),
    ),
  )
}

/** 工具条：竖着在纸左边（桌面），横着贴底（窄屏）。 */
function ToolRail({ tool, onTool, canUndo, canRedo, onUndo, onRedo, onClear, accent, horizontal }) {
  const button = (opts) =>
    h(
      'button',
      {
        key: opts.key,
        type: 'button',
        title: opts.title,
        'data-mm-draw-tool': opts.key,
        disabled: opts.disabled,
        onClick: opts.onClick,
        style: {
          width: horizontal ? 40 : 38,
          height: horizontal ? 48 : 38,
          flex: '0 0 auto',
          display: 'inline-flex',
          flexDirection: horizontal ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: horizontal ? 2 : 0,
          borderRadius: 10,
          border: '1px solid ' + (opts.active ? accent + 'a0' : 'transparent'),
          background: opts.active ? accent + '26' : 'transparent',
          color: opts.disabled ? 'rgba(154,161,174,.32)' : opts.active ? '#ffffff' : '#9aa1ae',
          cursor: opts.disabled ? 'not-allowed' : 'pointer',
          padding: 0,
          WebkitTapHighlightColor: 'transparent',
        },
      },
      h(Icon, { name: opts.icon, size: opts.size || 18 }),
      // 窄屏没有悬停提示：图标下面必须写名字，否则「哪个是橡皮」全靠猜
      horizontal ? h('span', { style: { fontSize: 9.5, lineHeight: '10px', whiteSpace: 'nowrap' } }, opts.label) : null,
    )

  const items = TOOLS.map((item) =>
    button({
      key: item.id,
      icon: TOOL_ICON[item.id] || 'plus',
      label: item.name,
      title: item.name + ' (' + item.key + ') · ' + item.hint,
      active: tool === item.id,
      onClick: () => onTool(item.id),
    }),
  )

  const divider = h('div', {
    key: 'divider',
    style: horizontal ? { width: 1, height: 26, flex: '0 0 auto', background: BORDER, margin: '0 2px' } : { width: 24, height: 1, background: BORDER, margin: '3px 0' },
  })

  const extras = [
    button({ key: 'undo', icon: 'undo', label: '撤销', title: '撤销 Ctrl+Z', onClick: onUndo, disabled: !canUndo, size: 17 }),
    button({ key: 'redo', icon: 'redo', label: '重做', title: '重做 Ctrl+Shift+Z', onClick: onRedo, disabled: !canRedo, size: 17 }),
    button({ key: 'clear', icon: 'trash', label: '清空', title: '清空（可撤销）', onClick: onClear, size: 17 }),
  ]

  const children = [...items, divider, ...extras]

  if (horizontal) {
    // 窄屏：换行而不是横向滚动 —— 橡皮、文字这些靠后的工具不能藏在屏幕右边
    return h(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 4,
        },
      },
      children,
    )
  }

  return h(
    'div',
    {
      style: {
        width: 50,
        padding: 6,
        borderRadius: 14,
        background: PANEL,
        border: '1px solid ' + BORDER,
        boxShadow: '0 16px 40px rgba(0,0,0,.4)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        // 窗口矮的时候工具条自己滚，别把撤销/清空顶出板子
        maxHeight: '100%',
        overflowY: 'auto',
        scrollbarWidth: 'none',
      },
    },
    children,
  )
}

/** 底部那条：8 个颜色 + 3 档笔宽。 */
function Palette({ color, width, onColor, onWidth, accent, compact }) {
  const colors = PALETTE.map((entry) =>
    h('button', {
      key: entry.value,
      type: 'button',
      title: entry.name,
      onClick: () => onColor(entry.value),
      style: {
        width: 22,
        height: 22,
        flex: '0 0 auto',
        borderRadius: 999,
        background: entry.value,
        border: 'none',
        padding: 0,
        cursor: 'pointer',
        boxShadow:
          entry.value === color
            ? '0 0 0 2px #0b0c10, 0 0 0 3.5px ' + accent
            : '0 0 0 1px rgba(255,255,255,.16)',
      },
    }),
  )
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: compact ? 7 : 9,
        padding: '7px 11px',
        borderRadius: 999,
        background: 'rgba(20,21,26,.96)',
        border: '1px solid ' + BORDER,
        boxShadow: '0 12px 32px rgba(0,0,0,.45)',
        maxWidth: '100%',
        overflowX: 'auto',
        scrollbarWidth: 'none',
      },
    },
    colors,
    h('div', { style: { width: 1, height: 20, flex: '0 0 auto', background: BORDER, margin: '0 2px' } }),
    h(WidthPicker, { value: width, onChange: onWidth, accent, compact }),
  )
}

/** 笔宽三档：细 / 中 / 粗，按钮里那根横线就是这档画出来的粗细。 */
function WidthPicker({ value, onChange, accent, compact }) {
  return h(
    'div',
    { style: { display: 'flex', alignItems: 'center', gap: compact ? 4 : 5, flex: '0 0 auto' } },
    WIDTHS.map((entry) => {
      const active = entry.value === value
      return h(
        'button',
        {
          key: entry.value,
          type: 'button',
          title: '笔宽：' + entry.name,
          onClick: () => onChange(entry.value),
          style: {
            width: compact ? 27 : 30,
            height: compact ? 24 : 26,
            flex: '0 0 auto',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 8,
            border: '1px solid ' + (active ? accent + 'a0' : 'transparent'),
            background: active ? accent + '26' : 'transparent',
            cursor: 'pointer',
            padding: 0,
            WebkitTapHighlightColor: 'transparent',
          },
        },
        h('span', {
          style: {
            display: 'block',
            width: compact ? 15 : 17,
            height: entry.value,
            borderRadius: 999,
            background: active ? '#ffffff' : '#9aa1ae',
          },
        }),
      )
    }),
  )
}

function DrawThumb({ doc, width = 168, height = 126 }) {
  const ref = React.useRef(null)
  React.useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scale = (width / PAPER_W) * dpr
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    paintDoc(ctx, doc)
  }, [doc, width, height])
  return h('canvas', {
    ref,
    style: { display: 'block', width: '100%', height: 'auto', aspectRatio: width + ' / ' + height },
  })
}

function drawerLabel(text) {
  return h('div', { style: { fontSize: 11.5, color: MUTED, letterSpacing: 0.6 } }, text)
}

/** 模板缩略图：按内容包围盒缩放（模板没有「页」，不能按 1200×900 摆）。 */
function FigureThumb({ items, width = 200, height = 150 }) {
  const ref = React.useRef(null)
  React.useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const box = groupBox(items)
    const bw = Math.max(1, box.w)
    const bh = Math.max(1, box.h)
    const scale = Math.max(0.02, Math.min((width - 26) / bw, (height - 26) / bh))
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    ctx.setTransform(
      dpr * scale,
      0,
      0,
      dpr * scale,
      dpr * (width / 2 - cx * scale),
      dpr * (height / 2 - cy * scale),
    )
    // 缩略图缩得小，线按屏幕像素兜个下限，否则 2.4 会缩成 0.6 看不见
    paintItems(ctx, items, { minLine: 1.6 / scale })
  }, [items, width, height])
  return h('canvas', {
    ref,
    style: { display: 'block', width: '100%', height: 'auto', aspectRatio: width + ' / ' + height },
  })
}

function Stepper({ label, value, min, max, onChange }) {
  const btn = (text, next, disabled) =>
    h(
      'button',
      {
        type: 'button',
        onClick: () => onChange(next),
        disabled,
        style: {
          width: 26,
          height: 26,
          borderRadius: 7,
          border: '1px solid ' + BORDER,
          background: 'rgba(127,127,140,.12)',
          color: disabled ? 'rgba(232,233,238,.3)' : TEXT,
          fontSize: 15,
          lineHeight: 1,
          cursor: disabled ? 'default' : 'pointer',
          padding: 0,
        },
      },
      text,
    )
  return h(
    'div',
    { style: { display: 'flex', alignItems: 'center', gap: 6 } },
    h('span', { style: { fontSize: 12, color: MUTED, minWidth: 18 } }, label),
    btn('−', Math.max(min, value - 1), value <= min),
    h('span', { style: { minWidth: 20, textAlign: 'center', fontSize: 13, fontWeight: 600 } }, String(value)),
    btn('+', Math.min(max, value + 1), value >= max),
  )
}

/** 一张模板卡：缩略图 + 名字 + 一句说明；点一下进入「待放置」。 */
function templateCard({ accent, template, onPick }) {
  return h(
    'div',
    {
      key: template.id,
      role: 'button',
      'data-mm-draw-template': template.id,
      title: '点一下，再在纸上点一下放下',
      onClick: () => onPick(template.name, template.items),
      style: { borderRadius: 12, overflow: 'hidden', border: '1px solid ' + BORDER, background: '#1a1b21', cursor: 'pointer' },
      onPointerEnter: (e) => (e.currentTarget.style.borderColor = accent + '88'),
      onPointerLeave: (e) => (e.currentTarget.style.borderColor = BORDER),
    },
    h('div', { style: { background: '#ffffff', lineHeight: 0 } }, h(FigureThumb, { items: template.items, width: 200, height: 150 })),
    h(
      'div',
      { style: { padding: '7px 9px 8px' } },
      h('div', { style: { fontSize: 12.5, fontWeight: 600, color: TEXT } }, template.name),
      h('div', { style: { fontSize: 11, color: MUTED, marginTop: 1 } }, template.hint),
    ),
  )
}

function templateTab({ accent, currentBg, onPaper, onPick, group, onGroup, rows, cols, onRows, onCols, previewItems, onTable }) {
  const chips = BG_STYLES.map((bg) =>
    h(
      'button',
      {
        key: bg.id,
        type: 'button',
        onClick: () => onPaper(bg.id),
        title: bg.hint,
        style: {
          height: 30,
          padding: '0 12px',
          borderRadius: 8,
          border: '1px solid ' + (bg.id === currentBg ? accent + '99' : BORDER),
          background: bg.id === currentBg ? accent + '22' : 'rgba(127,127,140,.1)',
          color: TEXT,
          fontSize: 12,
          cursor: 'pointer',
        },
      },
      bg.name,
    ),
  )

  const groups = [...TEMPLATE_GROUPS, TEMPLATE_TABLE_GROUP]
  const groupChips = groups.map((entry) =>
    h(
      'button',
      {
        key: entry.id,
        type: 'button',
        onClick: () => onGroup(entry.id),
        style: {
          height: 28,
          padding: '0 10px',
          borderRadius: 999,
          border: '1px solid ' + (entry.id === group ? accent + '99' : 'transparent'),
          background: entry.id === group ? accent + '22' : 'rgba(127,127,140,.1)',
          color: entry.id === group ? TEXT : '#a8afbd',
          fontSize: 12,
          cursor: 'pointer',
        },
      },
      entry.name,
    ),
  )

  const active = TEMPLATE_GROUPS.find((entry) => entry.id === group)
  const cards = active
    ? h(
        'div',
        { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
        active.items.map((template) => templateCard({ accent, template, onPick })),
      )
    : null

  const table = h(
    'div',
    { style: { borderRadius: 12, border: '1px solid ' + BORDER, background: '#1a1b21', padding: 10, display: 'grid', gap: 10 } },
    h(
      'div',
      { style: { borderRadius: 8, overflow: 'hidden', background: '#ffffff', lineHeight: 0 } },
      h(FigureThumb, { items: previewItems, width: 360, height: 210 }),
    ),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' } },
      h(Stepper, { label: '行', value: rows, min: 2, max: 12, onChange: onRows }),
      h(Stepper, { label: '列', value: cols, min: 2, max: 10, onChange: onCols }),
    ),
    h(
      'button',
      {
        type: 'button',
        onClick: onTable,
        style: {
          height: 36,
          borderRadius: 9,
          border: '1px solid ' + accent + '77',
          background: accent + '18',
          color: TEXT,
          fontSize: 12.5,
          cursor: 'pointer',
        },
      },
      '在纸上放置这张表格',
    ),
  )

  return h(
    React.Fragment,
    null,
    [
      h('div', { key: 'paper-label' }, drawerLabel('纸张（只换底纹，不动已经画的东西）')),
      h('div', { key: 'paper-chips', style: { display: 'flex', flexWrap: 'wrap', gap: 6 } }, chips),
      h('div', { key: 'tpl-label', style: { marginTop: 4 } }, drawerLabel('模板（点一个，再点纸面放下）')),
      h('div', { key: 'group-chips', style: { display: 'flex', flexWrap: 'wrap', gap: 6 } }, groupChips),
      h(
        'div',
        { key: 'tip', style: { fontSize: 11.5, color: MUTED, lineHeight: 1.7, marginTop: 2 } },
        group === 'table'
          ? '设好行列，点按钮后在纸上点一下放下；放上去就是普通线条，能改能擦。'
          : active
            ? active.hint + '。贴上去以后和手画的一样：能选中、拖走、擦掉。'
            : '',
      ),
      h('div', { key: 'content', style: { display: 'grid', gap: 10, marginTop: 4 } }, group === 'table' ? table : cards),
    ],
  )
}


function mineTab({ accent, items, busy, error, onSave, onApply, onDelete, onReload }) {
  return h(
    React.Fragment,
    null,
    h(
      'button',
      {
        type: 'button',
        onClick: onSave,
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          height: 40,
          borderRadius: 10,
          border: '1px dashed ' + accent + '77',
          background: accent + '14',
          color: TEXT,
          fontSize: 13,
          cursor: 'pointer',
        },
      },
      h(Icon, { name: 'plus', size: 15, color: accent }),
      '把当前绘图存为模版',
    ),
    error ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#ff9a9a' } }, error, h(ToolButton, { label: '重试', onClick: onReload })) : null,
    busy ? h('div', { style: { fontSize: 12, color: MUTED } }, busy) : null,
    items && items.length === 0 && !busy
      ? h(
          'div',
          { style: { fontSize: 12, color: MUTED, lineHeight: 1.8, padding: '10px 2px' } },
          '还没有自制模版。画完点「添加到 → 保存为模版」，以后点一下就能贴到别的纸上，和手画的一样能改。',
        )
      : null,
    h(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
      (items || []).map((item) =>
        h(
          'div',
          {
            key: item.id,
            role: 'button',
            'data-mm-draw-tpl': item.id,
            onClick: () => onApply(item),
            style: { position: 'relative', borderRadius: 12, overflow: 'hidden', border: '1px solid ' + BORDER, background: '#1a1b21', cursor: 'pointer' },
            onPointerEnter: (e) => (e.currentTarget.style.borderColor = accent + '88'),
            onPointerLeave: (e) => (e.currentTarget.style.borderColor = BORDER),
          },
          h('div', { style: { background: '#ffffff', lineHeight: 0 } }, h(FigureThumb, { items: item.doc.items, width: 200, height: 150 })),
          h(
            'div',
            { style: { padding: '7px 9px 8px' } },
            h('div', { style: { fontSize: 12.5, fontWeight: 600, color: TEXT, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.title),
            h('div', { style: { fontSize: 11, color: MUTED, marginTop: 1 } }, inkCount(item.doc) + ' 笔 · ' + fmt(item.at)),
          ),
          h(
            'button',
            {
              type: 'button',
              title: '删除这个模版',
              onClick: (e) => {
                e.stopPropagation()
                onDelete(item)
              },
              style: {
                position: 'absolute',
                right: 5,
                top: 5,
                width: 26,
                height: 26,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 7,
                border: '1px solid rgba(255,255,255,.2)',
                background: 'rgba(13,13,15,.62)',
                color: '#e8e9ee',
                cursor: 'pointer',
              },
            },
            h(Icon, { name: 'trash', size: 12 }),
          ),
        ),
      ),
    ),
  )
}

function draftsTab({ accent, items, busy, error, onOpen, onDelete, onReload }) {
  return h(
    React.Fragment,
    null,
    error ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#ff9a9a' } }, error, h(ToolButton, { label: '重试', onClick: onReload })) : null,
    busy ? h('div', { style: { fontSize: 12, color: MUTED } }, busy) : null,
    items && items.length === 0 && !busy
      ? h(
          'div',
          { style: { fontSize: 12, color: MUTED, lineHeight: 1.8, padding: '10px 2px' } },
          '草稿箱是空的。画到一半可以「添加到 → 保存到草稿」，下次从这张图的「绘图」里接着画。',
        )
      : null,
    (items || []).map((item) =>
      h(
        'div',
        {
          key: item.id,
          'data-mm-draw-draft': item.id,
          onClick: () => onOpen(item),
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: 8,
            borderRadius: 12,
            border: '1px solid ' + BORDER,
            background: '#1a1b21',
            cursor: 'pointer',
          },
          onPointerEnter: (e) => (e.currentTarget.style.borderColor = accent + '88'),
          onPointerLeave: (e) => (e.currentTarget.style.borderColor = BORDER),
        },
        h('div', { style: { flex: '0 0 auto', width: 96, borderRadius: 8, overflow: 'hidden', background: '#ffffff', lineHeight: 0 } }, h(DrawThumb, { doc: item.doc, width: 96, height: 72 })),
        h(
          'div',
          { style: { flex: '1 1 auto', minWidth: 0, display: 'grid', gap: 2 } },
          h('div', { style: { fontSize: 13, color: TEXT, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.title),
          h('div', { style: { fontSize: 11, color: MUTED, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, fmt(item.at) + ' · ' + inkCount(item.doc) + ' 笔' + (item.mapTitle ? ' · ' + item.mapTitle : '')),
        ),
        h(
          'button',
          {
            type: 'button',
            title: '删除草稿',
            onClick: (e) => {
              e.stopPropagation()
              onDelete(item)
            },
            style: {
              flex: '0 0 auto',
              width: 30,
              height: 30,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 8,
              border: '1px solid ' + BORDER,
              background: 'transparent',
              color: '#c8ccd6',
              cursor: 'pointer',
            },
          },
          h(Icon, { name: 'trash', size: 13 }),
        ),
      ),
    ),
  )
}
