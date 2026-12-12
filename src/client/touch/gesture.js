/**
 * 触摸手势的纯函数与一次性会话工具。
 *
 * 抽出来的理由和 learn.js / geo.js 一样：这些判定（阈值、缩放锚点换算）最容易出错，
 * 也最适合在没有 DOM 的情况下单测。Canvas 只负责把指针事件喂进来。
 */

/** 单击判定时长（按下到抬起）。 */
export const TAP_MS = 350
/** 双击窗口：两次按下的最大间隔（跟系统双击阈值一致，别比用户手速还严格）。 */
export const DOUBLE_TAP_MS = 550
/** 长按阈值。450ms 是 iOS/Android 长按菜单的常见值。 */
export const LONG_PRESS_MS = 450
/** 位移容差：超过就当拖拽，不再算点击/长按。 */
export const SLOP_PX = 8
/** 与滚轮缩放保持同一区间。 */
export const MIN_ZOOM = 0.18
export const MAX_ZOOM = 2.6

export const clampZoom = (value) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value))

/** 两点距离。 */
export function distanceBetween(a, b) {
  if (!a || !b) return 0
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/** 两点中点。 */
export function midpoint(a, b) {
  if (!a || !b) return { x: 0, y: 0 }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/**
 * 捏合缩放：以两指中点（宿主内坐标）为锚，公式与滚轮缩放一致，
 * 否则「滚轮缩放」和「捏合缩放」的手感会不一样。
 *
 * @param {{ baseView: {x:number,y:number,zoom:number}, baseDistance: number, distance: number, cx: number, cy: number }} input
 * @returns {{ x: number, y: number, zoom: number }}
 */
export function applyPinch({ baseView, baseDistance, distance, cx, cy }) {
  const base = baseView || { x: 0, y: 0, zoom: 1 }
  const baseZoom = Number(base.zoom) || 1
  const ratio = baseDistance > 0 ? distance / baseDistance : 1
  const zoom = clampZoom(baseZoom * ratio)
  const scale = zoom / baseZoom
  return {
    x: cx - (cx - base.x) * scale,
    y: cy - (cy - base.y) * scale,
    zoom,
  }
}

/**
 * 长按会话：按下开始计时，位移超容差就取消，触发后不再取消。
 *
 * 定时器可注入，便于单测（不用真的等 450ms）。
 */
export function createLongPress(options = {}) {
  const delay = Number(options.delay) || LONG_PRESS_MS
  const slop = Number(options.slop) || SLOP_PX
  const onFire = typeof options.onFire === 'function' ? options.onFire : () => {}
  const setTimer = options.setTimeout || setTimeout
  const clearTimer = options.clearTimeout || clearTimeout

  let timer = null
  let origin = null
  let fired = false

  const cancel = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
    origin = null
  }

  return {
    start(x, y) {
      cancel()
      fired = false
      origin = { x, y }
      timer = setTimer(() => {
        timer = null
        fired = true
        if (origin) onFire({ x: origin.x, y: origin.y })
      }, delay)
    },
    move(x, y) {
      // 已经触发过 / 还没开始：都不用管
      if (timer === null || !origin) return
      if (Math.abs(x - origin.x) > slop || Math.abs(y - origin.y) > slop) cancel()
    },
    end() {
      cancel()
    },
    cancel,
    get fired() {
      return fired
    },
  }
}

/**
 * 双击判定器：把「上一次按下的时间/位置/命中物」收在一个地方。
 * 返回 true 表示这次按下应该被当作双击的第二下。
 */
export function createDoubleTap(options = {}) {
  const windowMs = Number(options.windowMs) || DOUBLE_TAP_MS
  const slop = Number(options.slop) || 6
  let last = { t: 0, x: 0, y: 0, id: null }

  return {
    /** @param {{ t:number, x:number, y:number, id:string|null }} input */
    press({ t, x, y, id }) {
      const near = Math.abs(x - last.x) < slop && Math.abs(y - last.y) < slop
      const hit = last.id === id && t - last.t < windowMs && near
      if (hit) {
        last = { t: 0, x: 0, y: 0, id: null }
        return true
      }
      last = { t, x, y, id }
      return false
    },
    reset() {
      last = { t: 0, x: 0, y: 0, id: null }
    },
  }
}

/**
 * 拖拽/连线这类「按下后跟手」的手势收尾。
 *
 * 必须同时收 pointerup、pointercancel、lostpointercapture：
 * 手机上系统一接管手势（接电话、下拉通知、多指、手滑出屏幕）就只发 `pointercancel`
 * 不发 `pointerup`，只监听 pointerup 会让拖拽态永久残留 —— 表现是卡片粘在手指上、
 * 之后怎么点都没反应。这是移动端最常见的一类「莫名其妙卡死」。
 *
 * @param {(event: PointerEvent|null, cancelled: boolean) => void} cb
 * @returns {() => void} 手动解绑
 */
export function addReleaseListener(cb) {
  if (typeof window === 'undefined') return () => {}
  const finish = (event) => {
    cleanup()
    cb(event || null, Boolean(event && event.type === 'pointercancel'))
  }
  const cleanup = () => {
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    window.removeEventListener('lostpointercapture', finish)
  }
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
  window.addEventListener('lostpointercapture', finish)
  return cleanup
}

