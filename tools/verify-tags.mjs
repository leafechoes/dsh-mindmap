/**
 * 标签的验收：
 *  1) 展示态：标签是卡片左缘一条**长色条**（`data-mm-tagstripe`），不再是那列小圆点（`data-mm-tagdots` 已下架）
 *  2) 单标签 = 一整条纯色；多标签 = 这条按顺序分成几段
 *  3) 没有标签的卡没有色条
 *  4) 编辑态：卡片左侧出现 6 个标签小按钮（`data-mm-tagpicker` / `data-mm-tagpick`），展示态没有
 *  5) 点未选中的 = 加上；再点一次 = 取消；点已选中的 = 取消；点按钮不退出编辑、焦点还在编辑面
 *  6) 加完标签色条立刻更新（不用刷新）
 *  7) 存盘、刷新后还在；Ctrl+Z 能撤销一次点击
 *  8) 卡片贴着画布左边缘时，按钮翻到卡片右侧（`data-flip="1"`），不会跑到屏幕外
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

const TITLE = '标签自检'
const base = { level: 0, type: 'card', x: 0, y: 0, w: 260, h: 60, autoSize: true, tags: [], depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user' }
const existing = await call('/maps')
for (const m of existing.maps || []) {
  if (m.title !== TITLE) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}
const created = await call('/map/create', { title: TITLE })
const id = created.id
const cards = [
  { ...base, id: 'one', level: 2, text: '## 一个标签', tags: ['概念'], x: 640, y: 0 },
  { ...base, id: 'two', text: '两个标签的正文卡', tags: ['概念', '公式'], x: 640, y: 220 },
  { ...base, id: 'none', level: 2, text: '## 没有标签', tags: [], x: 640, y: 440 },
  { ...base, id: 'left', text: '贴左边缘的卡', tags: ['易错'], x: 0, y: 0 },
]
await call('/map/save', {
  id,
  doc: { version: 1, id, title: TITLE, settings: {}, cards, edges: [], paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
})

const browser = await puppeteer.launch({ executablePath: browserPath(), headless: 'new', defaultViewport: { width: 1440, height: 900 }, args: ['--no-sandbox'] })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
// 视角固定：卡片在屏幕左上，`left` 那张卡的左边缘落在 x=52 → 触发「贴边翻到右侧」
await page.evaluateOnNewDocument((key, value) => window.localStorage.setItem(key, value), 'dsh-mindmap:view:' + id, JSON.stringify({ x: 52, y: 70, zoom: 1 }))
const open = async () => {
  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2400)
}
await open()
const settle = () => sleep(1100)
const stored = async (cid) => {
  const doc = (await call('/map/read?id=' + encodeURIComponent(id))).doc
  const c = (doc.cards || []).find((x) => x.id === cid) || {}
  return Array.isArray(c.tags) ? c.tags : []
}

const stripe = (cid) =>
  page.evaluate((c) => {
    const card = document.querySelector('[data-card-id="' + c + '"]')
    if (!card) return { missing: true }
    const el = card.querySelector('[data-mm-tagstripe]')
    const dots = card.querySelector('[data-mm-tagdots]')
    if (!el) return { has: false, dots: Boolean(dots) }
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const cardRect = card.getBoundingClientRect()
    return {
      has: true,
      dots: Boolean(dots),
      tags: el.getAttribute('data-tags'),
      count: el.getAttribute('data-mm-tagstripe'),
      bg: cs.backgroundImage,
      colors: [...new Set((cs.backgroundImage.match(/rgb\([^)]+\)/g) || []))],
      w: Math.round(r.width),
      h: Math.round(r.height),
      cardH: Math.round(cardRect.height),
      leftGap: Math.round(cardRect.left - r.right),
    }
  }, cid)

const picker = (cid) =>
  page.evaluate((c) => {
    const card = document.querySelector('[data-card-id="' + c + '"]')
    const box = card && card.querySelector('[data-mm-tagpicker]')
    if (!box) return { has: false }
    const r = box.getBoundingClientRect()
    const cr = card.getBoundingClientRect()
    return {
      has: true,
      flip: box.getAttribute('data-flip'),
      buttons: [...box.children].map((b) => ({
        name: b.getAttribute('data-mm-tagpick'),
        active: b.getAttribute('data-active'),
        h: Math.round(b.getBoundingClientRect().height),
      })),
      onLeft: r.right <= cr.left + 1,
      onRight: r.left >= cr.right - 1,
    }
  }, cid)

const centerOf = async (cid, sel) => {
  const p = await page.evaluate(({ c, s }) => {
    const el = document.querySelector('[data-card-id="' + c + '"] ' + s)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, { c: cid, s: sel })
  if (!p) throw new Error('找不到 ' + cid + ' ' + sel)
  return p
}

const enterEdit = async (cid) => {
  // 正文卡按正文双击、标题卡按标题双击都一样，直接点卡片中心偏下
  const p = await page.evaluate((c) => {
    const el = document.querySelector('[data-card-id="' + c + '"]')
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + Math.min(r.height - 8, r.height * 0.7) }
  }, cid)
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(70)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await sleep(700)
}
const leaveEdit = async () => {
  await page.keyboard.press('Escape')
  await sleep(600)
}
const clickTag = async (cid, name) => {
  const p = await centerOf(cid, '[data-mm-tagpick="' + name + '"]')
  await page.mouse.click(p.x, p.y)
  await sleep(350)
}

/* 1) 展示态：长色条，没有圆点 */
const s1 = await stripe('one')
check('有标签的卡显示左缘色条', s1.has === true, JSON.stringify({ has: s1.has }))
check('老的 tagdots 已经不再渲染', s1.dots === false, JSON.stringify({ dots: s1.dots }))
check('单标签 = 一条（data-mm-tagstripe=1）', s1.count === '1' && s1.tags === '概念', JSON.stringify({ count: s1.count, tags: s1.tags }))
check('色条是一条长条：宽度 ~5px、高度接近卡片', s1.w >= 4 && s1.w <= 8 && s1.h > s1.cardH * 0.7, JSON.stringify({ w: s1.w, h: s1.h, cardH: s1.cardH }))
check('色条贴在卡片左缘外侧', s1.leftGap >= 0 && s1.leftGap <= 12, JSON.stringify({ leftGap: s1.leftGap }))

const s2 = await stripe('two')
check('两个标签 → 色条分成两段两种颜色', s2.count === '2' && s2.colors.length === 2, JSON.stringify({ count: s2.count, colors: s2.colors }))
const s3 = await stripe('none')
check('没有标签就没有色条', s3.has === false, JSON.stringify(s3))
check('展示态没有标签按钮', (await picker('one')).has === false)
await page.screenshot({ path: join(SHOTS, 'tg1-stripes.png') })

/* 2) 编辑态：左侧 5 个按钮 */
await enterEdit('one')
const p0 = await picker('one')
check('编辑态出现标签按钮列', p0.has === true, JSON.stringify({ has: p0.has }))
check(
  '六个标签各一个按钮（第 5 个是 2026-12-13 改名来的「题解」）',
  p0.buttons.length === 6 && p0.buttons.map((b) => b.name).join(',') === '概念,公式,推导,例子,题解,易错',
  JSON.stringify(p0.buttons.map((b) => b.name)),
)
check('已选的标签按钮是选中态', p0.buttons[0].active === '1' && p0.buttons[2].active === '0', JSON.stringify(p0.buttons.map((b) => b.active)))
check('按钮在卡片左侧', p0.onLeft === true, JSON.stringify({ onLeft: p0.onLeft, flip: p0.flip }))
check('按钮是「小」按钮（21px 上下）', p0.buttons[0].h <= 26, JSON.stringify({ h: p0.buttons[0].h }))
await page.screenshot({ path: join(SHOTS, 'tg2-picker.png') })

/* 3) 点一下加、再点取消
 * ⚠ 这一节还是「多标签可以叠加」时代的断言（12-11 之前）：2026-12-12 起标签改成「类型单选」，
 *   点另一个类型会顶掉旧的，所以下面「概念 + 推导 两个并存」那几句跑起来会失败。
 *   下次要跑这个脚本，先把这一节按单选重写（点第二个类型 = 换，不是加）。 */
await clickTag('one', '推导')
let now = await page.evaluate(() => {
  const b = document.querySelector('[data-card-id="one"] [data-mm-tagpick="推导"]')
  return b && b.getAttribute('data-active')
})
check('点未选中的标签 → 按钮变选中', now === '1', JSON.stringify({ active: now }))
check('点标签不会退出编辑', await page.evaluate(() => Boolean(document.querySelector('[data-card-id="one"] [data-mm-editor]'))))
check('点标签后焦点还在编辑面', await page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-mm-editor]'))))
await settle()
check('存盘：标签写进 card.tags', JSON.stringify(await stored('one')) === JSON.stringify(['概念', '推导']), JSON.stringify(await stored('one')))
const s4 = await stripe('one')
check('色条立刻变成两段（不用刷新）', s4.count === '2' && s4.colors.length === 2, JSON.stringify({ count: s4.count, colors: s4.colors }))

await clickTag('one', '概念')
await settle()
check('点已选中的标签 → 取消', JSON.stringify(await stored('one')) === JSON.stringify(['推导']), JSON.stringify(await stored('one')))
await clickTag('one', '概念')
await settle()
check('再点一次 → 又加回来', JSON.stringify(await stored('one')) === JSON.stringify(['推导', '概念']), JSON.stringify(await stored('one')))
await page.screenshot({ path: join(SHOTS, 'tg3-after-click.png') })
await leaveEdit()

/* 4) 撤销 / 重做（刷新会把历史清掉，所以要在同一个页面里测） */
await page.keyboard.down('Control')
await page.keyboard.press('z')
await page.keyboard.up('Control')
await sleep(1200)
check('Ctrl+Z 撤销最近一次加标签（并且能存盘，不是"冲突"）', JSON.stringify(await stored('one')) === JSON.stringify(['推导']), JSON.stringify(await stored('one')))
await page.keyboard.down('Control')
await page.keyboard.down('Shift')
await page.keyboard.press('z')
await page.keyboard.up('Shift')
await page.keyboard.up('Control')
await sleep(900)
check('Ctrl+Shift+Z 重做', JSON.stringify(await stored('one')) === JSON.stringify(['推导', '概念']), JSON.stringify(await stored('one')))

/* 5) 刷新后还在 */
await open()
const s5 = await stripe('one')
check('刷新后色条还在（两段）', s5.count === '2' && s5.tags === '推导,概念', JSON.stringify({ count: s5.count, tags: s5.tags }))

/* 5) 贴左边缘的卡：按钮翻到右侧 */
await enterEdit('left')
const pl = await picker('left')
check('贴左边缘时按钮翻到卡片右侧', pl.has === true && pl.flip === '1' && pl.onRight === true, JSON.stringify({ flip: pl.flip, onRight: pl.onRight }))
await page.screenshot({ path: join(SHOTS, 'tg4-flip.png') })
await leaveEdit()

/* 6) 空标签的卡：加一个标签后立刻长出色条 */
await enterEdit('none')
check('没有标签的卡编辑态没有色条', (await stripe('none')).has === false)
await clickTag('none', '例子')
const s6 = await stripe('none')
check('加一个标签 → 立刻长出色条', s6.has === true && s6.count === '1' && s6.tags === '例子', JSON.stringify({ has: s6.has, tags: s6.tags }))
await settle()
check('存盘：新标签写进文件', JSON.stringify(await stored('none')) === JSON.stringify(['例子']), JSON.stringify(await stored('none')))
await leaveEdit()

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
check('页面没有 JS 报错', errors.length === 0)
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
await call('/map/delete', { id })
await call('/map/purge', { id })
console.log('test map removed:', id)
if (results.some((r) => !r)) process.exitCode = 1


