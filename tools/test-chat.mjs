/** 对话存储的单测：历史不许悄悄丢、并发不许互相覆盖。 */
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appendChat, chatTotal, listChat, listChatBefore, patchChat, removeChatPair } from '../src/host/chatStore.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const root = await mkdtemp(join(tmpdir(), 'dsh-mindmap-chat-'))
const mapDir = join(root, 'maps', 'demo')

const msg = (n, extra = {}) => ({ id: 'm' + String(n).padStart(4, '0'), role: n % 2 ? 'user' : 'assistant', text: '第 ' + n + ' 条', at: new Date(1700000000000 + n).toISOString(), ...extra })

// 1. 基本读写
await appendChat(mapDir, [msg(1), msg(2), msg(3)])
let view = await listChat(mapDir)
check('append + list', view.length === 3 && view[0].id === 'm0001' && view[2].text === '第 3 条')
check('total 算上更早的', (await chatTotal(mapDir)) === 3)

// 2. 超过 200 条：老的挪进 jsonl，一条都不丢
for (let n = 4; n <= 250; n++) await appendChat(mapDir, [msg(n)])
view = await listChat(mapDir)
const total = await chatTotal(mapDir)
check('视图窗口封顶 200', view.length === 200, 'view=' + view.length)
check('总量仍等于写入数', total === 250, 'total=' + total)
check('最新一条在视图末尾', view[199].id === 'm0250')
check('视图最老的是第 51 条', view[0].id === 'm0051', 'got=' + view[0].id)

// 3. 往前翻能一直翻到第 1 条
const older = await listChatBefore(mapDir, view[0].id, 200)
check('载入更早拿到前 50 条', older.messages.length === 50, 'got=' + older.messages.length)
check('回溯顺序与写入一致', older.messages[0].id === 'm0001' && older.messages[49].id === 'm0050')
check('翻到头 more=false', older.more === false)
check('beforeId 是第一条时为空', (await listChatBefore(mapDir, 'm0001', 50)).messages.length === 0)

// 4. 改一条 / 删一对
await patchChat(mapDir, 'm0250', { kept: true, createdCardId: 'c1' })
view = await listChat(mapDir)
check('patch 落盘', view.find((m) => m.id === 'm0250').kept === true)

await appendChat(mapDir, [
  { id: 'e1', role: 'user', kind: 'explain', cardId: 'c9', text: '解释一下', at: 'T1' },
  { id: 'e2', role: 'assistant', kind: 'explain', cardId: 'c9', text: '它是……', at: 'T1' },
])
const left = await removeChatPair(mapDir, 'e2')
check('删解释问答对', !left.some((m) => m.id === 'e1') && !left.some((m) => m.id === 'e2'))

// 5. 并发写不丢
const fresh = join(root, 'maps', 'race')
await Promise.all(Array.from({ length: 24 }, (_, i) => appendChat(fresh, [msg(100 + i)])))
const raced = await listChat(fresh)
check('24 个并发 append 都在', raced.length === 24, 'got=' + raced.length)
check('并发后总量对得上', (await chatTotal(fresh)) === 24)
check(
  '并发后没有残留临时文件',
  (await readdir(join(fresh, 'mindmap'))).filter((f) => f.endsWith('.tmp')).length === 0,
)

// 6. 目录不存在时安静返回空
check('没聊过就是空数组', (await listChat(join(root, 'nope'))) .length === 0)
check('没聊过总量为 0', (await chatTotal(join(root, 'nope'))) === 0)

await rm(root, { recursive: true, force: true })
const passed = results.filter(Boolean).length
console.log('\n' + passed + '/' + results.length + ' 通过')
process.exit(passed === results.length ? 0 : 1)
