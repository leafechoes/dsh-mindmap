/**
 * 第六轮：上次打开的图被删掉时界面要退回图库，而不是卡在 ENOENT。
 * 用 /dsh-mindmap/preview 真导航（同一个 App），只临时建一张占位图，跑完立刻删。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
mkdirSync(SHOTS, { recursive: true })
const ORIGIN = process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const main = async () => {
  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    defaultViewport: { width: 1360, height: 880 },
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  const api = (path, body) =>
    page.evaluate(
      async (p, b) => {
        const res = await fetch('/dsh-mindmap/api' + p, {
          method: b ? 'POST' : 'GET',
          headers: { 'x-mindmap': '1', ...(b ? { 'content-type': 'application/json' } : {}) },
          body: b ? JSON.stringify(b) : undefined,
        })
        return { status: res.status, data: await res.json().catch(() => null) }
      },
      path,
      body || null,
    )

  await page.goto(ORIGIN + '/dsh-mindmap/preview', { waitUntil: 'load' })
  await sleep(1200)

  const missing = await api('/map/read?id=mm_deadbeef0000')
  check(
    'deleted map returns 404 + missing',
    missing.status === 404 && missing.data && missing.data.missing === true,
    JSON.stringify(missing.data),
  )

  const created = await api('/map/create', { title: '第六轮-占位' })
  const live = created.data
  check('placeholder map created', Boolean(live && live.id), live && live.id)

  // 1) 记忆里是死 id → 退回图库
  await page.evaluate(() => localStorage.setItem('dsh-mindmap:last-open', 'mm_deadbeef0000'))
  await page.goto(ORIGIN + '/dsh-mindmap/preview', { waitUntil: 'load' })
  await sleep(1800)
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  check('falls back to library, no ENOENT', !text.includes('ENOENT') && text.includes('新建导图'), text.slice(0, 60))
  await page.screenshot({ path: join(SHOTS, '70-missing-fallback.png') })

  // 2) 记忆里是活 id → 正常打开
  await page.evaluate((id) => localStorage.setItem('dsh-mindmap:last-open', id), live.id)
  await page.goto(ORIGIN + '/dsh-mindmap/preview', { waitUntil: 'load' })
  await sleep(2200)
  const cards = await page.evaluate(() => document.querySelectorAll('[data-card-id]').length)
  check('valid last-open still opens the map', cards > 0, 'cards=' + cards)

  // 3) 编辑器能退回图库
  const back = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('导图库'))
    if (!btn) return false
    btn.click()
    return true
  })
  await sleep(800)
  const inLibrary = await page.evaluate(() => document.body.innerText.includes('新建导图'))
  check('back returns to library', back && inLibrary)

  // 收尾：删占位图（只删这一张），清掉记忆
  await api('/map/delete', { id: live.id })
  await api('/map/purge', { id: live.id })
  await page.evaluate(() => localStorage.removeItem('dsh-mindmap:last-open'))

  console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  await browser.close()
  if (results.some((r) => !r)) process.exitCode = 1
}

main().catch((e) => {
  console.error('FAILED', e)
  process.exit(1)
})
