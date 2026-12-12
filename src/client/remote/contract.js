/**
 * 外部接入适配器契约。
 *
 * 背景：「怎么把 DSH 连到手机/平板」这件事，今天是一个插件（dsh-pocket），
 * 明天可能是别的方案（自建反代、桌面客户端的远程模式、IDE 内嵌…）。mindmap 不该
 * 认识任何一种具体方案，只该认识**一个形状**。所以这里定契约，business 代码只读
 * `useEnv()`，谁提供的它并不关心。
 *
 * 三类适配器（越往下配合度越高）：
 *   1. 零配合 —— mindmap 自己写，读对方留下的 DOM 属性 / URL 参数。对方完全不知情。
 *   2. 协作   —— 对方插件自己 `window.__DSH_REMOTE__.register({...})`，或宿主侧
 *                `ctx.provide('remoteAccess', ...)`。mindmap 一行不用改。
 *   3. 兜底   —— 没有适配器：纯媒体查询 + 指针探测（永远在）。
 *
 * 契约版本**只增不改**：新版 mindmap 认得旧适配器；旧版 mindmap 遇到新版适配器要
 * 优雅忽略（见 validateAdapter），不能白屏。
 */

/** 当前 mindmap 能理解的契约版本。 */
export const CONTRACT_VERSION = 1

/** 适配器可声明的能力位（功能必须逐个判，不做「有适配器就全开」）。 */
export const CAPABILITIES = Object.freeze([
  'layout-override', // 提供布局倾向（mobile/desktop）
  'venue-remote', // 声明「当前是远程设备」
  'safe-bottom', // 提供底部安全区像素（浏览器原生 env() 不够用时）
  'shell-drawer', // 允许 mindmap 帮它收侧栏抽屉
])

/**
 * 校验一个适配器。
 * 只检查**形状**，不调用任何方法（调用可能有副作用 / 可能抛）。
 * @param {any} adapter
 * @returns {{ ok: boolean, reason?: string }}
 */
export function validateAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') return { ok: false, reason: '不是对象' }
  if (typeof adapter.id !== 'string' || !adapter.id.trim()) return { ok: false, reason: '缺少 id' }
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(adapter.id)) return { ok: false, reason: 'id 只能用字母数字 . _ -' }

  const contract = Number(adapter.contract)
  if (!Number.isFinite(contract) || contract < 1) return { ok: false, reason: '缺少合法的 contract 版本' }
  // 适配器声称自己实现的契约比我们新：看不懂，拒绝比猜测安全
  if (contract > CONTRACT_VERSION) {
    return { ok: false, reason: `契约版本 ${contract} 比本插件支持的 ${CONTRACT_VERSION} 新` }
  }

  if (typeof adapter.detect !== 'function') return { ok: false, reason: '缺少 detect()' }
  if (adapter.start != null && typeof adapter.start !== 'function') return { ok: false, reason: 'start 必须是函数' }
  if (adapter.stop != null && typeof adapter.stop !== 'function') return { ok: false, reason: 'stop 必须是函数' }
  if (adapter.readEnv != null && typeof adapter.readEnv !== 'function') return { ok: false, reason: 'readEnv 必须是函数' }

  const caps = adapter.capabilities
  if (caps != null && (!Array.isArray(caps) || caps.some((c) => typeof c !== 'string'))) {
    return { ok: false, reason: 'capabilities 必须是字符串数组' }
  }
  return { ok: true }
}

/** 能力判断（适配器没声明就是没有）。 */
export function hasCapability(adapter, cap) {
  return Boolean(adapter && Array.isArray(adapter.capabilities) && adapter.capabilities.includes(cap))
}
