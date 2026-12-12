/**
 * 统一会话验证：AI 解释写进会话历史，离开界面再回来还在；保留/删除都从历史里操作。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
mkdirSync(SHOTS, { recursive: true })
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

const mk = (id, level, text, x, y) => ({
  id, level, type: 'card', x, y, w: 240, h: 56, autoSize: true, text, tags: [],
  depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user',
})

const main = async () => {
  const created = await call('/map/create', { title: '统一会话自检' })
  const id = created.id
  await call('/map/save', {
    id,
    doc: {
      version: 1, id, title: '统一会话自检', view: { x: 0, y: 0, zoom: 1 },
      settings: { learnMode: 'detail' },
      cards: [mk('r', 1, '# 统一会话自检', 0, 0), mk('a', 0, '光合作用把光能变成化学能', 460, 0)],
      edges: [{ id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null }],
      paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
  })

  // 0) 用户这句话必须立刻落历史（即使回复很慢/失败）：否则面板回拉历史时会把刚发的消息「吃掉」
  const probe = await call('/map/create', { title: '历史自检' })
  const flight = call('/agent/chat', { id: probe.id, message: '只回答两个字：收到' })
  await sleep(900)
  const midFlight = await call('/agent/history?id=' + probe.id)
  check('user message recorded before the reply', (midFlight.messages || []).some((m) => m.role === 'user'), 'messages=' + (midFlight.messages || []).length)
  await flight
  const settled = await call('/agent/history?id=' + probe.id)
  check('reply lands after it', (settled.messages || []).length >= 2)
  await call('/map/delete', { id: probe.id })
  await call('/map/purge', { id: probe.id })
  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    defaultViewport: { width: 1440, height: 900 },
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('401') && !m.text().includes('404')) errors.push(m.text())
  })

  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2400)

  // 右键第二张卡 → AI 解释
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('光合作用'))
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 20, clientY: r.y + 12 }))
  })
  await sleep(400)
  const clicked = await page.evaluate(() => {
    const item = [...document.querySelectorAll('div')].find((n) => n.children.length === 0 && (n.textContent || '').trim().startsWith('AI 解释'))
    if (!item) return false
    item.click()
    return true
  })
  check('explain entry opens the unified panel', clicked)

  // 刚发出就离开界面（模拟用户切走）
  await sleep(300)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('导图库'))
    btn && btn.click()
  })
  await sleep(1500)
  check('left the editor while explaining', await page.evaluate(() => document.body.innerText.includes('新建导图')))

  // 等解释在后台完成（host 落盘），再回到图里
  await sleep(9000)
  const history = await call('/agent/history?id=' + encodeURIComponent(id))
  const explainMsgs = (history.messages || []).filter((m) => m.kind === 'explain')
  check('explanation persisted while away', explainMsgs.length === 2, 'messages=' + explainMsgs.length)

  await page.evaluate((mid) => {
    const card = document.querySelector('[data-map-id="' + mid + '"]')
    card && card.click()
  }, id)
  await sleep(2200)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('AI 对话'))
    btn && btn.click()
  })
  await sleep(1400)
  const panelText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  check('history shows the explanation after coming back', panelText.includes('AI 解释') && panelText.includes('光合作用'))
  check('long explanation is collapsed with expand link', panelText.includes('展开全文'), panelText.slice(0, 60))
  check('no menu hint noise in panel', !panelText.includes('（进右侧会话）') && !panelText.includes('会写进历史'))

  const kept = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '保留到导图')
    if (!btn) return false
    btn.click()
    return true
  })
  await sleep(2500)
  const doc = (await call('/map/read?id=' + encodeURIComponent(id))).doc
  check('keep adds the explanation card', kept && doc.cards.length === 3, 'cards=' + doc.cards.length)
  const marked = (await call('/agent/history?id=' + encodeURIComponent(id))).messages.find((m) => m.kind === 'explain' && m.role === 'assistant')
  check('kept flag written to history', Boolean(marked && marked.kept && marked.createdCardId), JSON.stringify({ kept: marked && marked.kept }))
  await page.screenshot({ path: join(SHOTS, '97-unified.png') })

  // 刷新页面，历史还在
  await page.reload({ waitUntil: 'load' })
  await sleep(2400)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('AI 对话'))
    btn && btn.click()
  })
  await sleep(1400)
  const afterReload = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  check('history survives a page reload', afterReload.includes('AI 解释') && afterReload.includes('已收进导图'))

  // 再解释一次，然后「删掉这条」
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('光合作用'))
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 20, clientY: r.y + 12 }))
  })
  await sleep(400)
  await page.evaluate(() => {
    const item = [...document.querySelectorAll('div')].find((n) => n.children.length === 0 && (n.textContent || '').trim().startsWith('AI 解释'))
    item && item.click()
  })
  let dropped = false
  for (let i = 0; i < 60; i += 1) {
    await sleep(1000)
    const has = await page.evaluate(() => [...document.querySelectorAll('button')].some((n) => (n.textContent || '').trim() === '删掉这条'))
    if (has) {
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '删掉这条')
        btn && btn.click()
      })
      dropped = true
      break
    }
  }
  await sleep(1200)
  const afterDrop = (await call('/agent/history?id=' + encodeURIComponent(id))).messages.filter((m) => m.kind === 'explain')
  check('forget removes the pair from history', dropped && afterDrop.length === 2, 'left=' + afterDrop.length)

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


