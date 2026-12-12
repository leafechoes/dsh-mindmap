/**
 * 「图解卡」是**派生**的，不是存下来的类型 —— 界面验收（不需要模型）。
 *
 * 为什么要有这一条：`card.type` 以前是判据，于是图注改长类型不跟着变（方框里挤一段字），
 * 而且「编辑期间别让图弹来弹去」还要求排法在编辑时**冻住**。这两件事只有真页面能测。
 *
 * 覆盖：
 *  1) `data-mm-figure-card`：短图注 + 图 = 1；长图注 + 图 = 0；没有图 = 0；纯图片卡（无文字）= 1
 *  2) 旧数据里写着 `type:'figure'` 但图注很长的卡，也要按正文排（type 不再参与判定）
 *  3) 排法真的换了：图解卡的图在文字上方，正文卡的图退到文字下面
 *  4) 编辑期间冻住：双击进编辑、把图注从 89 字打到 91 字，仍是 1
 *  5) 提交之后才切：Esc 退出编辑 → 变 0，**图还在卡里**（不会因为换排法消失）
 *  6) 存盘刷新后判断不变
 *
 * 不覆盖：拖图把手改尺寸（见 verify-img-resize / verify-figure-edit）、换图 / 移除图按钮
 * （见 verify-figure-edit）。两处会动的坐标都没有硬编码，是按卡片位置算的。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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

const TITLE = '图解派生自检'
const base = { level: 0, type: 'card', x: 0, y: 0, w: 260, h: 60, autoSize: true, tags: [], state: 'none', collapsed: false, image: null, source: null, createdBy: 'user' }
const LONG = '这是一段正式正文，不是图注，所以它应该按文字为主的排法显示，图退到下面。'.repeat(3)
const BORDER = '字'.repeat(89) // 89 字：编辑时补两个字就越过 90 字那条线

const source = join(ROOT, 'tools/welcome/welcome-anatomy.png')
if (!existsSync(source)) throw new Error('缺少测试图片 ' + source)
const b64 = readFileSync(source).toString('base64')

/* ---------------------------------------------------- 建图 */

for (const m of (await call('/maps')).maps || []) {
  if (m.title !== TITLE) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}
const created = await call('/map/create', { title: TITLE })
const id = created.id
const asset = await call('/asset', { id, name: 'fig.png', data: b64 })
const rel = asset.path

// 两列三行：铺得开、又不超出首屏的取景（首屏大约按 55% 缩放）
await call('/map/save', {
  id,
  doc: {
    version: 1,
    id,
    title: TITLE,
    settings: {},
    cards: [
      { ...base, id: 'f1', image: rel, text: '抛物线开口向上时的示意图', x: 0, y: 0 },
      { ...base, id: 'l1', type: 'figure', image: rel, text: LONG, x: 380, y: 0 },
      { ...base, id: 't1', image: rel, text: LONG, x: 0, y: 420 },
      { ...base, id: 'e1', image: rel, text: '', x: 380, y: 420 },
      { ...base, id: 'n1', text: LONG, x: 0, y: 800 },
      { ...base, id: 'b', image: rel, text: BORDER, x: 380, y: 800 },
    ],
    edges: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
})

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { width: 1500, height: 940 },
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))

const open = async () => {
  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2400)
}
const settle = (ms = 900) => sleep(ms)

/** 一张卡现在的状态：是不是图占主位、图与文字谁在上面、图还在不在。 */
const info = (cid) =>
  page.evaluate((c) => {
    const card = document.querySelector('[data-card-id="' + c + '"]')
    if (!card) return { missing: true }
    const fig = card.querySelector('[data-mm-figure]')
    const img = card.querySelector('img')
    const textEl = card.querySelector('[data-mm-editor]') || card.querySelector('[data-card-text]')
    const fr = fig ? fig.getBoundingClientRect() : null
    const ir = img ? img.getBoundingClientRect() : null
    const tr = textEl ? textEl.getBoundingClientRect() : null
    return {
      figure: card.getAttribute('data-mm-figure-card'),
      editing: Boolean(card.querySelector('[data-mm-editor]')),
      hasImage: Boolean(img),
      imgAboveText: fr && tr ? fr.top <= tr.top + 2 : null,
      imgW: ir ? Math.round(ir.width) : 0,
      imgOnScreen: ir ? ir.top >= 0 && ir.bottom <= window.innerHeight && ir.left >= 0 && ir.right <= window.innerWidth : false,
      textLength: textEl ? String(textEl.textContent || '').length : 0,
    }
  }, cid)

/** 双击卡上的图进编辑（画布自己按「两次按下 + 时间/位移接近」判定，不靠原生 dblclick）。 */
const enterEdit = async (cid) => {
  const p = await page.evaluate((c) => {
    const card = document.querySelector('[data-card-id="' + c + '"]')
    const img = card.querySelector('img')
    const r = (img || card).getBoundingClientRect()
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
  }, cid)
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(90)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await settle()
  return p
}

/** 把光标放到编辑框末尾，再敲几个字（比按坐标点进去稳）。 */
const typeAtEnd = async (cid, text) => {
  await page.evaluate((c) => {
    const el = document.querySelector('[data-card-id="' + c + '"] [data-mm-editor]')
    if (!el) return
    el.focus()
    const range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  }, cid)
  await sleep(120)
  await page.keyboard.type(text)
  await settle(600)
}

try {
  await open()

  /* ---------------------------------------------------- 1/2/3. 派生判断 */

  const f1 = await info('f1')
  const t1 = await info('t1')
  const n1 = await info('n1')
  const l1 = await info('l1')
  const e1 = await info('e1')
  check('页面打开没报错', pageErrors.length === 0, pageErrors.join(' | '))
  check('短图注 + 图 = 图占主位', f1.figure === '1', String(f1.figure))
  check('长图注 + 图 = 正文排法', t1.figure === '0', String(t1.figure))
  check('没有图 = 正文排法', n1.figure === '0', String(n1.figure))
  check('旧数据 type:figure + 长图注 = 正文排法', l1.figure === '0', String(l1.figure))
  check('纯图片卡（没有文字）= 图占主位', e1.figure === '1', String(e1.figure))

  check('图解卡的图在文字上方', f1.imgAboveText === true, String(f1.imgAboveText))
  check('正文卡的图退到文字下面', t1.imgAboveText === false, String(t1.imgAboveText))
  check('两种排法都还是那张图', f1.hasImage && t1.hasImage && f1.imgW > 20 && t1.imgW > 20, f1.imgW + '/' + t1.imgW)
  check(
    '正文排法的卡里也有图片块（所以判定要看 data-mm-figure-card）',
    Boolean(await page.$('[data-card-id="t1"] [data-mm-figure]')),
  )

  /* ---------------------------------------------------- 4. 编辑期间冻住 */

  const at = await enterEdit('b')
  const b0 = await info('b')
  check('双击进编辑', b0.editing === true, JSON.stringify(at))
  check('（前提）那张卡在屏幕里', b0.imgOnScreen === true, JSON.stringify(at))
  check('89 字的时候是图占主位', b0.figure === '1', String(b0.figure))
  check('图没有被编辑框替换掉（还在卡片里）', Boolean(await page.$('[data-card-id="b"] [data-mm-figure]')))

  await typeAtEnd('b', '字字')
  const bTyping = await info('b')
  check('两个字真的打进编辑框了（89 → 91）', bTyping.textLength >= 91, 'len=' + bTyping.textLength)
  check('打到 91 字时排法没变（编辑期冻住）', bTyping.figure === '1', String(bTyping.figure))

  /* ---------------------------------------------------- 5. 提交之后才切 */

  await page.keyboard.press('Escape')
  await settle(1200)
  const bAfter = await info('b')
  check('Esc 退出编辑', bAfter.editing === false)
  check('提交后改成正文排法', bAfter.figure === '0', String(bAfter.figure))
  check('换排法之后图没丢', bAfter.hasImage === true && bAfter.imgW > 20, 'imgW=' + bAfter.imgW)

  /* ---------------------------------------------------- 6. 存盘刷新后不变 */

  await sleep(900)
  await open()
  const f1b = await info('f1')
  const t1b = await info('t1')
  const bAfterReload = await info('b')
  check('刷新后图解卡还是图解卡', f1b.figure === '1', String(f1b.figure))
  check('刷新后正文卡还是正文卡', t1b.figure === '0', String(t1b.figure))
  check('刷新后改长的图注仍然是正文排法（已经存盘）', bAfterReload.figure === '0', String(bAfterReload.figure))

  await page.screenshot({ path: join(SHOTS, 'u1-figure-derived.png') })
} catch (e) {
  console.error('TEST CRASH', e)
  pageErrors.push(String(e && e.message ? e.message : e))
} finally {
  await browser.close().catch(() => {})
  await call('/map/delete', { id }).catch(() => {})
  const trash = (await call('/maps').catch(() => ({ trash: [] }))).trash || []
  for (const t of trash.filter((x) => x.title === TITLE)) await call('/map/purge', { id: t.id }).catch(() => {})
}

const failed = results.filter((r) => !r).length
console.log('\n' + (results.length - failed) + '/' + results.length + ' passed')
if (failed || pageErrors.length) process.exitCode = 1
