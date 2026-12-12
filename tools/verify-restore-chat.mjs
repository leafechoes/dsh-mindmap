/**
 * 「删掉再恢复」整条链路：图删了、会话归档了，恢复后能不能接着聊、历史还在不在。
 */
import { createRequire } from 'node:module'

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

const mk = (id, level, text, x) => ({
  id, level, type: 'card', x, y: 0, w: 240, h: 56, autoSize: true, text, tags: [],
  depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user',
})

const created = await call('/map/create', { title: '恢复会话自检' })
const id = created.id
await call('/map/save', {
  id,
  doc: {
    version: 1, id, title: '恢复会话自检', settings: {},
    cards: [mk('r', 1, '# 恢复会话自检', 0), mk('a', 0, '细胞呼吸把有机物里的能量放出来', 400)],
    edges: [{ id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null }],
    paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
})

const first = await call('/agent/chat', { id, message: '只回答两个字：收到' })
const sessionA = first.sessionId || ''
const afterFirst = await call('/agent/history?id=' + id)
check('第一次对话落盘', (afterFirst.messages || []).length >= 2 && afterFirst.total >= 2, 'n=' + (afterFirst.messages || []).length)
check('拿到会话 id', Boolean(sessionA), sessionA)

// 删掉（会话归档、目录进回收站）→ 恢复
await call('/map/delete', { id })
await call('/map/restore', { id })
const restored = await call('/agent/history?id=' + id)
check('恢复后历史还在', (restored.messages || []).length === (afterFirst.messages || []).length, 'n=' + (restored.messages || []).length)
check('恢复后首条内容没变', restored.messages?.[0]?.text === afterFirst.messages?.[0]?.text)

// 接着聊：会话应当被唤醒/重建，历史继续往上长
const second = await call('/agent/chat', { id, message: '再回答两个字：收到' })
const afterSecond = await call('/agent/history?id=' + id)
check('恢复后还能接着聊', Boolean(second.reply) && (afterSecond.messages || []).length > (restored.messages || []).length, 'n=' + (afterSecond.messages || []).length + ' mode=' + second.mode)
check('第二轮也进历史', (afterSecond.messages || []).some((m) => String(m.text || '').includes('再回答')))
const sessionB = (await call('/agent/session?id=' + id)).sessionId || ''
check('会话沿用同一条（没被拆成新的）', sessionB === sessionA, sessionA + ' → ' + sessionB)

await call('/map/delete', { id })
await call('/map/purge', { id })
const listed = await call('/maps')
check('自检图已清掉', !(listed.maps || []).some((m) => m.id === id))

const passed = results.filter(Boolean).length
console.log('\n' + passed + '/' + results.length + ' 通过')
process.exit(passed === results.length ? 0 : 1)
