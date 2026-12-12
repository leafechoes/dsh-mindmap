/**
 * 拍两张图：图解卡悬停（把手 + 看大图按钮）、双击后的编辑框（图 + 图注 + 换图/移除图）。
 * 用法：node tools/shot-figure-edit.mjs [mapId] [cardId]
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const mapId = process.argv[2] || 'mm_mxgbtxpw6ids'
const cardId = process.argv[3] || ''
const read = await (await fetch(API + '/map/read?id=' + encodeURIComponent(mapId), { headers: { 'x-mindmap': '1' } })).json()
const doc = read.doc || read
const card = cardId
  ? (doc.cards || []).find((c) => c.id === cardId)
  : (doc.cards || []).find((c) => c.type === 'figure' && c.image)
if (!card) throw new Error('这张图里没有图解卡')

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const zoom = Number(process.argv[4] || 1)
const view = { x: 720 - (card.x + 220) * zoom, y: 470 - (card.y + 170) * zoom, zoom }
await page.evaluateOnNewDocument((k, v) => window.localStorage.setItem(k, v), 'dsh-mindmap:view:' + mapId, JSON.stringify(view))
await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(mapId), { waitUntil: 'load' })
await sleep(2800)

const center = async () =>
  page.evaluate((id) => {
    const img = document.querySelector('[data-card-id="' + id + '"] [data-mm-img]')
    const r = img.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, top: r.top, w: r.width, h: r.height }
  }, card.id)

const clip = (b) => ({ x: Math.max(0, b.left - 470), y: Math.max(0, b.top - 120), width: 900, height: 560 })

/* 1) 悬停：把手 + 看大图 */
const c1 = await center()
await page.mouse.move(c1.x, c1.y, { steps: 4 })
await sleep(420)
await page.screenshot({ path: join(SHOTS, process.argv[5] || 'm1-figure-hover.png'), clip: clip(c1) })

/* 2) 双击进编辑框 */
await page.mouse.down({ clickCount: 1 })
await page.mouse.up({ clickCount: 1 })
await sleep(70)
await page.mouse.down({ clickCount: 2 })
await page.mouse.up({ clickCount: 2 })
await sleep(900)
const state = await page.evaluate((id) => {
  const el = document.querySelector('[data-card-id="' + id + '"]')
  const r = el.getBoundingClientRect()
  return { editing: Boolean(el.querySelector('[data-mm-editor]')), img: Boolean(el.querySelector('[data-mm-img]')), rect: { left: r.left, top: r.top, w: r.width, h: r.height } }
}, card.id)
await page.screenshot({ path: join(SHOTS, process.argv[6] || 'm2-figure-edit.png'), clip: clip({ left: state.rect.left, top: state.rect.top, w: 0, h: 0 }) })
console.log('editing=' + state.editing + ' img=' + state.img + ' errors=' + (errors.length ? errors.join('|') : 'none'))
await browser.close()

