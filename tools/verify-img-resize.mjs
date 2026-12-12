/**
 * 图片单独缩放的验收（控件只在卡片编辑界面出现）：
 *  1) 展示态：没有图片把手、没有看大图按钮
 *  2) 双击图解卡 → 编辑态出现把手 + 看大图；拖小点 → 图变大（默认等比），尺寸进 imgSizes，卡片跟着放宽
 *  3) 刷新后尺寸保持
 *  4) 编辑态 Shift 拖动 → 比例可变；双击小点 → 复位；Esc 拖动中取消不写盘
 *  5) 正文卡的图（`![]()`）：编辑态同样是「右下角小点改大小 + 右上角看大图」，
 *     不再有编辑框下方那排 − / + / 复位；拖完退出编辑，展示态与缩略图都用这个尺寸
 *  6) 点「看大图」→ 出浮层；点浮层关掉后仍在编辑态（不会顺手退出）
 *  7) 固定尺寸卡（图解卡 / 文字卡）：编辑态也能拖，盒子跟着长，且不溢出
 *  8) `![](./assets/...)` 这种带 ./ 前缀的路径也能加载、也能拖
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

const TITLE = '图片缩放自检'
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
const asset = await call('/asset', { id, name: 'pic.png', data: b64 })
const rel = asset.path
// 第二份资源（同一张图，不同文件名 → 不同 key）：用来验证「一张卡里两张图互不影响」
const asset2 = await call('/asset', { id, name: 'pic2.png', data: b64 })
const rel2 = asset2.path

const cards = () => [
  { ...base, id: 'f', type: 'figure', image: rel, source: 'pic.png', text: '图解卡图注', x: 0, y: 0 },
  { ...base, id: 't', text: '图文卡里的行内图\n\n![](' + rel + ')', x: 0, y: 420 },
  // 固定尺寸的图解卡
  { ...base, id: 'fx', type: 'figure', image: rel, text: '固定尺寸的图解卡', x: 0, y: 900, autoSize: false, w: 380, h: 300 },
  // 固定尺寸的「文字卡 + 行内图」（编辑面可滚动，图不能溢出卡片）
  { ...base, id: 'ft', text: '固定尺寸的文字卡\n\n![](' + rel + ')', x: 520, y: 0, autoSize: false, w: 300, h: 340 },
  // 带 ./ 前缀的路径
  { ...base, id: 'dot', text: '点号前缀路径\n\n![](./' + rel + ')', x: 520, y: 420 },
  // 一张卡里两张图
  { ...base, id: 'two', text: '两张图\n\n![](' + rel + ')\n\n![](' + rel2 + ')', x: 520, y: 820 },
]
await call('/map/save', {
  id,
  doc: { version: 1, id, title: TITLE, settings: {}, cards: cards(), edges: [], paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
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
    const box = card.querySelector('[data-mm-imgbox]')
    const atom = card.querySelector('[data-mm-editor] img[data-img]')
    const wrap = card.querySelector('[data-mm-editor] [data-imgwrap]')
    const editor = card.querySelector('[data-mm-editor]')
    const cr = card.firstElementChild.getBoundingClientRect()
    const ir = atom ? atom.getBoundingClientRect() : null
    const er = editor ? editor.getBoundingClientRect() : null
    return {
      editing: Boolean(editor),
      imgW: img ? img.offsetWidth : 0,
      imgH: img ? img.offsetHeight : 0,
      sized: box ? box.getAttribute('data-mm-imgsize') : null,
      cardW: Math.round(cr.width),
      cardH: Math.round(cr.height),
      handle: Boolean(card.querySelector('[data-mm-img-handle]')),
      zoomBtn: Boolean(card.querySelector('[data-mm-imgzoom]')),
      rows: card.querySelectorAll('[data-mm-imgrow]').length,
      atomW: atom ? atom.offsetWidth : 0,
      atomH: atom ? atom.offsetHeight : 0,
      atomLoaded: atom ? atom.naturalWidth > 0 : null,
      wrapW: wrap ? wrap.offsetWidth : 0,
      // 图有没有跑出编辑面（固定尺寸卡里尤其要看）
      overW: ir && er ? Math.round(ir.right - er.right) : 0,
      overH: ir && er ? Math.round(ir.bottom - er.bottom) : 0,
    }
  }, cid)

const centerOf = async (cid, sel) => {
  const p = await page.evaluate(
    ({ c, s }) => {
      const el = document.querySelector('[data-card-id="' + c + '"] ' + s)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    },
    { c: cid, s: sel },
  )
  if (!p) throw new Error('找不到元素 ' + cid + ' ' + sel)
  return p
}

const enterEdit = async (cid) => {
  const p = await centerOf(cid, '[data-mm-img]')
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

const dragHandle = async (cid, dx, dy, opts = {}) => {
  const p = await centerOf(cid, '[data-mm-img-handle]')
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await sleep(120)
  if (opts.shift) await page.keyboard.down('Shift')
  await page.mouse.down({ clickCount: 1 })
  await sleep(60)
  await page.mouse.move(p.x + dx / 2, p.y + dy / 2, { steps: 6 })
  await page.mouse.move(p.x + dx, p.y + dy, { steps: 6 })
  await sleep(80)
  if (opts.escape) {
    await page.keyboard.press('Escape')
    await sleep(200)
    await page.mouse.up({ clickCount: 1 })
  } else {
    await page.mouse.up({ clickCount: 1 })
  }
  if (opts.shift) await page.keyboard.up('Shift')
  await sleep(450)
}

const stored = async (cid) => {
  const doc = (await call('/map/read?id=' + encodeURIComponent(id))).doc
  const c = (doc.cards || []).find((x) => x.id === cid) || {}
  return { sizes: c.imgSizes || null, w: c.w, h: c.h, autoSize: c.autoSize }
}

/* 1) 展示态：没有把手、没有看大图 */
const disp = await info('f')
check('展示态不显示图片把手', !disp.handle, JSON.stringify({ handle: disp.handle }))
check('展示态不显示看大图按钮', !disp.zoomBtn, JSON.stringify({ zoomBtn: disp.zoomBtn }))
await page.screenshot({ path: join(SHOTS, 'n1-no-handle.png') })

/* 2) 双击图解卡 → 把手出现 → 拖大 */
await enterEdit('f')
const ed0 = await info('f')
check('双击图解卡进入编辑框', ed0.editing, JSON.stringify({ editing: ed0.editing }))
check('编辑态出现图片把手', ed0.handle, JSON.stringify({ handle: ed0.handle }))
check('编辑态出现看大图按钮', ed0.zoomBtn, JSON.stringify({ zoomBtn: ed0.zoomBtn }))
const r0 = ed0.imgW / ed0.imgH
await dragHandle('f', 130, 0)
const ed1 = await info('f')
check('拖小点 → 图变宽', ed1.imgW > ed0.imgW + 80, JSON.stringify({ w0: ed0.imgW, w1: ed1.imgW }))
check('默认等比 → 比例不变', Math.abs(ed1.imgW / ed1.imgH - r0) < 0.03, JSON.stringify({ r0: r0.toFixed(3), r1: (ed1.imgW / ed1.imgH).toFixed(3) }))
check('拖图不会退出编辑', ed1.editing === true, JSON.stringify({ editing: ed1.editing }))
await settle()
const s1 = await stored('f')
check('尺寸写进 card.imgSizes', Boolean(s1.sizes && s1.sizes[rel]), JSON.stringify(s1.sizes))
check('存的值和渲染尺寸一致', Boolean(s1.sizes && s1.sizes[rel]) && Math.abs(s1.sizes[rel][0] - ed1.imgW) <= 1 && Math.abs(s1.sizes[rel][1] - ed1.imgH) <= 1, JSON.stringify({ stored: s1.sizes && s1.sizes[rel], dom: [ed1.imgW, ed1.imgH] }))
await page.screenshot({ path: join(SHOTS, 'n2-edit-handle.png') })

/* 3) 刷新后保持 */
await open()
const keep = await info('f')
check('刷新后图片还是这个尺寸', keep.imgW === ed1.imgW || Math.abs(keep.imgW - ed1.imgW) <= 1, JSON.stringify({ now: keep.imgW, was: ed1.imgW }))
check('刷新后展示态仍然没有把手', !keep.handle && !keep.zoomBtn)

/* 4) Shift 自由拉伸 + 双击复位 + Esc 取消 */
await enterEdit('f')
const freeBefore = await info('f')
await dragHandle('f', 40, 70, { shift: true })
const freeAfter = await info('f')
check('Shift 拖动 → 比例可变（自由拉伸）', Math.abs(freeAfter.imgW / freeAfter.imgH - freeBefore.imgW / freeBefore.imgH) > 0.03, JSON.stringify({ r0: (freeBefore.imgW / freeBefore.imgH).toFixed(3), r1: (freeAfter.imgW / freeAfter.imgH).toFixed(3) }))
await settle()
const beforeEsc = await stored('f')
await dragHandle('f', 90, 0, { escape: true })
await settle()
const afterEsc = await stored('f')
check('拖动中按 Esc → 不写盘（尺寸退回原值）', JSON.stringify(beforeEsc.sizes) === JSON.stringify(afterEsc.sizes), JSON.stringify({ before: beforeEsc.sizes, after: afterEsc.sizes }))
const hp = await centerOf('f', '[data-mm-img-handle]')
await page.mouse.move(hp.x, hp.y, { steps: 2 })
await page.mouse.down({ clickCount: 1 })
await page.mouse.up({ clickCount: 1 })
await page.mouse.down({ clickCount: 2 })
await page.mouse.up({ clickCount: 2 })
await sleep(700)
const resetNow = await info('f')
check('双击小点 → 复位', resetNow.sized === '0', JSON.stringify({ sized: resetNow.sized }))
await settle()
const s2 = await stored('f')
check('复位后 imgSizes 清空', !(s2.sizes && s2.sizes[rel]), JSON.stringify(s2.sizes))
await leaveEdit()

/* 5) 正文卡的图：编辑态也是「右下角小点 + 右上角看大图」，没有那排 + / − */
const tDisp = await info('t')
check('正文卡的图展示态没有控件', !tDisp.handle && !tDisp.zoomBtn && tDisp.rows === 0, JSON.stringify({ handle: tDisp.handle, zoom: tDisp.zoomBtn, rows: tDisp.rows }))
await enterEdit('t')
const t0 = await info('t')
check('正文卡双击进编辑框', t0.editing, JSON.stringify({ editing: t0.editing }))
check('编辑态：正文图右下角有改大小的把手', t0.handle, JSON.stringify({ handle: t0.handle }))
check('编辑态：正文图右上角有看大图按钮', t0.zoomBtn, JSON.stringify({ zoomBtn: t0.zoomBtn }))
check('编辑框下方不再有 − / + / 复位 那一排', t0.rows === 0, JSON.stringify({ rows: t0.rows }))
const tr0 = t0.atomW / Math.max(1, t0.atomH)
await page.screenshot({ path: join(SHOTS, 'n3-inline-controls.png') })
await dragHandle('t', 120, 0)
const t1 = await info('t')
check('拖正文图的把手 → 编辑面里的图立刻变大', t1.atomW > t0.atomW + 60, JSON.stringify({ before: t0.atomW, after: t1.atomW }))
check('正文图默认等比', Math.abs(t1.atomW / t1.atomH - tr0) < 0.03, JSON.stringify({ r0: tr0.toFixed(3), r1: (t1.atomW / t1.atomH).toFixed(3) }))
check('拖正文图不会退出编辑', t1.editing === true, JSON.stringify({ editing: t1.editing }))
check('把手贴在图片右下角（图的包裹层和图片同宽）', Math.abs(t1.wrapW - t1.atomW) <= 2, JSON.stringify({ wrapW: t1.wrapW, atomW: t1.atomW }))
await settle()
const s3 = await stored('t')
check('正文卡图片尺寸写进 imgSizes', Boolean(s3.sizes && s3.sizes[rel]), JSON.stringify(s3.sizes))
check('存的值和编辑面里的原子一致', Boolean(s3.sizes && s3.sizes[rel]) && Math.abs(s3.sizes[rel][0] - t1.atomW) <= 1, JSON.stringify({ stored: s3.sizes && s3.sizes[rel], atom: t1.atomW }))
await leaveEdit()
const t2 = await info('t')
check('退出编辑后展示态的图也是这个尺寸', Math.abs(t2.imgW - t1.atomW) <= 2, JSON.stringify({ display: t2.imgW, atom: t1.atomW }))
await page.screenshot({ path: join(SHOTS, 'n4-inline-display.png') })

/* 6) 看大图：出浮层；关掉后仍在编辑态 */
await enterEdit('t')
const zb = await centerOf('t', '[data-mm-imgzoom]')
await page.mouse.click(zb.x, zb.y)
await sleep(500)
const opened = await page.evaluate(() => Boolean(document.querySelector('[data-mm-zoom]')))
check('点右上角看大图 → 出全屏浮层', opened, JSON.stringify({ opened }))
await page.screenshot({ path: join(SHOTS, 'n5-lightbox.png') })
await page.mouse.click(700, 120)
await sleep(500)
const afterClose = await page.evaluate(() => ({ box: Boolean(document.querySelector('[data-mm-zoom]')), editing: Boolean(document.querySelector('[data-card-id="t"] [data-mm-editor]')) }))
check('点浮层任意处关掉它', !afterClose.box, JSON.stringify(afterClose))
check('关掉大图后还在编辑态（不会顺手退出）', afterClose.editing, JSON.stringify({ editing: afterClose.editing }))
await leaveEdit()

/* 7) 固定尺寸卡：编辑态也能拖，盒子跟着长 */
await enterEdit('fx')
const fx0 = await info('fx')
await dragHandle('fx', 90, 0)
const fx1 = await info('fx')
check('固定图解卡编辑态也能拖大图', fx1.imgW > fx0.imgW + 40, JSON.stringify({ w0: fx0.imgW, w1: fx1.imgW }))
check('固定图解卡盒子跟着变宽', fx1.cardW > fx0.cardW + 20, JSON.stringify({ c0: fx0.cardW, c1: fx1.cardW }))
await leaveEdit()
const inside = await page.evaluate(() => {
  const cardEl = document.querySelector('[data-card-id="fx"] > div')
  const img = document.querySelector('[data-card-id="fx"] [data-mm-img]')
  const c = cardEl.getBoundingClientRect()
  const i = img.getBoundingClientRect()
  return { overW: Math.round(i.right - (c.right - 2)), overH: Math.round(i.bottom - (c.bottom - 2)) }
})
check('固定图解卡里图片没有溢出卡片', inside.overW <= 2 && inside.overH <= 2, JSON.stringify(inside))
await page.screenshot({ path: join(SHOTS, 'n6-fixed-figure.png') })

/* 8) 固定尺寸的文字卡 + 行内图 */
await enterEdit('ft')
const ft0 = await info('ft')
check('固定文字卡编辑态也有把手', ft0.handle, JSON.stringify({ handle: ft0.handle }))
await dragHandle('ft', 80, 0)
const ft1 = await info('ft')
check('固定文字卡里拖动 → 图变大', ft1.atomW > ft0.atomW + 40, JSON.stringify({ w0: ft0.atomW, w1: ft1.atomW }))
check('固定文字卡里图不溢出编辑面', ft1.overW <= 2 && ft1.overH <= 2, JSON.stringify({ overW: ft1.overW, overH: ft1.overH }))
await leaveEdit()
await page.screenshot({ path: join(SHOTS, 'n7-fixed-text.png') })

/* 9) `./assets/...` 前缀：也要能加载、能拖 */
await enterEdit('dot')
const dot0 = await info('dot')
check('带 ./ 前缀的图能加载出来', dot0.atomLoaded === true && dot0.atomW > 40, JSON.stringify({ loaded: dot0.atomLoaded, w: dot0.atomW }))
await dragHandle('dot', 70, 0)
const dot1 = await info('dot')
check('带 ./ 前缀的图也能拖大小', dot1.atomW > dot0.atomW + 30, JSON.stringify({ w0: dot0.atomW, w1: dot1.atomW }))
await settle()
const sDot = await stored('dot')
check('./ 前缀的尺寸存到同一个 key（去掉前缀）', Boolean(sDot.sizes && sDot.sizes[rel]), JSON.stringify(sDot.sizes))
await leaveEdit()

/* 10) 一张卡里两张图：各拖各的，互不影响 */
await enterEdit('two')
const two0 = await page.evaluate(() => {
  const ed = document.querySelector('[data-card-id="two"] [data-mm-editor]')
  return ed ? [...ed.querySelectorAll('img[data-img]')].map((i) => i.offsetWidth) : []
})
check('一张卡里两张图 → 两个把手', (await page.evaluate(() => document.querySelectorAll('[data-card-id="two"] [data-mm-img-handle]').length)) === 2, JSON.stringify({ widths: two0 }))
const firstHandle = await page.evaluate(() => {
  const h = document.querySelectorAll('[data-card-id="two"] [data-mm-img-handle]')[0]
  const r = h.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})
await page.mouse.move(firstHandle.x, firstHandle.y, { steps: 3 })
await page.mouse.down({ clickCount: 1 })
await sleep(60)
await page.mouse.move(firstHandle.x + 70, firstHandle.y, { steps: 6 })
await sleep(80)
await page.mouse.up({ clickCount: 1 })
await sleep(500)
const two1 = await page.evaluate(() => {
  const ed = document.querySelector('[data-card-id="two"] [data-mm-editor]')
  // 只关心「有没有被单独定过尺寸」：卡片变宽会让另一张跟着放宽（max-width:100%），
  // 但那不算改尺寸 —— 判据是它身上有没有写死宽高的 style。
  return ed ? [...ed.querySelectorAll('img[data-img]')].map((i) => ({ w: i.offsetWidth, style: i.getAttribute('style') || '' })) : []
})
check(
  '拖第一张 → 只有第一张被定尺寸',
  two1[0].w > two0[0] + 40 && /width:\s*\d+px/.test(two1[0].style) && !two1[1].style,
  JSON.stringify({ before: two0, after: two1 }),
)
await settle()
const sTwo = await stored('two')
check('只给第一张记尺寸（两张图 key 不同）', Boolean(sTwo.sizes) && Object.keys(sTwo.sizes).length === 1 && Boolean(sTwo.sizes[rel]), JSON.stringify(sTwo.sizes))
await leaveEdit()

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
check('页面没有 JS 报错', errors.length === 0)
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
await call('/map/delete', { id })
await call('/map/purge', { id })
console.log('test map removed:', id)
if (results.some((r) => !r)) process.exitCode = 1
