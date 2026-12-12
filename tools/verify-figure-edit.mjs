/**
 * 图解卡（纯图片卡）的编辑验收：
 *  1) 悬停卡片就能看到图片小把手（不用精确悬停到图上）
 *  2) 拖小点 → 图变大，尺寸进 imgSizes
 *  3) 双击图解卡 → 进编辑框，图还在，图注也在，没有被「看大图」浮层抢走
 *  4) 编辑框里有「换图」「移除图」
 *  5) 编辑态下也能拖小点改图
 *  6) 右上角「看大图」按钮能打开大图
 *  7) 固定尺寸卡里也能缩图，卡片盒子跟着长
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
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

const TITLE = '图卡编辑自检'
const base = { level: 0, type: 'card', x: 0, y: 0, w: 260, h: 60, autoSize: true, tags: [], depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user' }

const source = join(ROOT, 'tools/welcome/welcome-anatomy.png')
if (!existsSync(source)) throw new Error('缺少测试图片 ' + source)
const b64 = readFileSync(source).toString('base64')

const existing = await call('/maps')
for (const m of existing.maps || []) {
  if (m.title !== TITLE) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}
const created = await call('/map/create', { title: TITLE })
const id = created.id
const asset = await call('/asset', { id, name: 'fig.png', data: b64 })
const rel = asset.path

await call('/map/save', {
  id,
  doc: {
    version: 1, id, title: TITLE, settings: {},
    cards: [
      { ...base, id: 'f', type: 'figure', image: rel, source: 'fig.png', text: '图注：这是一张图解卡', x: 0, y: 0 },
      { ...base, id: 'fx', type: 'figure', image: rel, text: '固定尺寸的图解卡', x: 0, y: 460, autoSize: false, w: 380, h: 300 },
      { ...base, id: 't', text: '![](' + rel + ')', x: 0, y: 820 },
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
const open = async () => {
  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2400)
}
await open()

const settle = () => sleep(1100)
const info = (cid) =>
  page.evaluate((c) => {
    const card = document.querySelector('[data-card-id="' + c + '"]')
    if (!card) return { missing: true }
    const img = card.querySelector('[data-mm-img]')
    const handle = card.querySelector('[data-mm-img-handle]')
    const box = card.querySelector('[data-mm-imgbox]')
    const wrap = card.firstElementChild
    const cr = wrap.getBoundingClientRect()
    const ir = img ? img.getBoundingClientRect() : null
    const hs = handle ? getComputedStyle(handle) : null
    return {
      sized: box && box.getAttribute('data-mm-imgsize'),
      imgW: img ? img.offsetWidth : 0,
      screenW: ir ? Math.round(ir.width) : 0,
      cardW: Math.round(cr.width),
      cardH: Math.round(cr.height),
      handle: hs ? { display: hs.display, opacity: hs.opacity, pe: hs.pointerEvents } : null,
      editing: Boolean(card.querySelector('[data-mm-editor]')),
      imgVisible: Boolean(img),
      zoomBtn: Boolean(card.querySelector('[data-mm-imgzoom]')),
      pickBtn: Boolean(card.querySelector('[data-mm-figure-pick]')),
      removeBtn: Boolean(card.querySelector('[data-mm-figure-remove]')),
      overlay: Boolean(document.querySelector('[data-mm-zoom]')),
    }
  }, cid)

const handleCenter = (cid) =>
  page.evaluate((c) => {
    const h = document.querySelector('[data-card-id="' + c + '"] [data-mm-img-handle]')
    if (!h) return null
    const r = h.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, cid)

const hoverCard = async (cid) => {
  const p = await page.evaluate((c) => {
    const el = document.querySelector('[data-card-id="' + c + '"]')
    const r = el.getBoundingClientRect()
    return { x: r.x + 20, y: r.y + 12 }
  }, cid)
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await sleep(260)
}

const enterEdit = async (cid) => {
  const p = await page.evaluate((c) => {
    const img = document.querySelector('[data-card-id="' + c + '"] [data-mm-img]')
    const r = img.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, cid)
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(70)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await sleep(700)
}
const dragImg = async (cid, dx, dy) => {
  if (!(await info(cid)).editing) await enterEdit(cid)
  await hoverCard(cid)
  const p = await handleCenter(cid)
  if (!p) throw new Error('没有图片手柄: ' + cid)
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await sleep(140)
  await page.mouse.down({ clickCount: 1 })
  await sleep(60)
  await page.mouse.move(p.x + dx / 2, p.y + dy / 2, { steps: 6 })
  await page.mouse.move(p.x + dx, p.y + dy, { steps: 6 })
  await sleep(80)
  await page.mouse.up({ clickCount: 1 })
  await sleep(500)
}

/* 1) 展示态：干干净净，没有把手也没有看大图 */
const before = await info('f')
check('展示态没有图片把手', !before.handle, JSON.stringify({ handle: before.handle }))
check('展示态没有看大图按钮', !before.zoomBtn, JSON.stringify({ zoomBtn: before.zoomBtn }))
check('展示态图还在', before.imgVisible, JSON.stringify({ img: before.imgVisible }))
await page.screenshot({ path: join(SHOTS, 'k1-figure-clean.png') })

/* 2) 双击进编辑框 → 拖小点改图 */
await enterEdit('f')
const ed = await info('f')
check('双击图解卡 → 进编辑框', ed.editing, JSON.stringify({ editing: ed.editing }))
check('编辑态出现图片把手', ed.handle, JSON.stringify({ handle: ed.handle }))
await dragImg('f', 110, 0)
const after = await info('f')
check('拖小点 → 图变大', after.imgW > before.imgW + 60, JSON.stringify({ w0: before.imgW, w1: after.imgW }))
check('图解卡宽度跟着图变宽', after.cardW > before.cardW + 40, JSON.stringify({ c0: before.cardW, c1: after.cardW }))
await settle()
const doc1 = (await call('/map/read?id=' + encodeURIComponent(id))).doc
const stored = (doc1.cards.find((c) => c.id === 'f') || {}).imgSizes || null
check('尺寸写进 imgSizes', Boolean(stored && stored[rel]), JSON.stringify(stored))

/* 3) 双击纯图片卡 → 编辑框，图还在 */
const rect = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="f"] [data-mm-img]')
  const r = el.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})
await page.mouse.move(rect.x, rect.y, { steps: 3 })
await page.mouse.down({ clickCount: 1 })
await page.mouse.up({ clickCount: 1 })
await sleep(70)
await page.mouse.down({ clickCount: 2 })
await page.mouse.up({ clickCount: 2 })
await sleep(700)
const edit = await info('f')
check('双击图解卡 → 进编辑框', edit.editing, JSON.stringify({ editing: edit.editing }))
check('编辑框里图片还在', edit.imgVisible, JSON.stringify({ imgVisible: edit.imgVisible }))
check('双击没有弹出「看大图」浮层', !edit.overlay, JSON.stringify({ overlay: edit.overlay }))
check('编辑框里有「换图」和「移除图」', edit.pickBtn && edit.removeBtn, JSON.stringify({ pick: edit.pickBtn, remove: edit.removeBtn }))
const editorText = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="f"] [data-mm-editor]')
  return el ? (el.textContent || '').trim() : null
})
check('图注文字在编辑框里可改', editorText === '图注：这是一张图解卡', JSON.stringify({ editorText }))
await page.screenshot({ path: join(SHOTS, 'k2-figure-edit.png') })

/* 5) 编辑态下也能拖小点改图 */
const editBefore = await info('f')
await dragImg('f', 80, 0)
const editAfter = await info('f')
check('编辑态下也能拖小点改图', editAfter.imgW > editBefore.imgW + 40, JSON.stringify({ w0: editBefore.imgW, w1: editAfter.imgW }))
check('拖图不会把编辑面关掉', editAfter.editing === true, JSON.stringify({ editing: editAfter.editing }))

// 退出编辑
await page.keyboard.press('Escape')
await sleep(600)

/* 6) 「看大图」按钮（编辑态才有） */
await enterEdit('f')
const zoomBtn = await page.evaluate(() => {
  const b = document.querySelector('[data-card-id="f"] [data-mm-imgzoom]')
  if (!b) return null
  const r = b.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})
if (zoomBtn) {
  await page.mouse.click(zoomBtn.x, zoomBtn.y)
  await sleep(400)
  const opened = await info('f')
  check('点「看大图」打开大图浮层', opened.overlay, JSON.stringify({ overlay: opened.overlay }))
  await page.mouse.click(700, 450)
  await sleep(400)
  const closed = await info('f')
  check('点一下关掉大图', !closed.overlay, JSON.stringify({ overlay: closed.overlay }))
} else {
  check('点「看大图」打开大图浮层', false, 'no zoom button')
  check('点一下关掉大图', false, 'no zoom button')
}
await page.keyboard.press('Escape')
await sleep(600)
/* 7) 固定尺寸卡：也能缩图，盒子跟着长 */
/* 7) 固定尺寸卡：编辑态也能拖，盒子跟着长 */
await enterEdit('fx')
const fx0 = await info('fx')
check('固定尺寸卡编辑态也有图片手柄', fx0.handle, JSON.stringify({ handle: fx0.handle }))
await dragImg('fx', 90, 0)
const fx1 = await info('fx')
check('固定卡里拖小点 → 图变大', fx1.imgW > fx0.imgW + 40, JSON.stringify({ w0: fx0.imgW, w1: fx1.imgW }))
check('固定卡盒子跟着变宽（不会被 fit 缩回去）', fx1.cardW > fx0.cardW + 30, JSON.stringify({ c0: fx0.cardW, c1: fx1.cardW }))
await page.screenshot({ path: join(SHOTS, 'k3-figure-fixed.png') })
await page.keyboard.press('Escape')
await sleep(600)
/* 8) 文字卡里只有一张图（也是「纯图片卡」）：展示态没把手，编辑态同样给「把手 + 看大图」 */
const tDisplay = await info('t')
check('文字卡的图展示态没有画布把手', !tDisplay.handle, JSON.stringify({ handle: tDisplay.handle }))
const tRect = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="t"] [data-mm-img]')
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})
if (tRect) {
  await page.mouse.move(tRect.x, tRect.y, { steps: 3 })
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(70)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await sleep(600)
  const tEdit = await page.evaluate(() => {
    const card = document.querySelector('[data-card-id="t"]')
    const ed = card && card.querySelector('[data-mm-editor]')
    return {
      editing: Boolean(ed),
      atomImg: Boolean(ed && ed.querySelector('img[data-img]')),
      handle: Boolean(card && card.querySelector('[data-mm-img-handle]')),
      zoomBtn: Boolean(card && card.querySelector('[data-mm-imgzoom]')),
      rows: card ? card.querySelectorAll('[data-mm-imgrow]').length : 0,
    }
  })
  check('纯图片的文字卡双击 → 同样进编辑框', tEdit.editing, JSON.stringify(tEdit))
  check('编辑框里还能看到这张图', tEdit.atomImg, JSON.stringify(tEdit))
  check('编辑态：图右下角有把手、右上角有看大图', tEdit.handle && tEdit.zoomBtn, JSON.stringify({ handle: tEdit.handle, zoom: tEdit.zoomBtn }))
  check('编辑框下方没有那排 + / − 控件', tEdit.rows === 0, JSON.stringify({ rows: tEdit.rows }))
  await page.screenshot({ path: join(SHOTS, 'k4-text-image-edit.png') })
  await page.keyboard.press('Escape')
  await sleep(400)
} else {
  check('纯图片的文字卡双击 → 同样进编辑框', false, 'no image')
  check('编辑框里还能看到这张图', false, 'no image')
}

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
check('页面没有 JS 报错', errors.length === 0)
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
await call('/map/delete', { id })
await call('/map/purge', { id })
console.log('test map removed:', id)
if (results.some((r) => !r)) process.exitCode = 1




