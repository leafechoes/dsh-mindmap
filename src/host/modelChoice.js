/**
 * 每张图的「模型 + 思考等级」——`mindmap/model.json`。
 *
 * 为什么要有这一层：
 *   以前聊天走 `agent.json.effort`、材料生成走 `gen.json.effort`，两个口子各管一半，
 *   界面上也只有材料页那个「生成质量」。用户现在要的是「这张图用哪个模型、想多深」，
 *   所以收成一份选择，聊天 / 生成 / 体检 / 出题都读它。
 *
 * 目录**不硬编码**：现读宿主的 `llm` 服务（`listProviders` / `listModels` / `resolveModelInfo`），
 * 和 DSH 自己的模型选择器同一份来源；换账号、登录态变化、模型下架都会跟着变。
 * 读不到目录时退回宿主默认模型，界面那边拿不到目录就不显示选择条（不假装有模型）。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serviceOf } from './dsh/capability.js'

const FILE = 'model.json'
/** 目录缓存：面板每次打开都会问一次，30 秒内不重复打宿主（登录态变化最多晚半分钟）。 */
const CACHE_MS = 30_000
let cached = { at: 0, value: null }

function str(value) {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
}

/** 读这张图存的选择；没有 / 坏了都返回 null（按默认算，不报错）。 */
export async function readChoice(dir) {
  try {
    const parsed = JSON.parse(await readFile(join(dir, FILE), 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    const provider = str(parsed.provider).trim()
    const model = str(parsed.model).trim()
    if (!provider || !model) return null
    return { provider, model, effort: str(parsed.effort).trim() }
  } catch {
    return null
  }
}

/** 原子写：先写 .tmp 再改名，中途断电不会留下半份 JSON。 */
export async function writeChoice(dir, choice) {
  await mkdir(dir, { recursive: true })
  const file = join(dir, FILE)
  const tmp = file + '.tmp'
  const body = {
    version: 1,
    provider: str(choice && choice.provider),
    model: str(choice && choice.model),
    effort: str(choice && choice.effort),
    updatedAt: new Date().toISOString(),
  }
  await writeFile(tmp, JSON.stringify(body, null, 2), 'utf8')
  await rename(tmp, file)
}

/** 一个目录条目的推理档（兼容字符串与 {id,name} 两种写法）。 */
export function effortsOf(entry) {
  const list = entry && entry.reasoning && Array.isArray(entry.reasoning.efforts) ? entry.reasoning.efforts : []
  return list
    .map((item) => {
      if (typeof item === 'string') return item ? { id: item } : null
      if (!item || !item.id) return null
      return {
        id: str(item.id),
        ...(item.name ? { name: str(item.name) } : {}),
        ...(item.description ? { description: str(item.description) } : {}),
      }
    })
    .filter(Boolean)
}

/** 在目录里找一张确切的模型；找不到返回 null。 */
export function findModel(catalog, provider, model) {
  const groups = (catalog && catalog.groups) || []
  const group = groups.find((item) => item.id === provider)
  if (!group) return null
  return (group.models || []).find((item) => item.id === model) || null
}

/**
 * 这个模型默认用哪一档：
 *   · DeepSeek 模型 → 「标准」（high）：用户 2026-12-13 明确要的默认值，
 *     不再沿用宿主 profile 里的 max（那是给主对话调的，往这里套会烧推理预算）；
 *   · 别的模型 → 适配器自己公布的默认档；没有再退 high / 第一档。
 */
export function defaultEffortFor(catalog, provider, model) {
  const entry = findModel(catalog, provider, model)
  const efforts = effortsOf(entry)
  const ids = efforts.map((item) => item.id)
  if (!ids.length) return ''
  const deepseek = /deepseek/i.test(str(model))
  const preferred = deepseek ? 'high' : str(entry && entry.reasoning && entry.reasoning.defaultEffort)
  if (preferred && ids.includes(preferred)) return preferred
  if (ids.includes('high')) return 'high'
  return ids[0]
}

/**
 * 把任意形状的选择收成目录里合法的一条：provider / model 不在目录里就退到第一个可用模型，
 * effort 不在该模型的支持列表里就退到默认档。空目录返回 DSH 默认（effort 仍按上面那条规则）。
 */
export function normalizeChoice(catalog, raw) {
  const groups = (catalog && catalog.groups) || []
  const wanted = raw && typeof raw === 'object' ? raw : {}
  if (!groups.length) {
    // 目录读不到时：存过的选择原样用（别因为一次列目录失败就把用户的选择换掉），否则用宿主默认
    const base = wanted.provider && wanted.model ? wanted : (catalog && catalog.default) || wanted
    const provider = str(base.provider)
    const model = str(base.model)
    const effort = str(wanted.effort) || defaultEffortFor(catalog, provider, model)
    return { provider, model, effort }
  }
  let provider = str(wanted.provider)
  let model = str(wanted.model)
  let entry = findModel(catalog, provider, model)
  if (!entry && model) {
    // 目录去重后路由可能换了（比如同一模型从「账号」归到「API Key」）：
    // 先在别的提供方里按**模型 id** 找同一个模型，别静默换成另一个模型
    for (const group of groups) {
      const hit = (group.models || []).find((item) => item.id === model)
      if (hit) {
        provider = group.id
        entry = hit
        break
      }
    }
  }
  if (!entry) {
    // 这个模型确实不在了：退到第一个可用提供方的第一个模型
    const group = groups.find((item) => (item.models || []).length)
    if (group) {
      provider = group.id
      const first = (group.models || [])[0]
      model = first ? first.id : ''
      entry = first || null
    }
  }
  let effort = str(wanted.effort)
  const ids = effortsOf(entry).map((item) => item.id)
  if (!effort || !ids.includes(effort)) effort = defaultEffortFor(catalog, provider, model)
  return { provider, model, effort }
}

/**
 * 宿主现在的模型目录（和 DSH 自己的模型选择器同源）。
 * **保留每个提供方**：同一个模型挂在「DeepSeek 账号」和「DeepSeek API Key」下是两条真实路由
 * （配额 / 凭据分开），不能合并；界面那边用后缀区分，不用原生 <optgroup>。
 * @returns {{groups: Array, failures: Array, default: object}}
 *   groups: [{ id, name, models: [{ id, name, description?, reasoning?: { efforts, defaultEffort? } }] }]
 */
export async function buildCatalog(ctx) {
  const llm = serviceOf(ctx, 'llm')
  const defaultSelection = serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.() || {}
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
    return { groups: [], failures: [], default: defaultSelection }
  }
  if (!cached.value || Date.now() - cached.at >= CACHE_MS) {
    let providers = []
    try {
      providers = llm.listProviders() || []
    } catch {
      providers = []
    }
    const groups = []
    const failures = []
    for (const provider of providers) {
      if (!provider || !provider.id) continue
      try {
        const models = (await llm.listModels(provider.id)) || []
        const entries = []
        for (const model of models) {
          if (!model || !model.id) continue
          let resolved = null
          try {
            resolved = typeof llm.resolveModelInfo === 'function' ? await llm.resolveModelInfo(provider.id, model.id) : null
          } catch {
            resolved = null
          }
          const efforts = effortsOf({ reasoning: resolved && resolved.reasoning })
          entries.push({
            id: str(model.id),
            name: str(model.name) || str(model.id),
            ...(model.description ? { description: str(model.description) } : {}),
            ...(efforts.length
              ? {
                  reasoning: {
                    efforts,
                    ...(resolved && resolved.reasoning && resolved.reasoning.defaultEffort
                      ? { defaultEffort: str(resolved.reasoning.defaultEffort) }
                      : {}),
                  },
                }
              : {}),
          })
        }
        if (entries.length) {
          groups.push({ id: str(provider.id), name: str(provider.name) || str(provider.id), models: entries })
        }
      } catch (error) {
        failures.push({ id: str(provider.id), name: str(provider.name) || str(provider.id), message: str(error && error.message) || '模型目录读取失败' })
      }
    }
    cached = { at: Date.now(), value: { groups, failures } }
  }
  const value = cached.value
  return { groups: value.groups, failures: value.failures, default: defaultSelection }
}

/**
 * 这张图最终该用哪套选择。
 * @returns {{provider, model, effort, saved}} saved = 是不是从 model.json 读到的
 */
export async function resolveChoice(ctx, dir) {
  const catalog = await buildCatalog(ctx)
  const saved = await readChoice(dir)
  const choice = normalizeChoice(catalog, saved || catalog.default)
  return { ...choice, saved: Boolean(saved) }
}
