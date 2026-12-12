/**
 * 历史持久化验证（分两段跑，中间重启宿主）：
 *
 *   node tools/verify-persist.mjs seed   造一张图 + 写死两份历史文件
 *   （重启插件）node tools/verify-persist.mjs after
 *
 * 要证明的：重启宿主、删图进回收站再恢复，面板拿到的历史都一模一样；
 * 200 条以外的部分翻得到；最后只清理自己造的那张图。
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const STATE = join(ROOT, 'tools/shots/persist-state.json')
const MAPS = join(ROOT, 'data/maps')
const ORIGIN = process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084')
const API = ORIGIN + '/dsh-mindmap/api'
const H = { 'content-type': 'application/json', 'x-mindmap': '1' }
const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

async function call(path, body) {
  const res = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: H,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status)
  return data
}

const OLD = [1, 2] // chat-history.jsonl 里的两条
const RECENT = [3, 4, 5] // chat.json 里的三条
const row = (n) => ({
  id: 'persist-' + n,
  role: n % 2 ? 'user' : 'assistant',
  text: '第 ' + n + ' 条 · 标记 ' + 'P' + n,
  at: new Date(1700000000000 + n * 1000).toISOString(),
})

async function seed() {
  mkdirSync(join(ROOT, 'tools/shots'), { recursive: true })
  // 上一次半途失败留下的同标题自检图，先按标题清掉（只认这个名字）
  const listed = await call('/maps')
  for (const m of listed.maps || []) {
    if (m.title !== '历史持久化自检') continue
    await call('/map/delete', { id: m.id })
    await call('/map/purge', { id: m.id })
  }
  const created = await call('/map/create', { title: '历史持久化自检' })
  const id = created.id
  await call('/map/save', {
    id,
    doc: {
      version: 1,
      id,
      title: '历史持久化自检',
      settings: {},
      cards: [{ id: 'r', level: 1, type: 'card', x: 0, y: 0, w: 240, h: 56, autoSize: true, text: '# 历史持久化自检', tags: [], depth: 1, state: 'none' }],
      edges: [],
      paths: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  })

  const dir = join(MAPS, id, 'mindmap')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'chat.json'), JSON.stringify({ version: 2, messages: RECENT.map(row) }, null, 2), 'utf8')
  writeFileSync(join(dir, 'chat-history.jsonl'), OLD.map((n) => JSON.stringify(row(n))).join('\n') + '\n', 'utf8')
  writeFileSync(STATE, JSON.stringify({ id }, null, 2), 'utf8')

  const hist = await call('/agent/history?id=' + id)
  check('seed: 面板拿到最近 3 条', (hist.messages || []).length === 3, 'n=' + (hist.messages || []).length)
  check('seed: 总量含更早的 2 条', hist.total === 5, 'total=' + hist.total)
  const before = await call('/agent/history-before?id=' + id + '&beforeId=persist-3&limit=60')
  check('seed: 往前翻到 2 条', (before.messages || []).length === 2, 'n=' + (before.messages || []).length)
  check('seed: 更早的顺序正确', before.messages?.[0]?.id === 'persist-1' && before.messages?.[1]?.id === 'persist-2')
}

async function after() {
  const { id } = JSON.parse(readFileSync(STATE, 'utf8'))
  const hist = await call('/agent/history?id=' + id)
  check('重启宿主后历史还在', (hist.messages || []).length === 3 && hist.total === 5, 'n=' + (hist.messages || []).length + ' total=' + hist.total)
  check('重启后内容一字不差', hist.messages?.[2]?.text === row(5).text)
  const before = await call('/agent/history-before?id=' + id + '&beforeId=persist-3&limit=60')
  check('重启后还能往前翻', (before.messages || []).length === 2)

  // 删掉 → 进回收站（目录整体搬走）
  await call('/map/delete', { id })
  const gone = await call('/agent/history?id=' + id)
  check('删除后该图历史读不到（目录已搬进回收站）', (gone.messages || []).length === 0)
  check('回收站里确实带着 mindmap 目录', readdirSync(join(ROOT, 'data/trash')).some((d) => existsSync(join(ROOT, 'data/trash', d, 'mindmap/chat.json'))))

  await call('/map/restore', { id })
  const back = await call('/agent/history?id=' + id)
  check('恢复后历史原样回来', (back.messages || []).length === 3 && back.total === 5, 'n=' + (back.messages || []).length)
  const backBefore = await call('/agent/history-before?id=' + id + '&beforeId=persist-3&limit=60')
  check('恢复后更早的那 2 条也在', (backBefore.messages || []).length === 2)

  // 只清理自己造的这张图
  await call('/map/delete', { id })
  await call('/map/purge', { id })
  const final = await call('/maps')
  check('自检用的图已清掉', !(final.maps || []).some((m) => m.id === id))
}

const phase = process.argv[2]
if (phase === 'seed') await seed()
else if (phase === 'after') await after()
else {
  console.error('用法：node tools/verify-persist.mjs seed|after')
  process.exit(2)
}

const passed = results.filter(Boolean).length
console.log('\n' + passed + '/' + results.length + ' 通过')
process.exit(passed === results.length ? 0 : 1)
