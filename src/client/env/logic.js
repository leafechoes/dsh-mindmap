/**
 * 环境判定的纯函数（不碰 DOM，Node 单测可直接跑）。
 *
 * 三个维度是**正交**的，别混：
 *   layout  'mobile' | 'desktop'      布局松紧 —— 可以听指挥（URL 参数 / 外部接入适配器）
 *   input   'touch' | 'mouse' | 'pen' 输入方式 —— 只认事实（最近一次 pointerType）
 *   venue   'local' | 'remote'        场地     —— 只影响联动提示
 *
 * 为什么必须分开：平板横屏 1180px 判定为 desktop 布局，但手指还是手指。
 * 若把两者绑在一起，平板上就变成「桌面 UI + 鼠标交互」，右键菜单和悬停才会出现的按钮
 * 全点不出来 —— 于是整个插件在平板上等于半残。
 */

/**
 * 与 dsh-pocket 保持一致的断点（它用 1023px 判窄屏）。
 * 两边断点不一致就会出现「它认为手机、我们认为桌面」的夹缝，用户看到的是两套逻辑打架。
 */
export const BREAKPOINT = 1023

/** @type {ReadonlyArray<'mobile'|'desktop'>} */
export const LAYOUTS = Object.freeze(['mobile', 'desktop'])
/** @type {ReadonlyArray<'touch'|'mouse'|'pen'>} */
export const INPUTS = Object.freeze(['touch', 'mouse', 'pen'])

/** 只接受合法布局值，其余一律 null（'' / 'auto' / 垃圾值都当没说过）。 */
export function pickLayout(value) {
  return LAYOUTS.includes(value) ? value : null
}

/** 只接受合法场地值。 */
export function pickVenue(value) {
  return value === 'remote' || value === 'local' ? value : null
}

/**
 * 指针设备类型归一化。
 * 浏览器可能报空串（某些合成事件）、'unknown'、或新设备类型，一律当鼠标 ——
 * 宁可多给一个右键菜单，也不能把真触摸当鼠标（那样就没法打字了）。
 */
export function normalizePointerType(type) {
  if (type === 'touch' || type === 'pen' || type === 'mouse') return type
  return 'mouse'
}

/** 触摸优先：pen 也算触摸（手写笔没有右键，也不该出悬停态）。 */
export function isTouchLike(input) {
  return input === 'touch' || input === 'pen'
}

/**
 * 最终布局：适配器 > 媒体查询。
 *
 * 适配器没给结论（＝没装外部接入插件，或它没意见）就纯按窗口宽度走 ——
 * 这就是「没装 pocket 时的默认形态」，与装了一样好用；装了的区别只是多一个
 * 「听它指挥」的机会（比如平板用户显式选了 `?dsh-layout=desktop`）。
 */
export function finalizeLayout({ adapterLayout, narrow }) {
  const picked = pickLayout(adapterLayout)
  if (picked) return picked
  return narrow ? 'mobile' : 'desktop'
}

/**
 * 初始输入方式猜测：没有真实 pointer 事件之前（比如刚加载）先按媒体查询猜。
 * 猜错不要紧 —— 第一次 pointerdown 就会纠正。
 */
export function guessInput({ coarse, touchPoints }) {
  if (Number(touchPoints) > 0 && coarse !== false) return 'touch'
  return coarse ? 'touch' : 'mouse'
}
