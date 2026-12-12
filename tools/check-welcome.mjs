/**
 * 检查「欢迎」导图的渲染：公式、层级配色、卡片是否重叠，并截图。
 * 用法：node tools/check-welcome.mjs <mapId> [--layout]
 *   --layout 先点一次「排版」（用真实测量尺寸重排），再把结果读回来对比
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
const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const mapId = process.argv[2]
const doLayout = process.argv.includes('--layout')
if (!mapId) {
  console.error('用法: node tools/check-welcome.mjs <mapId> [--layout]')
  process.exit(1)
}

async function readDoc() {
  const res = await fetch(API + '/map/read?id=' + encodeURIComponent(mapId), { headers: { 'x-mindmap': '1' } })
  const data = await res.json()
  return data.doc
}

const before = await readDoc()

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { width: 1440, height: 900 },
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('401')) errors.push(m.text())
})

await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(mapId), { waitUntil: 'load' })
await sleep(2600)

if (doLayout) {
  const clicked = await page.evaluate(() => {
    const btn = document.querySelector('[data-mm-layout-apply]')
    if (!btn) return false
    btn.click()
    return true
  })
  check('layout button clicked', clicked)
  await sleep(1800)
}

await page.screenshot({ path: join(SHOTS, '80-welcome.png') })

const levels = new Map(before.cards.map((c) => [c.id, c.level || 0]))
const stats = await page.evaluate((levelEntries) => {
  const levelOf = new Map(levelEntries)
  const cards = [...document.querySelectorAll('[data-card-id]')]
  const rects = cards.map((el) => {
    const r = el.getBoundingClientRect()
    return { id: el.getAttribute('data-card-id'), x: r.x, y: r.y, w: r.width, h: r.height }
  })
  let overlaps = 0
  const pairs = []
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i]
      const b = rects[j]
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      if (ox > 3 && oy > 3) {
        overlaps += 1
        if (pairs.length < 5) pairs.push([a.id, b.id, Math.round(ox), Math.round(oy)])
      }
    }
  }
  const byLevel = {}
  for (const el of cards) {
    const id = el.getAttribute('data-card-id')
    const level = levelOf.get(id) || 0
    if (!level) continue
    // 标题卡尺寸/底色现在都一样，级别只体现在卡片上方的色条（粗细 + 颜色）
    const bar = el.querySelector('[data-mm-levelbar]')
    const style = bar ? getComputedStyle(bar) : null
    // offsetHeight 不受画布缩放影响，能直接读到 5 / 4 / 2px
    const sig = bar ? [bar.offsetHeight, style.backgroundColor].join('|') : 'no-bar'
    byLevel[level] = byLevel[level] || new Set()
    byLevel[level].add(sig)
  }
  return {
    cards: cards.length,
    overlaps,
    pairs,
    katex: document.querySelectorAll('.katex').length,
    katexError: document.querySelectorAll('.katex-error').length,
    byLevel: Object.fromEntries(Object.entries(byLevel).map(([k, v]) => [k, [...v]])),
  }
}, [...levels.entries()])

check('cards rendered', stats.cards >= 17, 'cards=' + stats.cards)
check('katex formulas rendered', stats.katex >= 3 && stats.katexError === 0, 'katex=' + stats.katex + ' errors=' + stats.katexError)
check('no overlapping cards', stats.overlaps === 0, JSON.stringify(stats.pairs))
const lvKeys = Object.keys(stats.byLevel)
const signatures = lvKeys.map((lv) => stats.byLevel[lv].join(' ; '))
check(
  'heading levels differ in color',
  lvKeys.length >= 2 && new Set(signatures).size === signatures.length,
  JSON.stringify(stats.byLevel),
)
console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
await browser.close()

if (doLayout) {
  await sleep(600)
  const after = await readDoc()
  const moved = after.cards.filter((c) => {
    const old = before.cards.find((x) => x.id === c.id)
    return old && (Math.abs(old.x - c.x) > 1 || Math.abs(old.y - c.y) > 1)
  }).length
  check('layout persisted to file', moved > 0, 'moved=' + moved)
}

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1

