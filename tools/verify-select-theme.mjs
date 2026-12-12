/**
 * 「路径 → 顺序」下拉的配色验证：展开后的选项不许白底白字，且跟当前画布主题一致。
 * 深色主题、浅色主题各测一遍（浅色主题下浮层要反过来给深字）。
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

/** 'rgb(1, 2, 3)' / 'rgba(1,2,3,.5)' → [r,g,b,a] */
function rgba(text) {
  const m = String(text || '').match(/rgba?\(([^)]+)\)/)
  if (!m) return null
  const parts = m[1].split(',').map((v) => parseFloat(v))
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
}

const lum = ({ r, g, b }) => {
  const f = (v) => {
    const x = v / 255
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function contrast(fgText, bgText) {
  const a = rgba(fgText)
  const b = rgba(bgText)
  if (!a || !b) return 0
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

const card = (id, level, text, x, y) => ({
  id, level, type: 'card', x, y, w: 240, h: 56, autoSize: true, text, tags: [],
  depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user',
})

async function makeMap(title, preset) {
  const created = await call('/map/create', { title })
  const id = created.id
  await call('/map/save', {
    id,
    doc: {
      version: 1, id, title, theme: { preset }, settings: {},
      cards: [
        card('r', 1, '# ' + title, 0, 0),
        card('a', 0, '第一步：光合作用', 420, 0),
        card('b', 0, '第二步：光反应', 840, 0),
        card('c', 0, '第三步：暗反应', 1260, 0),
      ],
      edges: [
        { id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null },
        { id: 'e2', from: 'a', to: 'b', kind: 'tree', label: null },
        { id: 'e3', from: 'b', to: 'c', kind: 'tree', label: null },
      ],
      paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
  })
  return id
}

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { width: 1440, height: 900 },
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))

const plans = [
  ['黑底网格', 'black-grid', 'dark'],
  ['白底浅格', 'light-grid', 'light'],
  ['暖纸', 'warm-paper', 'light'],
  ['深空蓝', 'deep-blue', 'dark'],
]

for (const [title, preset, kind] of plans) {
  const id = await makeMap('顺序配色 ' + title, preset)
  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2200)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim().startsWith('路径'))
    btn && btn.click()
  })
  await sleep(700)

  const colors = await page.evaluate(() => {
    const sel = document.querySelector('select[title="路径顺序"]')
    if (!sel) return null
    const cs = getComputedStyle(sel)
    return {
      select: { color: cs.color, background: cs.backgroundColor },
      options: [...sel.options].map((o) => {
        const os = getComputedStyle(o)
        return { text: o.textContent, color: os.color, background: os.backgroundColor }
      }),
    }
  })

  check(title + '：顺序下拉存在', Boolean(colors))
  if (!colors) {
    await call('/map/delete', { id })
    await call('/map/purge', { id })
    continue
  }

  const selRatio = contrast(colors.select.color, colors.select.background)
  check(title + '：收起状态字与底对比度', selRatio >= 4.5, selRatio.toFixed(1))

  const opts = colors.options
  check(title + '：三个选项都在', opts.length === 3, opts.map((o) => o.text).join(' / '))
  const ratios = opts.map((o) => contrast(o.color, o.background))
  // 选项底色透明说明浮层没被改色：那就会回落到系统白底，浅字＝白底白字
  const transparent = opts.filter((o) => rgba(o.background)?.a === 0)
  check(title + '：选项浮层有底色（不是系统白底）', transparent.length === 0, opts.map((o) => o.background).join(' | '))
  check(
    title + '：每个选项字都看得清',
    ratios.every((r) => r >= 4.5),
    ratios.map((r) => r.toFixed(1)).join(' / '),
  )
  if (kind === 'light') {
    check(title + '：浅色主题下选项给深色字', opts.every((o) => rgba(o.color).r < 120), opts[0].color)
  } else {
    check(title + '：深色主题下选项给浅色字', opts.every((o) => rgba(o.color).r > 200), opts[0].color)
  }

  if (preset === 'black-grid') {
    await page.evaluate(() => {
      const sel = document.querySelector('select[title="路径顺序"]')
      sel && sel.focus()
    })
    await page.screenshot({ path: join(SHOTS, '99-path-order-dark.png') })
  }
  if (preset === 'light-grid') {
    await page.screenshot({ path: join(SHOTS, '99-path-order-light.png') })
  }

  await call('/map/delete', { id })
  await call('/map/purge', { id })
}

// 导图库右上角那个「排序」下拉是同一类原生控件，一起盯住
await page.goto(ORIGIN + '/dsh-mindmap/preview', { waitUntil: 'load' })
await sleep(1800)
const lib = await page.evaluate(() => {
  const sel = [...document.querySelectorAll('select')][0]
  if (!sel) return null
  const cs = getComputedStyle(sel)
  return {
    select: { color: cs.color, background: cs.backgroundColor },
    options: [...sel.options].map((o) => {
      const os = getComputedStyle(o)
      return { color: os.color, background: os.backgroundColor }
    }),
  }
})
check('导图库：排序下拉存在', Boolean(lib))
if (lib) {
  check('导图库：收起状态对比度', contrast(lib.select.color, lib.select.background) >= 4.5)
  check('导图库：选项浮层有底色', lib.options.every((o) => rgba(o.background)?.a !== 0))
  check('导图库：每个选项字都看得清', lib.options.every((o) => contrast(o.color, o.background) >= 4.5), lib.options.map((o) => contrast(o.color, o.background).toFixed(1)).join(' / '))
}

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
const passed = results.filter(Boolean).length
console.log('\n' + passed + '/' + results.length + ' 通过')
await browser.close()
if (passed !== results.length) process.exitCode = 1
