/**
 * 环境层的对外入口：业务代码只 `useEnv()`，不认识任何具体接入方案。
 *
 *   const env = useEnv()
 *   env.layout   'mobile' | 'desktop'   松紧（听 URL/适配器指挥）
 *   env.input    'touch' | 'mouse' | 'pen'  输入方式（只认事实）
 *   env.venue    'local' | 'remote'     场地（只影响联动提示）
 *   env.compact  layout === 'mobile' 的快捷判断
 *   env.touch    input 是 touch/pen 的快捷判断
 *   env.keyboardOpen / env.vvh          软键盘与可视高度
 */
const React = require('react')

import { getEnvSnapshot, subscribeEnv, startEnv, readInputNow } from './store.js'

/** 订阅环境快照（React 19 的 useSyncExternalStore，不需要 Provider）。 */
export function useEnv() {
  return React.useSyncExternalStore(subscribeEnv, getEnvSnapshot, getEnvSnapshot)
}

/** 在非组件上下文里取一次（比如事件回调里判断该弹 sheet 还是菜单）。 */
export function readEnv() {
  startEnv()
  return getEnvSnapshot()
}

/**
 * 同步读「最近一次输入设备」。事件处理里判断手势请用它，不要用 useEnv().input ——
 * 那个要等下一次渲染才更新，第一次触摸会读到上一帧的值。
 */
export function inputNow() {
  startEnv()
  return readInputNow()
}

export { startEnv }
