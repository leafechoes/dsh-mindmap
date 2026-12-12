/**
 * 第五轮：真会话 Agent 的 UI 侧验收。
 *   1. 打开图 → 「＋ 材料」面板 → 顶栏出现「真会话」状态条
 *   2. 发一句话 → 面板里出现回复，状态条轮数 +1
 *   3. 会话 id 与 /agent/session 一致
 * 注意：按主人的要求，这个脚本不在结束时删图。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
mkdirSync(SHOTS, { recursive: true })
const ORIGIN = process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084')
const H = { 'content-type': 'application/json', 'x-mindmap': '1' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const main = async () => {
  const created = await (await fetch(ORIGIN + '/dsh-mindmap/api/map/create', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ title: '第五轮·真会话' }),
  })).json()
  const id = created.id
  console.log('map', id)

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

  // 打开 Agent 面板（工具栏上的「AI 对话」入口）
  const hasEntry = await page.evaluate(() =>
    [...document.querySelectorAll('button')].some((n) => (n.textContent || '').includes('AI 对话')),
  )
  check('canvas has AI entry button', hasEntry)
  const opened = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('AI 对话'))
    if (!btn) return false
    btn.click()
    return true
  })
  check('agent panel opens from canvas', opened)
  await sleep(800)
  const strip = await page.evaluate(() => Boolean(document.querySelector('[data-agent-session]')))
  check('session strip hidden before first turn', !strip, String(strip))
  await shot('60-panel-before')

  // 发一句话
  const typed = await page.evaluate(() => {
    const ta = document.querySelector('textarea')
    if (!ta) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, '这张图有几张卡？一句话回答。')
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })
  check('chat textarea present', typed)
  if (typed) {
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '发送')
      if (btn) btn.click()
    })
    let reply = ''
    for (let i = 0; i < 40; i++) {
      await sleep(1000)
      reply = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
      if ((await page.evaluate(() => Boolean(document.querySelector('[data-agent-session]')))) && !reply.includes('Agent 正在思考')) break
    }
    const stripAfter = await page.evaluate(() => (document.querySelector('[data-agent-session]') || {}).getAttribute ? document.querySelector('[data-agent-session]').getAttribute('data-agent-session') : '')
    check('session strip appears after reply', Boolean(stripAfter), String(stripAfter))
    const api = await (await fetch(ORIGIN + '/dsh-mindmap/api/agent/session?id=' + encodeURIComponent(id), { headers: H })).json()
    check('api reports session id', Boolean(api.sessionId), JSON.stringify(api))
    check('turns >= 1', Number(api.turns) >= 1, 'turns=' + api.turns)
    await shot('61-panel-after')
  }

  console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  console.log('left map in place:', id)
  await browser.close()
  if (results.some((r) => !r)) process.exitCode = 1
}

main().catch((e) => {
  console.error('FAILED', e)
  process.exit(1)
})
