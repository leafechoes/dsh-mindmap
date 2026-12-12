/**
 * 环境快照仓库（全局单例）。
 *
 * 为什么是全局 store 而不是 React Context：Canvas / Editor / CardView / AgentPanel
 * 都各自需要环境结论，一层层传 props 会污染每个组件签名；Context 又要求包一层
 * Provider，而预览页和真实入口是两条挂载路径，容易漏。用 `useSyncExternalStore`
 * 订阅一个模块级快照，谁需要谁 `useEnv()`，两条路径都一样。
 *
 * 快照只在真的有变化时才换对象，否则 React 会无限重渲染。
 */
import {
  BREAKPOINT,
  finalizeLayout,
  guessInput,
  isTouchLike,
  normalizePointerType,
} from './logic.js'
import { startRemoteDiscovery } from '../remote/index.js'

const MEDIA = {
  narrow: `(max-width: ${BREAKPOINT}px)`,
  canHover: '(hover: hover)',
  coarse: '(pointer: coarse)',
  reduceMotion: '(prefers-reduced-motion: reduce)',
}

let started = false
let snapshot = null
let signature = ''
let remote = null
const subscribers = new Set()
/** @type {Record<string, MediaQueryList>} */
const queries = {}
/** 最近一次真实指针类型（没收到过就是 null，用媒体查询猜） */
let lastPointer = null

function readMedia() {
  const out = { narrow: false, canHover: true, coarse: false, reduceMotion: false, touchPoints: 0 }
  if (typeof window === 'undefined') return out
  for (const [key, query] of Object.entries(MEDIA)) {
    const mql = queries[key]
    out[key] = mql ? mql.matches : false
  }
  out.touchPoints = Number((window.navigator && window.navigator.maxTouchPoints) || 0)
  return out
}

function readViewport() {
  if (typeof window === 'undefined') return { vvh: null, keyboardOpen: false }
  const vv = window.visualViewport
  const height = vv && Number.isFinite(vv.height) ? Math.round(vv.height) : Math.round(window.innerHeight || 0)
  const inner = Math.round(window.innerHeight || 0)
  // 软键盘弹起时 visualViewport 会比 innerHeight 矮一大截；捏合缩放也会变，
  // 但那种变化小，150px 的阈值能把两者分开
  return { vvh: height, keyboardOpen: inner - height > 150 }
}

function compute() {
  const media = readMedia()
  const viewport = readViewport()
  const adapterEnv = remote ? remote.env() || {} : {}
  const layout = finalizeLayout({ adapterLayout: adapterEnv.layout, narrow: media.narrow })
  const adapters = remote ? remote.list() : []
  const input = lastPointer || guessInput(media)
  return {
    layout,
    layoutSource: adapterEnv.source || 'media',
    venue: adapterEnv.venue || 'local',
    adapters,
    input,
    compact: layout === 'mobile',
    touch: isTouchLike(input),
    narrow: media.narrow,
    canHover: media.canHover,
    coarse: media.coarse,
    reduceMotion: media.reduceMotion,
    touchPoints: media.touchPoints,
    vvh: viewport.vvh,
    keyboardOpen: viewport.keyboardOpen,
  }
}

function fingerprint(value) {
  return [
    value.layout,
    value.layoutSource,
    value.venue,
    value.input,
    value.narrow ? 1 : 0,
    value.canHover ? 1 : 0,
    value.coarse ? 1 : 0,
    value.reduceMotion ? 1 : 0,
    value.touchPoints,
    value.vvh,
    value.keyboardOpen ? 1 : 0,
    value.adapters.map((a) => a.id).join(','),
  ].join('|')
}

function emit() {
  const next = compute()
  const nextSignature = fingerprint(next)
  if (nextSignature === signature && snapshot) return
  signature = nextSignature
  snapshot = next
  for (const cb of [...subscribers]) {
    try {
      cb()
    } catch {
      /* 订阅者出错不影响别人 */
    }
  }
}

/** 幂等启动：装媒体查询监听、指针类型监听、外部接入发现。 */
export function startEnv() {
  if (started || typeof window === 'undefined') return
  started = true

  for (const [key, query] of Object.entries(MEDIA)) {
    try {
      const mql = window.matchMedia(query)
      queries[key] = mql
      const onChange = () => emit()
      if (typeof mql.addEventListener === 'function') mql.addEventListener('change', onChange)
      else if (typeof mql.addListener === 'function') mql.addListener(onChange)
    } catch {
      /* 老浏览器：当作不匹配 */
    }
  }

  // 最近一次真实输入设备：用捕获阶段，别被业务代码的 stopPropagation 挡掉
  const onPointerDown = (event) => {
    const type = normalizePointerType(event && event.pointerType)
    if (type === lastPointer) return
    lastPointer = type
    emit()
  }
  window.addEventListener('pointerdown', onPointerDown, true)

  if (window.visualViewport) {
    const onViewport = () => emit()
    window.visualViewport.addEventListener('resize', onViewport)
    window.visualViewport.addEventListener('scroll', onViewport)
  }
  window.addEventListener('resize', emit)
  window.addEventListener('orientationchange', emit)

  remote = startRemoteDiscovery(() => emit())
  snapshot = compute()
  signature = fingerprint(snapshot)
}

export function subscribeEnv(cb) {
  startEnv()
  subscribers.add(cb)
  return () => {
    subscribers.delete(cb)
  }
}

export function getEnvSnapshot() {
  if (!snapshot) {
    startEnv()
    if (!snapshot) snapshot = compute()
  }
  return snapshot
}

/** 手动刷新（外部接入层通知变化时用不到，留给排障）。 */
export function refreshEnv() {
  startEnv()
  emit()
}

/**
 * **同步**读最近一次输入设备。
 *
 * 为什么需要它：React 的状态要等这一次事件处理完才更新，而手势判定发生在
 * 事件处理**里面**。如果手势代码读 `useEnv().input`，第一次触摸永远读到上一帧的
 * 值（多半是 'mouse'），于是「手机上第一次长按没反应」。
 * 输入设备的真相在指针事件的 `pointerType` 上，这里给一个不受渲染时序影响的入口。
 */
export function readInputNow() {
  if (lastPointer) return lastPointer
  const media = readMedia()
  return guessInput(media)
}

/** 排障：当前适配器与布局来源。 */
export function envDebug() {
  return {
    snapshot: getEnvSnapshot(),
    remote: remote ? remote.debug() : { disabled: true },
  }
}
