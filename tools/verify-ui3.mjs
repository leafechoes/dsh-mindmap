/**
 * 第三轮验收：缩放 / 平移 / 删除 / 撤销 / 持久化。带断言，失败会打印。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'


const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
mkdirSync(SHOTS, { recursive: true })
const ORIGIN = (process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084'))
const H = { 'content-type': 'application/json', 'x-mindmap': '1' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const main = async () => {
  const created = await (await fetch(ORIGIN + '/dsh-mindmap/api/map/create', { method: 'POST', headers: H, body: JSON.stringify({ title: '第三轮验收' }) })).json()
  const id = created.id
  const doc = created.doc || (await (await fetch(ORIGIN + '/dsh-mindmap/api/map/read?id=' + id)).json()).doc
  doc.cards.push({ id: 'cX', level: 0, type: 'card', x: 320, y: 160, w: 220, h: 40, autoSize: true, text: '甲的卡片', tags: [], depth: 1, state: 'none' })
  doc.cards.push({ id: 'cY', level: 0, type: 'card', x: 320, y: 280, w: 220, h: 40, autoSize: true, text: '乙的卡片', tags: [], depth: 1, state: 'none' })
  doc.edges.push({ id: 'eX', from: doc.cards[0].id, to: 'cX', kind: 'tree', label: null })
  await fetch(ORIGIN + '/dsh-mindmap/api/map/save', { method: 'POST', headers: H, body: JSON.stringify({ id, doc }) })

  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    defaultViewport: { width: 1360, height: 880 },
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('401') && !m.text().includes('404')) errors.push(m.text())
  })
  const shot = async (n) => {
    await page.screenshot({ path: join(SHOTS, n + '.png') })
  }

  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' })
  await page.setContent(
    '<!doctype html><html><head><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0;background:#0d0d0f}*{box-sizing:border-box}</style></head><body><div id="root"></div><script src="/dsh-mindmap/static/preview.js"></script></body></html>',
    { waitUntil: 'networkidle0' },
  )
  await sleep(1500)
  await page.evaluate((mid) => document.querySelector('[data-map-id="' + mid + '"]').click(), id)
  await sleep(1500)

  const count = () => page.evaluate(() => document.querySelectorAll('[data-card-id]').length)
  const zoomLabel = () => page.evaluate(() => {
    const el = [...document.querySelectorAll('div,button')].find((n) => /^\d+%$/.test((n.textContent || '').trim()) && n.children.length === 0)
    return el ? el.textContent.trim() : ''
  })
  const cardPos = () => page.evaluate(() => {
    const el = document.querySelector('[data-card-id="cX"]')
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y) }
  })

  check('opened with 3 cards', (await count()) === 3, 'n=' + (await count()))
  const z0 = await zoomLabel()
  const p0 = await cardPos()

  // 滚轮缩放（以鼠标为锚）
  await page.mouse.move(700, 500)
  await page.mouse.wheel({ deltaY: -400 })
  await sleep(400)
  const z1 = await zoomLabel()
  check('wheel zoom changes scale', z0 !== z1, z0 + ' → ' + z1)
  await shot('40-zoomed')

  // 中键拖动平移
  const pBefore = await cardPos()
  await page.mouse.move(760, 520)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(860, 600, { steps: 8 })
  await page.mouse.up({ button: 'middle' })
  await sleep(400)
  const pAfter = await cardPos()
  check('middle-drag pans canvas', Math.abs(pAfter.x - pBefore.x) > 40 || Math.abs(pAfter.y - pBefore.y) > 40, JSON.stringify(pBefore) + ' → ' + JSON.stringify(pAfter))
  await shot('41-panned')

  // 点选卡片 + Delete
  const target = await page.evaluate(() => {
    const r = document.querySelector('[data-card-id="cY"]').getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })
  await page.mouse.click(target.x, target.y)
  await sleep(300)
  await page.keyboard.press('Delete')
  await sleep(500)
  check('Delete removes card', (await count()) === 2, 'n=' + (await count()))

  // 撤销
  await page.keyboard.down('Control')
  await page.keyboard.press('z')
  await page.keyboard.up('Control')
  await sleep(600)
  check('Ctrl+Z restores card', (await count()) === 3, 'n=' + (await count()))
  await shot('42-undo')

  // 持久化：等自动保存，再读接口
  await sleep(1200)
  const status = await page.evaluate(() => {
    const el = [...document.querySelectorAll('span')].find((n) => /已保存|保存中|冲突|失败/.test(n.textContent || ''))
    return el ? el.textContent.trim() : ''
  })
  check('save status visible', status.includes('已保存'), 'status=' + status)
  const reread = await (await fetch(ORIGIN + '/dsh-mindmap/api/map/read?id=' + id)).json()
  check('persisted to file', reread.doc.cards.length === 3, 'cards=' + reread.doc.cards.length)
  const hasView = Boolean(reread.doc.view && typeof reread.doc.view.zoom === 'number')
  check('view persisted', hasView, JSON.stringify(reread.doc.view))

  // 回到库
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('导图库'))
    if (btn) btn.click()
  })
  await sleep(800)
  const inLibrary = await page.evaluate(() => Boolean(document.querySelector('[data-map-id="' + window.__x + '"]')) || document.body.innerText.includes('第三轮验收'))
  check('back to library', inLibrary)

  // 清理
  await fetch(ORIGIN + '/dsh-mindmap/api/map/delete', { method: 'POST', headers: H, body: JSON.stringify({ id }) })
  await fetch(ORIGIN + '/dsh-mindmap/api/map/purge', { method: 'POST', headers: H, body: JSON.stringify({ id }) })

  console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
  console.log((results.filter(Boolean).length + '/' + results.length) + ' passed')
  await browser.close()
  if (results.some((r) => !r)) process.exitCode = 1
}

main().catch((e) => {
  console.error('FAILED', e)
  process.exit(1)
})
