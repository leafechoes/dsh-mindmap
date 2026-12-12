/**
 * 每图对话记录（mindmap/chat.json + mindmap/chat-history.jsonl）。
 *
 * 定位：给「对话面板」用的抄本。真会话 Agent 的模型侧历史在宿主里
 * （`~/.dsh/sessions/<cwd slug>/<sessionId>/session.v4.jsonl.zstd`），这里保证
 * **面板这块永远查得到**：关面板、切图、重启 DSH、删图再从回收站恢复，都不丢。
 *
 * 两层存储：
 *   · chat.json         最近 VIEW_LIMIT 条，面板一次铺开的量，整文件原子替换；
 *   · chat-history.jsonl 更早的消息，只追加、永不删，面板按「载入更早」往回翻。
 * 早期版本只有一层并且硬截断 60 条，翻过 30 轮就悄悄丢掉最早的内容——这里改掉。
 *
 * 同一张图的读改写全部排队，避免并发（聊天 + 解释 + 保留卡片）互相覆盖。
 */
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const VIEW_LIMIT = 200

const queues = new Map()

function mmDir(mapDir) {
  return join(mapDir, 'mindmap')
}

function viewFile(mapDir) {
  return join(mmDir(mapDir), 'chat.json')
}

function archiveFile(mapDir) {
  return join(mmDir(mapDir), 'chat-history.jsonl')
}

/** 同一张图串行读改写；前一次失败不影响后一次。 */
function serial(mapDir, fn) {
  const prev = queues.get(mapDir) || Promise.resolve()
  const run = prev.then(fn, fn)
  const tail = run.then(
    () => {},
    () => {},
  )
  queues.set(mapDir, tail)
  tail.then(() => {
    if (queues.get(mapDir) === tail) queues.delete(mapDir)
  })
  return run
}

async function readView(mapDir) {
  try {
    const data = JSON.parse(await readFile(viewFile(mapDir), 'utf8'))
    return Array.isArray(data.messages) ? data.messages : []
  } catch {
    return []
  }
}

/** 先写临时文件再改名，写到一半崩掉也不会留下半个 JSON。 */
async function writeView(mapDir, messages) {
  await mkdir(mmDir(mapDir), { recursive: true })
  const file = viewFile(mapDir)
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 7)}.tmp`
  await writeFile(tmp, JSON.stringify({ version: 2, messages }, null, 2), 'utf8')
  await rename(tmp, file)
}

async function appendArchive(mapDir, messages) {
  if (!messages.length) return
  await mkdir(mmDir(mapDir), { recursive: true })
  await appendFile(archiveFile(mapDir), messages.map((m) => JSON.stringify(m)).join('\n') + '\n', 'utf8')
}

async function readArchive(mapDir) {
  try {
    const text = await readFile(archiveFile(mapDir), 'utf8')
    const out = []
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        out.push(JSON.parse(line))
      } catch {
        /* 半行（上次写到一半被打断）跳过即可 */
      }
    }
    return out
  } catch {
    return []
  }
}

/** 面板用：最近的一屏消息。 */
export async function listChat(mapDir) {
  return readView(mapDir)
}

/** 一共存了多少条（含更早的那些）。 */
export async function chatTotal(mapDir) {
  const [archive, view] = await Promise.all([readArchive(mapDir), readView(mapDir)])
  return archive.length + view.length
}

/** 往前翻：beforeId 之前的 limit 条（beforeId 空则取末尾之前的所有更早消息）。 */
export async function listChatBefore(mapDir, beforeId, limit = 60) {
  const all = (await readArchive(mapDir)).concat(await readView(mapDir))
  const index = beforeId ? all.findIndex((m) => m.id === beforeId) : all.length
  const end = index < 0 ? all.length : index
  const start = Math.max(0, end - Math.max(1, Math.min(200, Number(limit) || 60)))
  return { messages: all.slice(start, end), total: all.length, more: start > 0 }
}

export function appendChat(mapDir, list) {
  return serial(mapDir, async () => {
    let messages = (await readView(mapDir)).concat(list)
    if (messages.length > VIEW_LIMIT) {
      const cut = messages.length - VIEW_LIMIT
      await appendArchive(mapDir, messages.slice(0, cut))
      messages = messages.slice(cut)
    }
    await writeView(mapDir, messages)
    return messages
  })
}

/** 改一条消息（例如给解释打上「已保留」并记下生成的卡 id）。 */
export function patchChat(mapDir, id, patch) {
  return serial(mapDir, async () => {
    const messages = (await readView(mapDir)).map((m) => (m.id === id ? { ...m, ...patch } : m))
    await writeView(mapDir, messages)
    return messages
  })
}

/** 删掉一条消息的「问答对」（解释卡没保留就整段丢弃）。 */
export function removeChatPair(mapDir, id) {
  return serial(mapDir, async () => {
    const messages = await readView(mapDir)
    const target = messages.find((m) => m.id === id)
    if (!target) return messages
    const keep = (m) => {
      if (m.id === id) return false
      // 同一张贴、同一张卡的解释提问也一起删
      return !(m.kind === 'explain' && target.kind === 'explain' && m.cardId === target.cardId && m.role === 'user' && m.at === target.at)
    }
    const next = messages.filter(keep)
    await writeView(mapDir, next)
    return next
  })
}
