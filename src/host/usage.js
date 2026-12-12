/**
 * 每张导图的 AI 用量账本。
 *
 * 只记「这张图一共花了多少 token」——输入 / 输出分开记，外加请求次数。
 * 落在 `data/maps/<id>/mindmap/usage.json`，和图放一起（删图/回收站跟着走），
 * 不进导图正文（那不是内容，别进 revision）。
 *
 * 写入串行：同一条会话可能一边在跑工具、一边在算讲解，两个 addUsage 同时落盘会互相覆盖。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 超过这个量就在顶栏标红提示（「很高的上限」，正常用不到这么多）。 */
export const USAGE_WARN = 1000000

const FILE = join('mindmap', 'usage.json')
const chains = new Map()

function emptyUsage() {
  return { input: 0, output: 0, cached: 0, turns: 0, updatedAt: '', warnedAt: '' }
}

function normalize(usage) {
  const number = (value) => Math.max(0, Math.round(Number(value) || 0))
  return {
    input: number(usage?.inputTokens ?? usage?.input),
    output: number(usage?.outputTokens ?? usage?.output),
    cached: number(usage?.cacheReadTokens ?? usage?.cached),
  }
}

export async function readUsage(mapDirPath) {
  try {
    const parsed = JSON.parse(await readFile(join(mapDirPath, FILE), 'utf8'))
    return {
      input: Math.max(0, Number(parsed.input) || 0),
      output: Math.max(0, Number(parsed.output) || 0),
      cached: Math.max(0, Number(parsed.cached) || 0),
      turns: Math.max(0, Number(parsed.turns) || 0),
      updatedAt: String(parsed.updatedAt || ''),
      // 超上限提示被点掉的时间：只提一次就靠它
      warnedAt: String(parsed.warnedAt || ''),
    }
  } catch {
    return emptyUsage()
  }
}

async function writeUsage(mapDirPath, data) {
  await mkdir(join(mapDirPath, 'mindmap'), { recursive: true })
  const file = join(mapDirPath, FILE)
  const tmp = file + '.tmp'
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await rename(tmp, file)
  return data
}

/** 同一个文件的所有写入排队，避免并发覆盖。 */
function enqueue(mapDirPath, task) {
  const previous = chains.get(mapDirPath) || Promise.resolve()
  const next = previous.then(task)
  // 链上只留「已结束」的状态：一次写失败不能把后面的写全卡死
  chains.set(mapDirPath, next.then(() => undefined, () => undefined))
  return next
}

/**
 * 记一笔用量。没有用量（老宿主不给 usage）就什么都不写，别把 0 也累加进去。
 * @returns {Promise<object>} 记账后的累计值
 */
export function addUsage(mapDirPath, usage) {
  const delta = normalize(usage)
  if (!delta.input && !delta.output) return readUsage(mapDirPath)
  return enqueue(mapDirPath, async () => {
    const current = await readUsage(mapDirPath)
    const next = {
      input: current.input + delta.input,
      output: current.output + delta.output,
      cached: current.cached + delta.cached,
      turns: current.turns + 1,
      updatedAt: new Date().toISOString(),
      warnedAt: current.warnedAt,
    }
    return writeUsage(mapDirPath, next)
  })
}

/**
 * 用户点了「继续用」：记下时间，这张图以后不再弹超上限提示（"只弹一次"）。
 * 已经记过就直接返回，不重写文件。
 */
export function ackUsage(mapDirPath) {
  return enqueue(mapDirPath, async () => {
    const current = await readUsage(mapDirPath)
    if (current.warnedAt) return current
    return writeUsage(mapDirPath, { ...current, warnedAt: new Date().toISOString() })
  })
}

/** 面板直接用的形状。 */
export function usageView(usage) {
  const total = usage.input + usage.output
  return {
    input: usage.input,
    output: usage.output,
    cached: usage.cached,
    turns: usage.turns,
    total,
    limit: USAGE_WARN,
    warn: total >= USAGE_WARN,
    // 提示已经被点掉（或者根本没到线）：客户端据此决定还要不要自动弹
    warned: Boolean(usage.warnedAt),
    updatedAt: usage.updatedAt,
  }
}
