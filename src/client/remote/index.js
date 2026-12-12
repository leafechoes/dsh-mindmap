/**
 * 外部接入层的启动器：发现 → 注册 → 报告。
 *
 * 一条硬规则：**没装就不启动**。所以这里做的全部事情就是
 *   ① 把内置适配器挨个探测，命中的才交给 registry.register（它内部再校验一次并 start）；
 *   ② 若一个都没命中，做几次**有界**的补检（应对加载顺序：mindmap 的客户端是
 *      `immediately: true`，可能比对方早挂载），补检用完不再留任何定时器。
 *
 * 也就是说「没装 dsh-pocket」时的总成本 = 若干次属性读取 + 最多 3 个一次性定时器，
 * 之后零监听、零轮询。这不是靠自觉，是靠上面两条写死的。
 */
import { getBridge } from './registry.js'
import { createPocketAdapter } from './adapters/pocket.js'
import { createUrlHintAdapter } from './adapters/url-hint.js'

/** 补检时间点（毫秒，相对启动）。用完即止，不再等待。 */
const RETRY_DELAYS = [120, 400, 1200]

/** 调试开关存在这里（URL 参数优先，其次 localStorage）。 */
const STORAGE_OFF_KEY = 'dsh-mindmap:remote'

let state = null

function readFlag(win) {
  let value = ''
  try {
    value = String(new win.URLSearchParams(win.location.search || '').get('mm-remote') || '')
  } catch {
    value = ''
  }
  if (value) return value
  try {
    return String(win.localStorage.getItem(STORAGE_OFF_KEY) || '')
  } catch {
    return ''
  }
}

/**
 * 测试/排障用的假适配器：不装 dsh-pocket 也能验证两条分支。
 * `?mm-remote=mock:mobile` / `mock:desktop` / `mock:none`
 * 只有显式带这个参数才创建，平时不存在。
 */
function createMockAdapter(layout) {
  return {
    id: 'mock-remote',
    name: '模拟接入（调试）',
    contract: 1,
    priority: 20,
    capabilities: ['layout-override', 'venue-remote'],
    detect: () => true,
    readEnv: () => (layout ? { layout, venue: 'remote' } : {}),
  }
}

/**
 * 启动外部接入发现。
 * @param {(change: { reason: string }) => void} onChange 适配器集合变化时回调
 */
export function startRemoteDiscovery(onChange) {
  const win = typeof window !== 'undefined' ? window : null
  if (!win) return { dispose() {}, list: () => [], env: () => ({}), debug: () => ({}), disabled: true }

  if (state) {
    if (typeof onChange === 'function') state.onChange = onChange
    return state.api
  }

  const flag = readFlag(win)
  if (flag === 'off') {
    // 排障开关：整层不启动（一个适配器都不探测）
    const api = {
      dispose() {
        state = null
      },
      list: () => [],
      env: () => ({}),
      debug: () => ({ disabled: true, reason: 'mm-remote=off', adapters: [] }),
      disabled: true,
    }
    state = { api, onChange, win, bridge: null }
    return api
  }

  const bridge = getBridge(win)
  const disposers = []
  const timers = []
  const found = new Set()
  const mockLayout = flag.startsWith('mock:') ? flag.slice(5) : ''
  const mock = mockLayout === 'mobile' || mockLayout === 'desktop' || mockLayout === 'none' ? mockLayout : ''

  const notify = () => {
    if (!state || typeof state.onChange !== 'function') return
    try {
      state.onChange({ reason: 'adapters' })
    } catch {
      /* 回调出错不影响适配器 */
    }
  }

  const unsubscribe = bridge ? bridge.subscribe(notify) : () => {}

  const api = {
    dispose() {
      unsubscribe()
      for (const timer of timers) clearTimeout(timer)
      timers.length = 0
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          /* 忽略 */
        }
      }
      disposers.length = 0
      state = null
    },
    list: () => (bridge ? bridge.list() : []),
    env: () => (bridge ? bridge.env() : {}),
    debug: () => (bridge ? { ...bridge.debug(), mock: mock || null, found: [...found] } : { disabled: true }),
    disabled: false,
  }

  state = { api, onChange, win, bridge }

  if (!bridge) return api

  const factories = [() => createUrlHintAdapter(win), () => createPocketAdapter(win)]

  const probe = () => {
    for (const factory of factories) {
      let adapter = null
      try {
        adapter = factory()
      } catch {
        continue
      }
      if (!adapter || found.has(adapter.id)) continue
      let detected = false
      try {
        detected = adapter.detect() === true
      } catch {
        detected = false
      }
      // 没装：连 register 都不进，更不会 start
      if (!detected) continue
      try {
        disposers.push(bridge.register(adapter))
        found.add(adapter.id)
      } catch {
        /* 单个适配器失败不影响其它 */
      }
    }
  }

  const runRetry = (index) => {
    if (index >= RETRY_DELAYS.length) return
    const timer = setTimeout(() => {
      if (!state) return
      // 已经有适配器命中就不再补检：对方在就够了，不必再探
      if (found.size === 0) probe()
      runRetry(index + 1)
    }, RETRY_DELAYS[index])
    timers.push(timer)
  }

  if (mock) {
    try {
      disposers.push(bridge.register(createMockAdapter(mock === 'none' ? '' : mock)))
      found.add('mock-remote')
    } catch {
      /* 忽略 */
    }
  } else {
    probe()
  }

  if (found.size === 0) runRetry(0)

  return api
}

/** 给帮助面板/排障用的一行摘要。 */
export function describeRemote() {
  if (!state || !state.api) return { disabled: true, adapters: [], layout: null, source: null, venue: null }
  let debug = {}
  let env = {}
  try {
    debug = state.api.debug() || {}
    env = state.api.env() || {}
  } catch {
    /* 忽略 */
  }
  return {
    disabled: Boolean(debug.disabled),
    adapters: debug.adapters || [],
    layout: env.layout || null,
    source: env.source || null,
    venue: env.venue || null,
  }
}
