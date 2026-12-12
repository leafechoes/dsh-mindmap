/**
 * 1) 卡片尾的「展开/收缩后续」按钮：位置、不撞延伸 +、能真的收起再展开。
 * 2) 符号面板：按钮正面是符号（不是汉字）、10 个符号类别分组、每条都能画出来、搜索、插入到光标处。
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

const mk = (id, level, text, x, y) => ({
  id, level, type: 'card', x, y, w: 240, h: 56, autoSize: true, text, tags: [],
  depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user',
})

// 上一次半途失败留下的同标题自检图先清掉，别越积越多
const existing = await call('/maps')
for (const m of existing.maps || []) {
  if (m.title !== '卡片尾与符号自检') continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}
const created = await call('/map/create', { title: '卡片尾与符号自检' })
const id = created.id
await call('/map/save', {
  id,
  doc: {
    version: 1, id, title: '卡片尾与符号自检', settings: {},
    cards: [
      mk('r', 1, '# 光合作用', 0, 0),
      mk('a', 0, '光反应', 380, -80),
      mk('b', 0, '暗反应', 380, 90),
      mk('a1', 0, '水的光解', 760, -120),
      mk('a2', 0, 'ATP 合成', 760, -40),
    ],
    edges: [
      { id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null },
      { id: 'e2', from: 'r', to: 'b', kind: 'tree', label: null },
      { id: 'e3', from: 'a', to: 'a1', kind: 'tree', label: null },
      { id: 'e4', from: 'a', to: 'a2', kind: 'tree', label: null },
    ],
    paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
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
await sleep(2400)

/* ------------------------------------------------ 卡片尾折叠按钮 */
await page.click('[data-card-id="r"]')
await sleep(300)
const geom = await page.evaluate(() => {
  const root = document.querySelector('[data-card-id="r"]')
  const w = root.getBoundingClientRect()
  const btn = root.querySelector('[data-mm-collapse]')
  const b = btn.getBoundingClientRect()
  root.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
  const plus = root.querySelector('[data-mm-link="tree"]')
  return {
    card: { left: w.left, right: w.right, top: w.top, bottom: w.bottom, cx: (w.left + w.right) / 2 },
    collapse: { cx: (b.left + b.right) / 2, top: b.top, bottom: b.bottom, h: b.height, text: btn.textContent },
    plus: plus ? (() => { const p = plus.getBoundingClientRect(); return { left: p.left, right: p.right, top: p.top, bottom: p.bottom } })() : null,
  }
})
check('根卡有「收缩后续」按钮', Boolean(geom.collapse))
check('按钮在卡片底部正中', Math.abs(geom.collapse.cx - geom.card.cx) < 2 && Math.abs(geom.collapse.bottom - geom.card.bottom) < 20,
  JSON.stringify({ dx: Math.round(geom.collapse.cx - geom.card.cx), dy: Math.round(geom.collapse.bottom - geom.card.bottom) }))
check('按钮面是箭头图标不是汉字', !/[\u4e00-\u9fa5]/.test(geom.collapse.text), JSON.stringify(geom.collapse.text))
const overlap = geom.plus
  ? !(geom.collapse.bottom < geom.plus.top || geom.collapse.top > geom.plus.bottom || geom.collapse.cx + 12 < geom.plus.left || geom.collapse.cx - 12 > geom.plus.right)
  : false
check('与右侧延伸 + 不重叠', Boolean(geom.plus) && !overlap, JSON.stringify(geom.plus))

const before = await page.evaluate(() => document.querySelectorAll('[data-card-id]').length)
await page.click('[data-card-id="r"] [data-mm-collapse]')
await sleep(600)
const after = await page.evaluate(() => ({
  count: document.querySelectorAll('[data-card-id]').length,
  text: document.querySelector('[data-card-id="r"] [data-mm-collapse]').textContent,
  mark: document.querySelector('[data-card-id="r"] [data-mm-collapse]').getAttribute('data-collapsed'),
  icon: Boolean(document.querySelector('[data-card-id="r"] [data-mm-collapse] svg')),
  amber: getComputedStyle(document.querySelector('[data-card-id="r"] [data-mm-collapse]')).borderColor,
}))
check('点一下收起整条分支（只剩根卡）', after.count < before && after.count === 1, before + ' → ' + after.count)
check('收起后按钮变成「N」+ 右箭头', after.mark === '1' && after.icon && Number(after.text.replace(/\D/g, '')) === 4, JSON.stringify(after.text))
check('收起后按钮变琥珀色（显眼）', after.amber.includes('240, 180, 41'), after.amber)
await page.screenshot({ path: join(SHOTS, 'a1-collapsed-tail.png') })

await page.click('[data-card-id="r"] [data-mm-collapse]')
await sleep(600)
const restored = await page.evaluate(() => document.querySelectorAll('[data-card-id]').length)
check('再点一下全部展开', restored === before, String(restored))

/* ------------------------------------------------ 符号面板 */
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '符号')
  btn && btn.click()
})
await sleep(900)

const palette = await page.evaluate(() => {
  const panel = document.querySelector('[data-mm-symbols]')
  if (!panel) return null
  const tabs = [...panel.querySelectorAll('button')].filter((b) => b.textContent && !b.dataset.symbol).map((b) => b.textContent.trim())
  return { tabs, cells: panel.querySelectorAll('[data-symbol]').length }
})
check('符号面板能打开', Boolean(palette))
check('分组标签齐全（10 个符号类别）', palette && palette.tabs.length >= 10, palette ? palette.tabs.join('/') : '')
check('默认分组直接铺开符号', palette && palette.cells >= 30, 'cells=' + (palette && palette.cells))

// 逐组检查：每格都有 KaTeX 渲染、没有报错、按钮正面没有汉字
const groupStats = []
for (let i = 0; i < (palette ? palette.tabs.length : 0); i += 1) {
  await page.evaluate((index) => {
    const panel = document.querySelector('[data-mm-symbols]')
    const tabs = [...panel.querySelectorAll('button')].filter((b) => b.textContent && !b.dataset.symbol)
    tabs[index] && tabs[index].click()
  }, i)
  await sleep(260)
  const stat = await page.evaluate(() => {
    const panel = document.querySelector('[data-mm-symbols]')
    const cells = [...panel.querySelectorAll('[data-symbol]')]
    return {
      name: [...panel.querySelectorAll('button')].filter((b) => b.textContent && !b.dataset.symbol).find((b) => b.style.borderColor.includes('122, 162, 255'))?.textContent || '',
      n: cells.length,
      editable: cells.filter((c) => c.dataset.editable === '1').length,
      noKatex: cells.filter((c) => !c.querySelector('.katex')).length,
      katexError: cells.filter((c) => c.innerHTML.includes('katex-error')).length,
      han: cells.filter((c) => /[\u4e00-\u9fa5]/.test(c.textContent)).length,
      empty: cells.filter((c) => !c.textContent.trim() && !c.querySelector('.katex')).length,
    }
  })
  groupStats.push(stat)
}
check('每组都有符号', groupStats.every((s) => s.n >= 12), groupStats.map((s) => s.n).join('/'))
check('带参数的符号有「可填」标记（角上的笔）', groupStats.reduce((n, s) => n + s.editable, 0) >= 25, groupStats.map((s) => s.editable).join('/'))
check('每个按钮都渲染成 KaTeX 图形', groupStats.every((s) => s.noKatex === 0), groupStats.map((s) => s.noKatex).join('/'))
check('没有渲染失败的符号', groupStats.every((s) => s.katexError === 0), groupStats.map((s) => s.katexError).join('/'))
check('按钮正面没有汉字', groupStats.every((s) => s.han === 0), groupStats.map((s) => s.han).join('/'))

await page.screenshot({ path: join(SHOTS, 'a2-symbols.png') })

// 搜索
await page.type('input[placeholder="搜符号"]', '偏导')
await sleep(500)
const searched = await page.evaluate(() => {
  const panel = document.querySelector('[data-mm-symbols]')
  return { n: panel.querySelectorAll('[data-symbol]').length, names: [...panel.querySelectorAll('[data-symbol]')].map((b) => b.dataset.name || '') }
})
check('搜「偏导」能命中', searched.n >= 1 && searched.names.some((t) => t.includes('偏导')), searched.names.slice(0, 3).join(' | '))

// 插入到正在编辑的卡片的光标处
await page.keyboard.press('Escape')
await sleep(300)
const closed = await page.evaluate(() => !document.querySelector('[data-mm-symbols]'))
check('Esc 关掉符号面板', closed)

const bRect = await page.evaluate(() => {
  const r = document.querySelector('[data-card-id="b"]').getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})
await page.mouse.move(bRect.x, bRect.y)
await page.mouse.down({ clickCount: 1 })
await page.mouse.up({ clickCount: 1 })
await sleep(80)
await page.mouse.down({ clickCount: 2 })
await page.mouse.up({ clickCount: 2 })
await sleep(600)
const editing = await page.evaluate(() => Boolean(document.querySelector('[data-card-id="b"] [data-mm-editor]')))
check('双击进入编辑态', editing)

await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '符号')
  btn && btn.click()
})
await page.waitForFunction(() => Boolean(document.querySelector('[data-mm-symbols]')), { timeout: 4000 }).catch(() => {})
await sleep(300)
await page.evaluate(() => {
  const panel = document.querySelector('[data-mm-symbols]')
  const cell = panel && [...panel.querySelectorAll('[data-symbol]')].find((b) => b.dataset.symbol === '\\alpha')
  cell && cell.click()
})
await sleep(700)
const typed = await page.evaluate(() => {
  const ta = document.querySelector('[data-card-id="b"] [data-mm-editor]')
  return ta ? ta.getAttribute('data-source') || '' : ''
})
check('编辑态点符号插到光标处', typed.includes('$\\alpha$'), JSON.stringify(typed.slice(0, 40)))
await page.keyboard.press('Escape')
await sleep(900)
const saved = (await call('/map/read?id=' + id)).doc.cards.find((c) => c.id === 'b')
check('插入的内容随卡片保存', String(saved.text).includes('$\\alpha$'), JSON.stringify(String(saved.text).slice(0, 40)))

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
await call('/map/delete', { id })
await call('/map/purge', { id })
console.log('test map removed:', id)
if (results.some((r) => !r)) process.exitCode = 1
