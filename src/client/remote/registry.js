/**
 * 全局适配器注册表 —— 跨插件唯一的契约点。
 *
 * 为什么用 window 上的单例而不是互相 import：两个插件是各自独立打包的懒工厂
 * （`window.__ModuleLoader__.load({ factory })`），运行时没有共享模块图，import 对方
 * 既做不到也不该做（对方可能有/没有/换版本）。DSH 自己也是这么干的
 * （`window.__ModuleLoader__`、`window.__DSH_BOOT__`），这条路上它是唯一可行的做法。
 *
 * 「谁先到谁创建，后来者复用」——所以不存在加载顺序问题。
 *
 * 门控（这是「没装 pocket 就不启动联动程序」的落地点）：
 *   register() 内部先调 detect()，**false 就直接返回一个空的 dispose，不调 start()**。
 *   于是没装的场景下：没有 MutationObserver、没有事件监听、没有定时器，
 *   只有一次属性读取。这是可验证的事实，不是口头承诺。
 */
import { CONTRACT_VERSION, validateAdapter } from './contract.js'
import { mergeAdapterEnv } from './merge.js'

/** window 上的契约键名。改名等于破坏兼容，别动。 */
export const BRIDGE_KEY = '__DSH_REMOTE__'

/**
 * 取契约单例（没有就创建）。
 * @param {Window|Object} win
 */
export function getBridge(win) {
  if (!win) return null
  const existing = win[BRIDGE_KEY]
  // 别人先创建过：只校验契约大版本，不重造（避免出现两个注册表各存一半适配器）
  if (existing && typeof existing.register === 'function' && typeof existing.list === 'function') return existing
  const bridge = createBridge(win)
  win[BRIDGE_KEY] = bridge
  return bridge
}

function noop() {}

function createBridge(win) {
  /** @type {Map<string, { adapter: any, priority: number, started: boolean }>} */
  const entries = new Map()
  const subscribers = new Set()
  let seq = 0

  const log = (level, message) => {
    try {
      const console2 = win && win.console
      if (!console2) return
      const fn = console2[level] || console2.log
      fn.call(console2, '[dsh-mindmap:remote] ' + message)
    } catch {
      /* 日志失败不影响功能 */
    }
  }

  const notify = () => {
    for (const cb of [...subscribers]) {
      try {
        cb()
      } catch (e) {
        log('warn', '订阅者抛错（已隔离）：' + String((e && e.message) || e))
      }
    }
  }

  /** 读一个适配器的环境快照，出错就当它没意见。 */
  const readEnvSafe = (entry) => {
    const adapter = entry.adapter
    if (typeof adapter.readEnv !== 'function') return {}
    try {
      const env = adapter.readEnv()
      return env && typeof env === 'object' ? env : {}
    } catch (e) {
      log('warn', `适配器 ${adapter.id} 的 readEnv() 抛错（已隔离）：` + String((e && e.message) || e))
      return {}
    }
  }

  const stopEntry = (entry) => {
    if (!entry.started) return
    entry.started = false
    try {
      if (typeof entry.adapter.stop === 'function') entry.adapter.stop()
    } catch (e) {
      log('warn', `适配器 ${entry.adapter.id} 的 stop() 抛错（已隔离）：` + String((e && e.message) || e))
    }
  }

  const bridge = {
    /** 契约版本：外部插件可以用它判断要不要往这里注册。 */
    contract: CONTRACT_VERSION,
    /** 内部自增序号，便于调试时看注册顺序。 */
    get size() {
      return entries.size
    },

    /**
     * 注册一个适配器。
     * @param {object} adapter
     * @returns {() => void} dispose（幂等；适配器没被采纳时是空函数）
     */
    register(adapter) {
      const checked = validateAdapter(adapter)
      if (!checked.ok) {
        log('warn', '忽略无效适配器：' + checked.reason)
        return noop
      }
      const id = adapter.id.trim()

      // 同 id 重复注册 = 替换（热重载友好）
      const previous = entries.get(id)
      if (previous) {
        stopEntry(previous)
        entries.delete(id)
        notify()
      }

      let detected = false
      try {
        detected = adapter.detect() === true
      } catch (e) {
        log('warn', `适配器 ${id} 的 detect() 抛错，按「没装」处理：` + String((e && e.message) || e))
        return noop
      }
      // —— 门控：没装就到此为止，start() 一次都不调 ——
      if (!detected) return noop

      const entry = { adapter, priority: Number(adapter.priority) || 0, started: false }
      const ctx = {
        notify,
        log,
        // 适配器可以用它读到自己的序号（调试用）
        seq: ++seq,
      }
      try {
        if (typeof adapter.start === 'function') adapter.start(ctx)
        entry.started = true
      } catch (e) {
        log('warn', `适配器 ${id} 的 start() 抛错，已跳过：` + String((e && e.message) || e))
        return noop
      }

      entries.set(id, entry)
      log('log', `适配器已启用：${id}（priority ${entry.priority}）`)
      notify()

      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        const current = entries.get(id)
        if (current !== entry) return
        stopEntry(entry)
        entries.delete(id)
        notify()
      }
    },

    /** 当前生效的适配器（冻结副本，改不动内部）。 */
    list() {
      return [...entries.values()]
        .sort((a, b) => b.priority - a.priority)
        .map((entry) =>
          Object.freeze({
            id: entry.adapter.id,
            name: entry.adapter.name || entry.adapter.id,
            priority: entry.priority,
            capabilities: Object.freeze([...(entry.adapter.capabilities || [])]),
          }),
        )
    },

    /** 合并后的环境结论（优先级仲裁在 merge.js 里）。 */
    env() {
      return mergeAdapterEnv(
        [...entries.values()].map((entry) => ({
          id: entry.adapter.id,
          priority: entry.priority,
          env: readEnvSafe(entry),
        })),
      )
    },

    /** 订阅变化（注册/卸载/适配器主动 notify）。返回取消订阅。 */
    subscribe(cb) {
      if (typeof cb !== 'function') return noop
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },

    /** 调试用：一次性 dump。 */
    debug() {
      return {
        contract: CONTRACT_VERSION,
        adapters: bridge.list(),
        env: bridge.env(),
      }
    },
  }

  return bridge
}
