/**
 * 多个适配器的环境合并：每个字段独立仲裁，priority 大的先赢。
 *
 * 为什么是「先到先得」而不是「后者覆盖前者」：适配器是独立插件注册进来的，
 * 加载顺序不该决定行为。想赢就把 priority 写大（URL 参数适配器给 100，
 * 具体接入方案给 10），规则集中在这一个函数里，出问题只看这里。
 *
 * 纯函数，不碰 DOM，可 Node 单测。
 */
import { pickLayout, pickVenue } from '../env/logic.js'

/**
 * @param {Array<{ id?: string, priority?: number, env?: object }>} records
 * @returns {{ layout: 'mobile'|'desktop'|null, venue: 'local'|'remote'|null, source: string|null, safeBottom: number|null }}
 */
export function mergeAdapterEnv(records) {
  const sorted = [...(records || [])].sort((a, b) => (Number(b && b.priority) || 0) - (Number(a && a.priority) || 0))
  const out = { layout: null, venue: null, source: null, safeBottom: null }
  for (const record of sorted) {
    const env = (record && record.env) || {}
    if (!out.layout) {
      const layout = pickLayout(env.layout)
      if (layout) {
        out.layout = layout
        out.source = (record && record.id) || null
      }
    }
    if (!out.venue) {
      const venue = pickVenue(env.venue)
      if (venue) out.venue = venue
    }
    if (out.safeBottom === null && Number.isFinite(env.safeBottom)) out.safeBottom = env.safeBottom
  }
  return out
}
