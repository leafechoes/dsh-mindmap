/**
 * 卡片缩放的验收：
 *  1) 上下（s/n）手柄真的改变卡片可见高度
 *  2) 左右（e/w）手柄改变宽度
 *  3) 角点 + Shift 等比（宽高比不变）
 *  4) 固定尺寸下内容自动缩到卡片里（不溢出）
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

const TITLE = '缩放自检'
const card = (id, text, x, y) => ({ id, level: 0, type: 'card', x, y, w: 260, h: 60, autoSize: true, text, tags: [], depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user' })

const existing = await call('/maps')
for (const m of existing.maps || []) {
  if (m.title !== TITLE) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}
const created = await call('/map/create', { title: TITLE })
const id = created.id
await call('/map/save', {
  id,
  doc: {
    version: 1, id, title: TITLE, settings: {},
    cards: [
      card('a', '短卡片', 0, 0),
      card('b', '长内容卡片：这句话比较长，用来测试固定尺寸时内容能不能缩进卡片里。再补一句，让它在小盒子里必然放不下。', 0, 200),
    ],
    edges: [], paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
})

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { width: 1440, height: 900 },
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
await sleep(2600)

const rectOf = (cid) => page.evaluate((c) => {
  const el = document.querySelector('[data-card-id="' + c + '"] > div')
  const r = el.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}, cid)

const enterEdit = async (cid) => {
  const r = await page.evaluate((c) => {
    const el = document.querySelector('[data-card-id="' + c + '"]')
    const b = el.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }, cid)
  await page.mouse.move(r.x, r.y)
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(60)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await sleep(600)
}

const dragHandle = async (cid, dir, dx, dy, opts = {}) => {
  const p = await page.evaluate(({ c, d }) => {
    const h = document.querySelector('[data-card-id="' + c + '"] [data-handle="' + d + '"]')
    const r = h.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, { c: cid, d: dir })
  await page.mouse.move(p.x, p.y)
  if (opts.shift) await page.keyboard.down('Shift')
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.move(p.x + dx / 2, p.y + dy / 2, { steps: 4 })
  await page.mouse.move(p.x + dx, p.y + dy, { steps: 4 })
  await page.mouse.up({ clickCount: 1 })
  if (opts.shift) await page.keyboard.up('Shift')
  await sleep(500)
}

/* 1) 上下缩放 */
await enterEdit('a')
const before = await rectOf('a')
await dragHandle('a', 's', 0, 70)
const afterS = await rectOf('a')
check('拖下边手柄 → 卡片变高', afterS.h > before.h + 40, JSON.stringify({ before: Math.round(before.h), after: Math.round(afterS.h) }))
check('拖下边手柄不影响宽度', Math.abs(afterS.w - before.w) < 2, JSON.stringify({ w0: Math.round(before.w), w1: Math.round(afterS.w) }))

await dragHandle('a', 'n', 0, -40)
const afterN = await rectOf('a')
check('拖上边手柄 → 高度继续变', Math.abs(afterN.h - afterS.h) > 20, JSON.stringify({ s: Math.round(afterS.h), n: Math.round(afterN.h) }))

/* 2) 左右缩放 */
const beforeE = await rectOf('a')
await dragHandle('a', 'e', 90, 0)
const afterE = await rectOf('a')
check('拖右边手柄 → 卡片变宽', afterE.w > beforeE.w + 60, JSON.stringify({ w0: Math.round(beforeE.w), w1: Math.round(afterE.w) }))

/* 3) 角点 + Shift 等比 */
const beforeR = await rectOf('a')
await dragHandle('a', 'se', 120, 30, { shift: true })
const afterR = await rectOf('a')
const ratio0 = beforeR.w / beforeR.h
const ratio1 = afterR.w / afterR.h
check('Shift + 拖角 → 宽高比不变', Math.abs(ratio1 - ratio0) < 0.05, JSON.stringify({ ratio0: ratio0.toFixed(3), ratio1: ratio1.toFixed(3) }))
check('Shift + 拖角 → 尺寸确实变大', afterR.w > beforeR.w + 20, JSON.stringify({ w0: Math.round(beforeR.w), w1: Math.round(afterR.w) }))

/* 4) 固定尺寸时内容自适应 */
// 先把「长内容卡」设成固定的小盒子：拖右下角往左上缩
await page.keyboard.press('Escape')
await sleep(300)
await enterEdit('b')
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '自适应' || (n.textContent || '').trim() === '固定')
  btn && btn.click()
})
await sleep(600)
// 手动缩到很短
const boxB = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="b"]')
  const r = el.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
})
await page.evaluate(() => {
  // 直接用 API 改小：固定尺寸 + 很小的盒子，模拟用户拖到最小
  const card = null
  void card
})
await dragHandle('b', 'se', -60, -70)
await sleep(400)
// 退出编辑后内容才缩放进固定盒子（编辑时保留滚动，方便继续输入）
await page.keyboard.press('Escape')
await sleep(700)
console.log('DEBUG dom:', JSON.stringify(await page.evaluate(() => {
  const box = document.querySelector('[data-card-id="b"] [data-mm-fit]')
  const outer = document.querySelector('[data-card-id="b"] > div')
  return { hasBox: Boolean(box), boxH: box && box.clientHeight, boxW: box && box.clientWidth, children: box ? box.children.length : 0, inner: box && box.firstElementChild ? { h: box.firstElementChild.offsetHeight, w: box.firstElementChild.scrollWidth, kids: box.firstElementChild.children.length, firstH: box.firstElementChild.firstElementChild ? box.firstElementChild.firstElementChild.offsetHeight : null } : null, outerH: outer && outer.getBoundingClientRect().height, wrapH: outer && getComputedStyle(outer).height }
})))
const fitInfo = await page.evaluate(() => {
  const box = document.querySelector('[data-card-id="b"] [data-mm-fit]')
  const content = box && box.firstElementChild
  const outer = document.querySelector('[data-card-id="b"] > div')
  if (!box || !content || !outer) return null
  const tr = getComputedStyle(box.firstElementChild).transform
  const m = /matrix\(([\d.]+)/.exec(tr) || /scale\(([\d.]+)/.exec(tr)
  const r = outer.getBoundingClientRect()
  const cr = content.getBoundingClientRect()
  return {
    scale: m ? Number(m[1]) : 1,
    overflowY: Math.round(cr.bottom - (r.bottom - 6)),
    boxH: Math.round(r.height),
  }
})
check('固定尺寸后内容缩放进卡片', Boolean(fitInfo) && fitInfo.scale < 0.98, JSON.stringify(fitInfo))
check('内容没有溢出卡片底部', Boolean(fitInfo) && fitInfo.overflowY <= 2, JSON.stringify(fitInfo))
await page.screenshot({ path: join(SHOTS, 'i1-resize.png') })

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
await call('/map/delete', { id })
await call('/map/purge', { id })
console.log('test map removed:', id)
if (results.some((r) => !r)) process.exitCode = 1
