/**
 * 连线：主干（知识树骨架）+ 支线（跨分支的关系）。
 *
 * 主干走正交实线，是「父 → 子」的层级关系，`kind: 'tree'`。
 * 支线是额外的关系，按种类区分箭头 / 线型 / 颜色 / 线上的标注：
 *   - arrow: 'single' 单箭头（发起 → 目标）、'double' 双箭头、'none' 无箭头
 *   - dash:  null 实线 / 'a b' 虚线
 *
 * 两个维度各二分，所以第 5 种开始一定要复用某一种画法，靠**颜色**区分——
 * 别再加「因果 / 前提」这种跟推导只差语义、画法一样的种类（2026-12-12 用户指出「因果和推导重复」）：
 *   方向性：单箭头（推导 / 举例 / 解答）· 双箭头（对比）· 无箭头（关联）
 *   强弱：  实线（推导 / 对比 / 解答）· 虚线（举例 / 关联）
 * 「解答」是 2026-12-13 用户点名要的：题目卡 →（解答）→ 答案卡，两张卡都打「题解」标签，
 * 颜色跟「题解」标签同色（#e46bb0），画布上一眼能认出「这一对是一道题」。
 * 它跟「推导」不重复：推导是「由 A 推出 B」的知识链，解答是成对的题目/答案；要更细的关系用线上自定义标签。
 *
 * 老数据里 `kind: 'related'` 就是「关联」这一种，读取时按关联处理，不改写文件。
 */

export const BRANCH_TYPES = [
  { id: 'derive', name: '推导', arrow: 'single', dash: null, color: '#39c6a0', hint: '由这张卡推出那张卡' },
  { id: 'compare', name: '对比', arrow: 'double', dash: null, color: '#5b9dff', hint: '两张卡互为对照' },
  { id: 'example', name: '举例', arrow: 'single', dash: '5 4', color: '#f0a83c', hint: '那张卡是这张卡的例子' },
  { id: 'answer', name: '解答', arrow: 'single', dash: null, color: '#e46bb0', hint: '那张卡是这道题的答案（题目 → 答案，单向）' },
  { id: 'relate', name: '关联', arrow: 'none', dash: '6 5', color: '#8f9bb3', hint: '只是相关，没有方向' },
]

/** 种类中文名表（宿主拼上下文、提示词里列种类都用它，别再各自写死一份）。 */
export const BRANCH_NAMES = Object.fromEntries(BRANCH_TYPES.map((t) => [t.id, t.name]))

/** 提示词里列种类用的「推导 / 对比 / 举例 / 解答 / 关联」。 */
export const BRANCH_LIST = BRANCH_TYPES.map((t) => t.name).join(' / ')

export const DEFAULT_BRANCH_TYPE = 'relate'

/**
 * 卡片右侧「支线」手柄的颜色：这是**类别**色，不等于默认种类（关联＝灰）的颜色，
 * 否则那个 + 看着像禁用。手柄只负责说「这里能拉支线」。
 */
export const BRANCH_ACCENT = '#39c6a0'

export function typeById(id) {
  return BRANCH_TYPES.find((t) => t.id === id) || null
}

/** 主干（含没写 kind 的老连线）与支线的判定；空值当主干。 */
export function isTrunkEdge(edge) {
  if (!edge) return true
  return edge.kind !== 'branch' && edge.kind !== 'related'
}

/**
 * 支线的种类：优先 `edge.type`，老数据 `kind: 'related'` 落到「关联」，
 * 其余（新支线没选种类）落到默认的「推导」。主干返回 null。
 */
export function branchTypeOf(edge) {
  if (isTrunkEdge(edge)) return null
  return typeById(edge.type) || typeById(edge.kind === 'related' ? 'relate' : DEFAULT_BRANCH_TYPE) || typeById(DEFAULT_BRANCH_TYPE)
}

/** 单箭头支线的朝向：'fwd' 发起 → 目标（默认），'back' 目标 → 发起。 */
export function branchDirOf(edge) {
  return edge && edge.dir === 'back' ? 'back' : 'fwd'
}

/** 种类 + 朝向的箭头符号，画在线上标注最前面。 */
export function arrowGlyph(type, dir) {
  if (!type) return ''
  if (type.arrow === 'double') return '↔'
  if (type.arrow === 'none') return '—'
  return dir === 'back' ? '←' : '→'
}

/** 连线在画布上的标注：支线 = 箭头 + 种类（+ 自定义标签），主干 = 自定义标签。 */
export function edgeChipText(edge) {
  const type = branchTypeOf(edge)
  const label = edge && edge.label ? String(edge.label) : ''
  if (!type) return label
  return arrowGlyph(type, branchDirOf(edge)) + ' ' + type.name + (label ? ' · ' + label : '')
}
