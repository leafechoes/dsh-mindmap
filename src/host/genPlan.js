/**
 * 生成导图时的「走哪条路 / 用多大推理」的纯函数。
 *
 * 为什么要单独一层：单次请求 = 现有卡片轮廓 + 整份材料 + 规则，一起塞给模型；
 * 图越大、材料越长，提示词就越长，模型越容易不按 JSON 契约输出（实测 3 万字提示词 + 295 张卡时，
 * 第一次返回 8 千字解析失败、重试返回 0 字）。所以判断依据不能只看材料字数，还要看
 * **提示词长度**和**现有卡片数**；超了就走「分片逐章」，一片只喂 6000 字。
 */

/** 材料本身超过这个字数，直接分片（一次请求塞不下）。 */
export const SINGLE_SHOT_CHARS = 14000
/** 提示词（轮廓 + 材料 + 规则）软上限，超过就分片。 */
export const PROMPT_SOFT_LIMIT = 20000
/** 现有卡片数软上限：太多了单次请求的轮廓会很长，也分片。 */
export const CARD_SOFT_LIMIT = 200

/**
 * @param {{materialChars?:number, promptChars?:number, cardCount?:number}} input
 * @returns {'single'|'chunked'}
 */
export function chooseMode({ materialChars = 0, promptChars = 0, cardCount = 0 } = {}) {
  if (materialChars > SINGLE_SHOT_CHARS) return 'chunked'
  if (promptChars > PROMPT_SOFT_LIMIT) return 'chunked'
  if (cardCount > CARD_SOFT_LIMIT) return 'chunked'
  return 'single'
}

/** 推理档从低到高；模型给什么 id 就按什么 id 用，这里只用来排序 / 找最接近的。 */
const EFFORT_RANK = { off: 0, none: 0, minimal: 1, low: 2, medium: 3, high: 4, max: 5 }

/** 从 resolveModelInfo 的返回里取支持的推理档 id 列表（兼容对象与字符串两种写法）。 */
export function effortIds(info) {
  const list = info && info.reasoning && Array.isArray(info.reasoning.efforts) ? info.reasoning.efforts : []
  return list.map((item) => (typeof item === 'string' ? item : item && item.id)).filter(Boolean)
}

/**
 * 选推理档：
 *  · 设置是 auto（默认）→ 单次请求用「低推理」（第一个非 off 的档），分片用最低档（通常是 off）；
 *  · 设置是具体档位 → 有就用，没有就取数值上最接近的那一档（换模型时不会直接报错）。
 */
export function pickEffort(ids, wanted, mode) {
  const list = Array.isArray(ids) ? ids : []
  if (!list.length) return undefined
  if (wanted && wanted !== 'auto') {
    if (list.includes(wanted)) return wanted
    const rank = EFFORT_RANK[wanted] !== undefined ? EFFORT_RANK[wanted] : EFFORT_RANK.medium
    let best = list[0]
    let gap = Infinity
    for (const id of list) {
      const value = EFFORT_RANK[id] !== undefined ? EFFORT_RANK[id] : EFFORT_RANK.medium
      if (Math.abs(value - rank) < gap) {
        best = id
        gap = Math.abs(value - rank)
      }
    }
    return best
  }
  if (mode === 'single') return list.find((id) => id !== 'off' && id !== 'none') || list[0]
  return list[0]
}

/**
 * 解析失败重试时把推理档往上提一档（封顶「中/高」）：
 * 实测 off 档重试常常还是 0 字，提一档比原样再发一次有用；但再往上会把输出预算烧在推理上。
 * 宿主公布的档位是 off / low / high / max（没有 medium），那种情况下封顶 high。
 */
export function bumpEffort(ids, current) {
  const list = Array.isArray(ids) ? ids : []
  const index = list.indexOf(current)
  if (index < 0) return current
  const next = list[index + 1]
  if (!next) return current
  const cap = list.includes('medium') ? 'medium' : list.includes('high') ? 'high' : null
  if (cap && list.indexOf(next) > list.indexOf(cap)) return cap
  return next
}
