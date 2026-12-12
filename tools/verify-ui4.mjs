/** 第四轮：符号面板 / 缩放手柄 / 改名 / 删除-恢复。 */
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
  const created = await (await fetch(ORIGIN + '/dsh-mindmap/api/map/create', { method: 'POST', headers: H, body: JSON.stringify({ title: '第四轮验收' }) })).json()
  const id = created.id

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
  const shot = (n) => page.screenshot({ path: join(SHOTS, n + '.png') })

  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' })
  await page.setContent(
    '<!doctype html><html><head><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0;background:#0d0d0f}*{box-sizing:border-box}</style></head><body><div id="root"></div><script src="/dsh-mindmap/static/preview.js"></script></body></html>',
    { waitUntil: 'networkidle0' },
  )
  await sleep(1500)
  await page.evaluate((mid) => document.querySelector('[data-map-id="' + mid + '"]').click(), id)
  await sleep(1500)

  // 双击进编辑
  const box = await page.evaluate(() => {
    const r = document.querySelector('[data-card-id]').getBoundingClientRect()
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 }
  })
  await page.mouse.move(box.cx, box.cy)
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(70)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await sleep(600)
  const editing = await page.evaluate(() => Boolean(document.querySelector('[data-card-id] [data-mm-editor]')))
  check('double click enters edit', editing)

  // 符号面板插入
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('符号'))
    if (btn) btn.click()
  })
  await sleep(400)
  const tabbed = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '化学')
    if (!btn) return false
    btn.click()
    return true
  })
  check('symbol palette opens with tabs', tabbed)
  await sleep(300)
  await shot('50-symbols')
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('[data-symbol]')].find((n) => n.dataset.symbol.includes('ce{A <=> B}'))
    if (btn) btn.click()
  })
  await sleep(500)
  const value = await page.evaluate(() => document.querySelector('[data-card-id] [data-mm-editor]').getAttribute('data-source'))
  check('snippet inserted at caret', value.includes('ce{A <=> B}'), JSON.stringify(value).slice(0, 80))
  await page.keyboard.press('Escape')
  await sleep(400)

  // 缩放手柄
  await page.evaluate(() => {
    const el = document.querySelector('[data-card-id]')
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: r.x + 10, clientY: r.y + 10 }))
  })
  await sleep(500)
  const hasHandle = await page.evaluate(() => Boolean(document.querySelector('[data-handle="se"]')))
  check('resize handle present in edit mode', hasHandle)
  if (hasHandle) {
    const hb = await page.evaluate(() => {
      const r = document.querySelector('[data-handle="se"]').getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    const before = await page.evaluate(() => document.querySelector('[data-card-id]').getBoundingClientRect().width)
    await page.mouse.move(hb.x, hb.y)
    await page.mouse.down()
    await page.mouse.move(hb.x + 90, hb.y + 40, { steps: 8 })
    await page.mouse.up()
    await sleep(500)
    const after = await page.evaluate(() => document.querySelector('[data-card-id]').getBoundingClientRect().width)
    check('drag handle resizes card', after > before + 30, Math.round(before) + ' → ' + Math.round(after))
    await shot('51-resized')
  }
  await page.keyboard.press('Escape')
  await sleep(400)

  // 回库改名
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('导图库'))
    if (btn) btn.click()
  })
  await sleep(900)
  await page.evaluate(() => {
    const btn = document.querySelector('[data-map-id] button[title="重命名"]')
    if (btn) btn.click()
  })
  await sleep(400)
  await page.evaluate(() => {
    const input = document.querySelector('[data-field="title"]')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '第四轮验收·改名')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await sleep(200)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '保存')
    if (btn) btn.click()
  })
  await sleep(1000)
  const renamed = await page.evaluate(() => document.body.innerText.includes('第四轮验收·改名'))
  check('rename via dialog', renamed)

  // 删除 → 回收站 → 恢复
  await page.evaluate(() => {
    const btn = document.querySelector('[data-map-id] button[title*="删除"]')
    if (btn) btn.click()
  })
  await sleep(400)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('放进回收站'))
    if (btn) btn.click()
  })
  await sleep(900)
  const gone = await page.evaluate(() => !document.body.innerText.includes('第四轮验收·改名'))
  check('delete removes from list', gone)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('回收站'))
    if (btn) btn.click()
  })
  await sleep(500)
  const inTrash = await page.evaluate(() => document.body.innerText.includes('第四轮验收·改名'))
  check('map appears in trash', inTrash)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '恢复')
    if (btn) btn.click()
  })
  await sleep(900)
  const restored = await page.evaluate(() => Boolean(document.querySelector('[data-map-id]')))
  check('restore brings it back', restored)
  await shot('52-library-restored')

  // 清理：只删自己这张（禁止整表清理）
  await fetch(ORIGIN + '/dsh-mindmap/api/map/delete', { method: 'POST', headers: H, body: JSON.stringify({ id }) })
  await fetch(ORIGIN + '/dsh-mindmap/api/map/purge', { method: 'POST', headers: H, body: JSON.stringify({ id }) })

  console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  await browser.close()
  if (results.some((r) => !r)) process.exitCode = 1
}

main().catch((e) => {
  console.error('FAILED', e)
  process.exit(1)
})
