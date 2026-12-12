/**
 * 给「图片单独缩放」拍一张实拍图：图**编辑态**里右下角的缩放方块 + 右上角的看大图按钮。
 * 控件只在编辑界面出现，所以要先双击进编辑框再截。
 * 用法：node tools/shot-img-resize.mjs [mapId] [cardId] [输出文件名]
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
const H = { 'x-mindmap': '1' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const mapId = process.argv[2] || 'mm_mxgbtxpw6ids'
const wantId = process.argv[3] || ''
const read = await (await fetch(API + '/map/read?id=' + encodeURIComponent(mapId), { headers: H })).json()
const doc = read.doc || read
// 没指定就用第一张有图的卡（图解卡或正文里的 ![]() 都行）
const target =
  (wantId ? (doc.cards || []).find((c) => c.id === wantId) : null) ||
  (doc.cards || []).find((c) => c.type === 'figure' && c.image) ||
  (doc.cards || []).find((c) => /!\[[^\]]*\]\([^)\s]+\)/.test(String(c.text || '')))
if (!target) throw new Error('这张图里没有带图片的卡片')
const outName = process.argv[4] || 'j2-img-handle.png'

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
const zoom = 1
const focus = { x: target.x + Number(target.w || 260) / 2, y: target.y }
// 视角存 localStorage：把这张卡摆到画面中间偏右
const view = { x: 720 - focus.x * zoom, y: 470 - (focus.y + 170) * zoom, zoom }
await page.evaluateOnNewDocument(
  (key, value) => window.localStorage.setItem(key, value),
  'dsh-mindmap:view:' + mapId,
  JSON.stringify(view),
)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(mapId), { waitUntil: 'load' })
await sleep(2800)

// 双击进编辑框：控件（右下角方块 + 右上角看大图）才会渲染
const center = await page.evaluate((id) => {
  const img = document.querySelector('[data-card-id="' + id + '"] [data-mm-img]')
  if (!img) return null
  const r = img.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}, target.id)
if (!center) throw new Error('找不到卡里的图片')
await page.mouse.move(center.x, center.y, { steps: 4 })
await page.mouse.down({ clickCount: 1 })
await page.mouse.up({ clickCount: 1 })
await sleep(80)
await page.mouse.down({ clickCount: 2 })
await page.mouse.up({ clickCount: 2 })
await sleep(900)

const box = await page.evaluate((id) => {
  const card = document.querySelector('[data-card-id="' + id + '"]')
  const r = card.getBoundingClientRect()
  return { left: r.left, top: r.top, w: r.width, h: r.height, editing: Boolean(card.querySelector('[data-mm-editor]')) }
}, target.id)
const pad = 26
await page.screenshot({
  path: join(SHOTS, outName),
  clip: { x: Math.max(0, box.left - pad), y: Math.max(0, box.top - pad), width: Math.min(1440, box.w + pad * 2), height: Math.min(900, box.h + pad * 2 + 30) },
})
console.log('shot ' + outName + '  card=' + Math.round(box.w) + 'x' + Math.round(box.h) + '  editing=' + box.editing + '  errors=' + (errors.length ? errors.join('|') : 'none'))
await browser.close()

