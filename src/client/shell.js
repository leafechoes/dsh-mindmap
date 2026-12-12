/**
 * 跟 DSH 外壳（AppFrame / 侧栏）打交道的唯一一处。
 *
 * 为什么需要：手机上的 shell 侧栏是一条**覆盖式抽屉**，z-index 压在主面板之上。
 * 用户在图库/会话里点面板图标时，抽屉如果不收，看到的就是「点了没反应」。
 * dsh-pocket 有一套「点了导航就关抽屉」的白名单，但那张名单里没有我们；而且
 * 「收侧栏」跟「谁在提供远程访问」无关 —— 直接用手机浏览器打开 DSH 也是同一个问题。
 *
 * 原则：**只在确认抽屉是开着的时候才去 toggle**。判断不出来就什么都不做 ——
 * 宁可抽屉多留一会儿，也绝不能把已经收好的抽屉重新打开。
 */
import { readEnv } from './env/index.js'

let hostCtx = null

/** 宿主客户端上下文（由 entry.js 在 apply 时交进来）。 */
export function setHostContext(ctx) {
  hostCtx = ctx || null
}

/** 窄屏下把外壳抽屉收起来（幂等；不满足条件时是空操作）。 */
export function collapseShellSidebar() {
  try {
    if (!readEnv().compact) return
    const layout = hostCtx && typeof hostCtx.get === 'function' ? hostCtx.get('layout') : null
    if (!layout || typeof layout.toggleSidebar !== 'function') return
    // 两种宿主形态都认：DSH 自带抽屉（有 data-sidebar-mask）和 pocket 的抽屉（frame 属性）
    const mask = document.querySelector('[data-sidebar-mask]')
    const frame = document.querySelector('[data-mobile-nav="frame"]')
    const open = Boolean(mask) || Boolean(frame && !frame.hasAttribute('data-sidebar-collapsed'))
    if (open) layout.toggleSidebar()
  } catch {
    /* 外壳状态拿不到就当没这回事：不能因为「顺手关个抽屉」把面板搞挂 */
  }
}
