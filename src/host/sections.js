/**
 * 材料的分节与检索（纯函数，宿主侧共用：导入时建索引、Agent 的读/搜工具、各条 AI 链路的预检索）。
 *
 * 为什么要有这一层：材料一长，就不能再「整份塞进上下文」——
 *   · 解析时存全文、导入时算好「节」，之后**按节取用**；
 *   · 讲解 / 体检 / 出题 / 对话都改成「先用关键词在材料里搜到那几段，再塞进上下文」；
 *   · 建图改成「按章分片」，一次请求只碰一章。
 * 材料正文本来就是 markdown（docx 的 Heading、pptx / pdf 每页都是 `## 第 N 页`），
 * 所以分节不用模型来猜，直接扫标题即可。
 */

/** 「第 3 页」「第 12 页：标题」里的页码，pdf / pptx 的天然结构。 */
const PAGE_RE = /第\s*(\d+)\s*页/

function pageOf(title) {
  const hit = PAGE_RE.exec(String(title || ''))
  return hit ? Number(hit[1]) : 0
}

/**
 * 把材料正文切成「节」：每个 markdown 标题起一节，一直延伸到下一个标题。
 * @returns {Array<{i:number, level:number, title:string, from:number, to:number, chars:number, page?:number}>}
 */
export function buildSections(text) {
  const raw = String(text || '')
  if (!raw) return []
  const parts = []
  let offset = 0
  for (const line of raw.split('\n')) {
    const hit = /^(#{1,6})\s+(\S.*)$/.exec(line)
    if (hit) parts.push({ level: hit[1].length, title: hit[2].trim(), from: offset })
    offset += line.length + 1
  }
  if (!parts.length) return [{ i: 1, level: 0, title: '（全文）', from: 0, to: raw.length, chars: raw.length }]
  const out = []
  if (parts[0].from > 0) out.push({ level: 0, title: '（开头）', from: 0, to: parts[0].from })
  parts.forEach((part, index) => {
    out.push({ level: part.level, title: part.title, from: part.from, to: index + 1 < parts.length ? parts[index + 1].from : raw.length })
  })
  return out.map((item, index) => {
    const page = pageOf(item.title)
    return {
      i: index + 1,
      level: item.level,
      title: item.title,
      from: item.from,
      to: item.to,
      chars: Math.max(0, item.to - item.from),
      ...(page ? { page } : null),
    }
  })
}

/** 一节 / 一段的正文。 */
export function sectionText(text, section) {
  const raw = String(text || '')
  if (!section) return raw
  return raw.slice(Math.max(0, section.from), Math.min(raw.length, section.to))
}

/**
 * 按段落把一段文字切成不超过 maxChars 的几片（先按空行，再按换行，最后硬切）。
 * 建图按片请求，靠它保证每片都进得去模型上下文。
 */
export function cutByParagraph(text, maxChars = 6000) {
  const raw = String(text || '')
  if (!raw) return []
  if (raw.length <= maxChars) return [raw]
  const blocks = []
  for (const block of raw.split(/\n{2,}/)) {
    if (block.length <= maxChars) {
      blocks.push(block)
      continue
    }
    for (const line of block.split('\n')) {
      if (line.length <= maxChars) {
        blocks.push(line)
        continue
      }
      for (let at = 0; at < line.length; at += maxChars) blocks.push(line.slice(at, at + maxChars))
    }
  }
  const out = []
  let current = ''
  for (const block of blocks) {
    if (!current) {
      current = block
      continue
    }
    if (current.length + block.length + 2 <= maxChars) {
      current += '\n\n' + block
      continue
    }
    out.push(current)
    current = block
  }
  if (current) out.push(current)
  return out
}

/**
 * 把一份材料排成「章」：连续的小节累加到 maxChars 一章。
 * 「章」用来建导图的顶层卡片；每章再按片喂给模型。
 * pdf / pptx 只有「第 N 页」这种标题时，章名合成「第 3–10 页」。
 */
export function planChapters(text, maxChars = 12000) {
  const raw = String(text || '')
  const sections = buildSections(raw)
  const groups = []
  let current = null
  for (const section of sections) {
    if (!current) {
      current = { sections: [section], from: section.from, to: section.to, chars: section.chars }
      continue
    }
    if (current.chars + section.chars <= maxChars) {
      current.sections.push(section)
      current.to = section.to
      current.chars = current.to - current.from
      continue
    }
    groups.push(current)
    current = { sections: [section], from: section.from, to: section.to, chars: section.chars }
  }
  if (current) groups.push(current)
  return groups.map((group, index) => {
    const first = group.sections[0]
    const pages = group.sections.map((item) => item.page).filter(Boolean)
    let title = first.title
    if (pages.length && pages.length === group.sections.length) {
      const low = Math.min(...pages)
      const high = Math.max(...pages)
      title = low === high ? `第 ${low} 页` : `第 ${low}–${high} 页`
    }
    return {
      i: index + 1,
      title,
      level: first.level,
      page: pages.length ? Math.min(...pages) : 0,
      from: group.from,
      to: group.to,
      chars: group.chars,
      text: raw.slice(group.from, group.to),
    }
  })
}

const STOP_WORDS = new Set([
  '什么',
  '怎么',
  '怎样',
  '为什么',
  '如何',
  '是否',
  '可以',
  '请问',
  '这个',
  '那个',
  '这些',
  '那些',
  '我们',
  '你们',
  '他们',
  '一下',
  '一个',
  '是不是',
  '有没有',
  '帮我',
  '讲讲',
  '解释',
  '说明',
])

/** 从一句话里挑几个能拿去找材料的词（中文没有分词，按标点/空白切，再丢虚词）。 */
export function keywordsOf(text, limit = 5) {
  const raw = String(text || '')
  const out = []
  const seen = new Set()
  for (const token of raw.split(/[^\p{L}\p{N}]+/u)) {
    const word = token.trim()
    if (word.length < 2 || word.length > 24) continue
    if (STOP_WORDS.has(word)) continue
    if (seen.has(word)) continue
    seen.add(word)
    out.push(word)
    if (out.length >= limit) break
  }
  return out
}

/** 在正文里找一处关键词，找不到就逐步截短再试（中文常见：整句搜不到，"二次函数"能搜到）。 */
function locate(text, lower, query) {
  const tries = [query]
  if (query.length > 8) tries.push(query.slice(0, 8))
  if (query.length > 6) tries.push(query.slice(0, 6))
  if (query.length > 4) tries.push(query.slice(0, 4))
  for (const needle of tries) {
    const at = lower.indexOf(needle.toLowerCase())
    if (at >= 0) return { at, needle }
  }
  return null
}

/**
 * 跨材料检索：给几个关键词，回一段「可以直接塞进上下文的原文摘录」。
 *
 * 命中不了就退回「三字滑窗」——中文提问常常整句搜不到，
 * 但里面总有两三个字能对上，用它先定位到某一节再摘出来比搜不到更有用。
 * @returns {{text:string, hits:number, queries:string[]}}
 */
export function searchMaterials(items, queries, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 5)
  const window = Math.max(80, Number(options.window) || 220)
  const maxChars = Math.max(400, Number(options.maxChars) || 3600)
  const list = (Array.isArray(items) ? items : []).filter((item) => item && item.text)
  const words = (Array.isArray(queries) ? queries : [queries]).map((item) => String(item || '').trim()).filter(Boolean)
  if (!list.length || !words.length) return { text: '', hits: 0, queries: words }

  const hits = []
  const seen = new Set()
  for (const item of list) {
    const lower = item.text.toLowerCase()
    for (const word of words) {
      const found = locate(item.text, lower, word)
      if (!found) continue
      const key = item.name + '|' + Math.floor(found.at / 200)
      if (seen.has(key)) continue
      seen.add(key)
      hits.push({ name: item.name, at: found.at, needle: found.needle, text: item.text })
      if (hits.length >= limit) break
    }
    if (hits.length >= limit) break
  }

  // 一个词都没命中：用三字滑窗在材料里找最像的一节
  if (!hits.length) {
    const word = words.reduce((best, item) => (item.length > String(best).length ? item : best), '')
    const shingles = []
    for (let i = 0; i + 3 <= word.length && shingles.length < 24; i += 1) shingles.push(word.slice(i, i + 3))
    for (const item of list) {
      const lower = item.text.toLowerCase()
      const scored = []
      for (const shingle of shingles) {
        let at = lower.indexOf(shingle.toLowerCase())
        let guard = 0
        while (at >= 0 && guard < 3) {
          scored.push({ at, shingle })
          at = lower.indexOf(shingle.toLowerCase(), at + shingle.length)
          guard += 1
        }
      }
      if (!scored.length) continue
      // 命中最密的那一片（把落点按 2000 字分桶，取桶里命中最多的）
      const buckets = new Map()
      for (const point of scored) {
        const bucket = Math.floor(point.at / 2000)
        buckets.set(bucket, (buckets.get(bucket) || 0) + 1)
      }
      let bestBucket = -1
      let bestScore = 0
      for (const [bucket, score] of buckets) {
        if (score > bestScore) {
          bestScore = score
          bestBucket = bucket
        }
      }
      if (bestBucket < 0) continue
      hits.push({ name: item.name, at: bestBucket * 2000, needle: word.slice(0, 4), text: item.text, fuzzy: true })
      if (hits.length >= Math.min(2, limit)) break
    }
  }

  const blocks = []
  let used = 0
  for (const hit of hits) {
    const start = Math.max(0, hit.at - Math.floor(window / 2))
    const end = Math.min(hit.text.length, start + window)
    const snippet = hit.text.slice(start, end).replace(/\s+/g, ' ').trim()
    if (!snippet) continue
    const block = `（${hit.name}${hit.fuzzy ? ' · 按关键字模糊定位' : ''}）\n…${snippet}…`
    if (used + block.length > maxChars) break
    blocks.push(block)
    used += block.length
  }
  return { text: blocks.join('\n\n'), hits: blocks.length, queries: words }
}

/* ------------------------------------------------------------ 相似度兜底 */

/** 中文按两字一组、英文数字按词切，用来做"换个说法也能对上"的粗匹配。 */
export function gramsOf(text) {
  const clean = String(text || '').toLowerCase()
  const out = new Set()
  for (const run of clean.match(/[\u4e00-\u9fa5]+/g) || []) {
    for (let i = 0; i + 2 <= run.length; i += 1) out.add(run.slice(i, i + 2))
  }
  for (const word of clean.match(/[a-z0-9]{2,}/g) || []) out.add(word)
  return [...out]
}

/**
 * 字面搜不到时的**相似度兜底**：不算语义，只算"两字组重合"。
 *
 * 中文里同义词往往共享字（二次函数 / 抛物线 不共享，但 顶点 / 对称轴 这类能对上，
 * "求最值的方法" 和 "最值的求法" 也能对上），比纯 indexOf 宽松得多，而且不花 token。
 * 按 1200 字分桶打分，取分最高的几桶，返回桶里的原文。
 */
export function similarSearch(items, queries, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 3)
  const window = Math.max(160, Number(options.window) || 300)
  const maxChars = Math.max(400, Number(options.maxChars) || 3000)
  const wanted = new Set()
  for (const query of Array.isArray(queries) ? queries : [queries]) {
    for (const gram of gramsOf(query)) wanted.add(gram)
  }
  if (!wanted.size) return { text: '', hits: 0, queries: [] }

  const BUCKET = 1200
  const picked = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.text) continue
    const lower = item.text.toLowerCase()
    const scores = new Map()
    for (const gram of wanted) {
      let at = lower.indexOf(gram)
      let guard = 0
      while (at >= 0 && guard < 3) {
        const bucket = Math.floor(at / BUCKET)
        scores.set(bucket, (scores.get(bucket) || 0) + 1)
        guard += 1
        at = lower.indexOf(gram, at + gram.length)
      }
    }
    let best = -1
    let bestScore = 0
    for (const [bucket, score] of scores) {
      if (score > bestScore) {
        bestScore = score
        best = bucket
      }
    }
    if (best < 0) continue
    const coverage = bestScore / wanted.size
    // 至少要命中两处（很短的关键词除外），否则「作用」「方法」这种常用两字组会到处误伤
    if (bestScore < Math.min(2, wanted.size)) continue
    if (coverage < 0.2) continue
    picked.push({ name: item.name, text: item.text, start: best * BUCKET, score: coverage })
  }
  picked.sort((a, b) => b.score - a.score)

  const blocks = []
  let used = 0
  for (const hit of picked.slice(0, limit)) {
    const start = Math.max(0, hit.start - 80)
    const end = Math.min(hit.text.length, start + window * 2)
    const snippet = hit.text.slice(start, end).replace(/\s+/g, ' ').trim()
    if (!snippet) continue
    const block = `（${hit.name} · 按相似度定位，命中约 ${Math.round(hit.score * 100)}% 的两字组）\n…${snippet}…`
    if (used + block.length > maxChars) break
    blocks.push(block)
    used += block.length
  }
  return { text: blocks.join('\n\n'), hits: blocks.length, queries: [] }
}

/**
 * 前两级检索串起来用：**关键词定位 → 相似度**，并把「命中在第几级」一起带出去。
 *
 * 注意第一级的名字是 `keyword` 而不是 `literal`：`searchMaterials` 自己就带一段
 * 「整句搜不到就截短重试、再不行用三字滑窗定位」的兜底，那些也算第一级
 * （都是关键词级别的定位，只是比 indexOf 松一点）。
 *
 * 第三级（让模型把问题改写成教材用词）要调模型，不属于纯函数，留在宿主的
 * `searchMaterialsSmart` 里；但它**只在 tier === 'none' 时**才发生，所以四路（对话 /
 * 解释 / 体检 / 出题）全开扩词也不会在正常命中时多花一次请求。
 *
 * @returns {{text:string, hits:number, queries:string[], tier:'keyword'|'similar'|'none'}}
 */
export function searchTwoTiers(items, queries, options = {}) {
  const keyword = searchMaterials(items, queries, options)
  if (keyword.hits) return { ...keyword, tier: 'keyword' }
  const fuzzy = similarSearch(items, queries, options)
  if (fuzzy.hits) return { ...fuzzy, tier: 'similar' }
  return { ...keyword, tier: 'none' }
}
