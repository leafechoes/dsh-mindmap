/**
 * dsh-pocket 适配器 —— 「零配合」型：对方完全不知道 mindmap 的存在。
 *
 * 只靠一条公开信号：
 *   document.body[data-dsh-pocket-layout] = 'mobile' | 'desktop'
 *
 * 这条信号在 dsh-pocket 的移动端适配里是**无条件**写的（`mobileApply` 第一件事），
 * 即使它自己判定走桌面布局也会先写 'desktop' 再退出。所以：
 *   有属性 = 装了 dsh-pocket；属性值 = 它给出的布局结论。
 * 一个属性同时回答「在不在」和「听谁的」，不需要读它的 RPC、不需要 import 它、
 * 也不需要它为我们改一行代码。
 *
 * 注意 detect() 与 start() 的分工：
 *   detect() 只读一次属性（没装就到此为止，零副作用）；
 *   start() 才挂 MutationObserver，且只盯这一个属性。
 */

/** 信号属性名。与 dsh-pocket client/mobile/mobile-apply.tsx 里的一致。 */
export const POCKET_LAYOUT_ATTR = 'data-dsh-pocket-layout'

/**
 * @param {Window|Object} win
 * @returns {object} 适配器（交给 registry.register 决定要不要启动）
 */
export function createPocketAdapter(win) {
  let observer = null
  let notify = null

  const body = () => (win && win.document ? win.document.body : null)

  const readLayout = () => {
    const el = body()
    if (!el || typeof el.getAttribute !== 'function') return null
    const value = el.getAttribute(POCKET_LAYOUT_ATTR)
    return value === 'mobile' || value === 'desktop' ? value : null
  }

  return {
    id: 'dsh-pocket',
    name: 'DSH Pocket',
    contract: 1,
    // 低于 URL 参数（100）、高于纯媒体查询（无适配器）
    priority: 10,
    capabilities: ['layout-override', 'venue-remote'],

    detect() {
      return readLayout() !== null
    },

    start(ctx) {
      notify = ctx && typeof ctx.notify === 'function' ? ctx.notify : null
      const el = body()
      const Observer = win && win.MutationObserver
      if (!el || typeof Observer !== 'function') return
      observer = new Observer((records) => {
        for (const record of records) {
          if (record && record.attributeName === POCKET_LAYOUT_ATTR) {
            if (notify) notify()
            return
          }
        }
      })
      // 只观察 body 的属性，且只关心这一个名字：别的 DOM 变化一律不看
      observer.observe(el, { attributes: true, attributeFilter: [POCKET_LAYOUT_ATTR] })
    },

    readEnv() {
      const layout = readLayout()
      if (!layout) return {}
      return { layout, venue: 'remote' }
    },

    stop() {
      if (observer) {
        observer.disconnect()
        observer = null
      }
      notify = null
    },
  }
}
