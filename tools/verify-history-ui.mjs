/**
 * 历史面板 UI 验证：超过一屏的老消息不丢，能往前翻，翻的时候视口不被拽走。
 * 造 200 条（chat.json 上限）+ 12 条更早（chat-history.jsonl）。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
mkdirSync(SHOTS, { recursive: true })
const MAPS = join(ROOT, 'data/maps')
const ORIGIN = process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084')
const API = ORIGIN + '/dsh-mindmap/api'
const H = { 'content-type': 'application/json', 'x-mindmap': '1' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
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

const row = (n) => ({
  id: 'h' + String(n).padStart(4, '0'),
  role: n % 2 ? 'user' : 'assistant',
  text: (n <= 12 ? '更早 ' + n : '第 ' + n + ' 条') + '：这是一句测试用的历史内容',
  at: new Date(1700000000000 + n * 1000).toISOString(),
})

const mk = (id, level, text, x) => ({
  id, level, type: 'card', x, y: 0, w: 240, h: 56, autoSize: true, text, tags: [],
  depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user',
})

const main = async () => {
  const created = await call('/map/create', { title: '历史面板自检' })
  const id = created.id
  await call('/map/save', {
    id,
    doc: {
      version: 1, id, title: '历史面板自检', settings: {},
      cards: [mk('r', 1, '# 历史面板自检', 0), mk('a', 0, '一张普通的卡', 400)],
      edges: [{ id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null }],
      paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
  })
  const dir = join(MAPS, id, 'mindmap')
  mkdirSync(dir, { recursive: true })
  const recent = Array.from({ length: 200 }, (_, i) => row(i + 13))
  const older = Array.from({ length: 12 }, (_, i) => row(i + 1))
  writeFileSync(join(dir, 'chat.json'), JSON.stringify({ version: 2, messages: recent }, null, 2), 'utf8')
  writeFileSync(join(dir, 'chat-history.jsonl'), older.map((m) => JSON.stringify(m)).join('\n') + '\n', 'utf8')

  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    defaultViewport: { width: 1440, height: 900 },
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  const openPanel = async () => {
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('AI 对话'))
      btn && btn.click()
    })
    await sleep(1400)
  }
  const scroller = () =>
    page.evaluate(() => {
      const el = [...document.querySelectorAll('div')].find((n) => n.scrollHeight > n.clientHeight + 40 && getComputedStyle(n).overflowY === 'auto')
      if (!el) return null
      return { top: Math.round(el.scrollTop), height: Math.round(el.scrollHeight), client: Math.round(el.clientHeight) }
    })

  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2400)
  await openPanel()

  let text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  check('最近的 200 条直接铺开', text.includes('第 212 条') && text.includes('第 13 条'))
  check('更早的没铺开但报了数', text.includes('更早的 12 条'), text.slice(0, 80))
  const before = await scroller()
  check('打开时停在底部（最新消息）', Boolean(before) && before.top + before.client >= before.height - 8, JSON.stringify(before))

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '更早的 12 条')
    btn && btn.click()
  })
  await sleep(1200)
  text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  check('翻到最早的那条', text.includes('更早 1') && text.includes('更早 12'), text.slice(0, 80))
  check('翻转后按钮消失（已到顶）', !text.includes('更早的 12 条'))
  const after = await scroller()
  check('翻转时视口没被拽走', Boolean(after) && after.top + after.client >= after.height - 8, JSON.stringify(after))
  await page.screenshot({ path: join(SHOTS, '98-history-older.png') })

  // 刷新页面：历史还在，且又能往「已载入更早」的方向回溯
  await page.reload({ waitUntil: 'load' })
  await sleep(2200)
  await openPanel()
  text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  check('刷新后历史仍在', text.includes('第 212 条') && text.includes('更早的 12 条'))

  console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  await browser.close()

  await call('/map/delete', { id })
  await call('/map/purge', { id })
  console.log('test map removed:', id)
  if (results.some((r) => !r)) process.exitCode = 1
}

main().catch((e) => {
  console.error('FAILED', e)
  process.exit(1)
})
