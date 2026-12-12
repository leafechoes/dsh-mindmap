/**
 * 顺手度改动的验收：
 *  1) 首次打开不再缩到看不清（大图至少 55%，从根开始）
 *  2) Enter 编辑 / Tab 长子卡 / Shift+Enter 长同级
 *  3) 右键：子卡 / 同级 / 收起展开 / 全部收起 / 空白新建
 *  4) 点百分比回 100%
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

const titles = ['顺手度自检', '顺手度大图自检']
const existing = await call('/maps')
for (const m of existing.maps || []) {
  if (!titles.includes(m.title)) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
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

const open = async (id) => {
  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2600)
}

const docOf = async (id) => (await call('/map/read?id=' + encodeURIComponent(id))).doc

/* ---------------------------------------------- 1. 首屏可读 */
const small = await call('/map/create', { title: '顺手度自检' })
await call('/map/save', {
  id: small.id,
  doc: {
    version: 1, id: small.id, title: '顺手度自检', settings: {},
    cards: [mk('r', 1, '# 光合作用', 0, 0), mk('a', 0, '光反应', 380, -60), mk('b', 0, '暗反应', 380, 80), mk('a1', 0, '水的光解', 760, -100)],
    edges: [
      { id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null },
      { id: 'e2', from: 'r', to: 'b', kind: 'tree', label: null },
      { id: 'e3', from: 'a', to: 'a1', kind: 'tree', label: null },
    ],
    paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
})
await open(small.id)
await page.evaluate(() => localStorage.removeItem('dsh-mindmap:last-open'))
let zoomText = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => /^\d+%$/.test((n.textContent || '').trim()))
  return btn ? btn.textContent.trim() : ''
})
check('小图首屏按 100% 显示', zoomText === '100%', zoomText)

const big = await call('/map/create', { title: '顺手度大图自检' })
const bigCards = [mk('r', 1, '# 大图根', 0, 0)]
const bigEdges = []
for (let i = 0; i < 14; i += 1) {
  const id = 'c' + i
  bigCards.push(mk(id, 0, '第 ' + (i + 1) + ' 层节点', 380 + i * 300, (i % 3) * 120 - 120))
  bigEdges.push({ id: 'e' + i, from: i === 0 ? 'r' : 'c' + (i - 1), to: id, kind: 'tree', label: null })
}
await call('/map/save', {
  id: big.id,
  doc: { version: 1, id: big.id, title: '顺手度大图自检', settings: {}, cards: bigCards, edges: bigEdges, paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
})
await open(big.id)
const bigView = await page.evaluate(() => {
  const layer = document.querySelector('[data-canvas-background="1"]') ? null : null
  const root = document.querySelector('[data-card-id="r"]').getBoundingClientRect()
  const btn = [...document.querySelectorAll('button')].find((n) => /^\d+%$/.test((n.textContent || '').trim()))
  return { zoom: parseInt(btn ? btn.textContent : '0', 10), rootLeft: Math.round(root.left), rootTop: Math.round(root.top) }
})
check('大图首屏不缩到看不清（≥55%）', bigView.zoom >= 55, bigView.zoom + '%')
check('大图首屏从根开始（靠左）', bigView.rootLeft < 320 && bigView.rootTop > 60 && bigView.rootTop < 840, JSON.stringify(bigView))
await page.screenshot({ path: join(SHOTS, 'b1-bigmap-view.png') })

/* ---------------------------------------------- 4. 百分比回 100% */
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => /^\d+%$/.test((n.textContent || '').trim()))
  btn && btn.click()
})
await sleep(400)
zoomText = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => /^\d+%$/.test((n.textContent || '').trim()))
  return btn ? btn.textContent.trim() : ''
})
check('点百分比回到 100%', zoomText === '100%', zoomText)

/* ---------------------------------------------- 2. 键盘 */
await open(small.id)
const clickCard = async (id) => {
  const r = await page.evaluate((cid) => {
    const el = document.querySelector('[data-card-id="' + cid + '"]')
    const b = el.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }, id)
  await page.mouse.click(r.x, r.y)
  await sleep(250)
}
await clickCard('b')
await page.keyboard.press('Enter')
await sleep(500)
check('Enter 进入编辑', await page.evaluate(() => Boolean(document.querySelector('[data-card-id="b"] [data-mm-editor]'))))
await page.keyboard.type('（改过）')
await page.keyboard.press('Escape')
await sleep(600)

await clickCard('b')
await page.keyboard.press('Tab')
await sleep(700)
const afterTab = await docOf(small.id)
const childEdge = afterTab.edges.find((e) => e.from === 'b')
check('Tab 长出子卡并连好线', Boolean(childEdge) && afterTab.cards.length === 5, 'cards=' + afterTab.cards.length)
check('新子卡直接进编辑', await page.evaluate(() => Boolean(document.querySelector('[data-card-id] [data-mm-editor]'))))
await page.evaluate(() => {
  const ta = document.querySelector('[data-card-id] [data-mm-editor]')
  if (ta) ta.focus()
})
await page.keyboard.type('新子卡')
await sleep(200)
await page.keyboard.press('Escape')
await sleep(1300)
const savedChild = await docOf(small.id)
const childCard = savedChild.cards.find((c) => c.id === childEdge.to)
check('子卡内容保存', childCard && childCard.text === '新子卡', JSON.stringify(childCard && childCard.text))

await clickCard('b')
await page.keyboard.down('Shift')
await page.keyboard.press('Enter')
await page.keyboard.up('Shift')
await sleep(700)
const afterSibling = await docOf(small.id)
const siblingEdges = afterSibling.edges.filter((e) => e.from === 'r' && e.to !== 'a' && e.to !== 'b')
check('Shift+Enter 长出同级卡（挂在同一个父卡下）', siblingEdges.length === 1 && afterSibling.cards.length === 6, 'cards=' + afterSibling.cards.length)
await page.keyboard.type('新同级')
await page.keyboard.press('Escape')
await sleep(600)

/* ---------------------------------------------- 3. 右键菜单 */
const rightClick = async (id) => {
  await page.evaluate((cid) => {
    const el = document.querySelector('[data-card-id="' + cid + '"]')
    const b = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.x + 24, clientY: b.y + 14 }))
  }, id)
  await sleep(350)
}
await rightClick('a')
const menuText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
check('右键有「新建子卡 / 新建同级」', menuText.includes('新建子卡') && menuText.includes('新建同级'))
check('有子卡的菜单出现「收起后续」', menuText.includes('收起后续'))

const clicked = async (label) =>
  page.evaluate((name) => {
    const node = [...document.querySelectorAll('div')].find((n) => n.children.length === 0 && (n.textContent || '').trim() === name)
    if (!node) return false
    node.click()
    return true
  }, label)

check('点「收起后续」生效', await clicked('收起后续'))
await sleep(700)
const collapsedDoc = await docOf(small.id)
check('a 的分支被收起', Boolean(collapsedDoc.cards.find((c) => c.id === 'a').collapsed))

await rightClick('a')
check('再右键变成「展开后续」', (await page.evaluate(() => document.body.innerText)).includes('展开后续'))
await clicked('展开后续')
await sleep(700)
check('展开后恢复', !(await docOf(small.id)).cards.find((c) => c.id === 'a').collapsed)

// 空白处右键
const bg = await page.evaluate(() => {
  const r = document.querySelector('[data-canvas-background="1"]').getBoundingClientRect()
  return { x: r.x + r.width * 0.82, y: r.y + r.height * 0.78 }
})
await page.mouse.click(bg.x, bg.y, { button: 'right' })
await sleep(400)
const blankText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
check('空白右键有「新建卡片 / 全部收起 / 适应画布」', ['新建卡片', '全部收起', '全部展开', '适应画布'].every((t) => blankText.includes(t)))
const beforeNew = (await docOf(small.id)).cards.length
await clicked('新建卡片')
await sleep(800)
const afterNew = (await docOf(small.id)).cards.length
check('空白右键「新建卡片」真的建了一张', afterNew === beforeNew + 1, beforeNew + ' → ' + afterNew)
await page.keyboard.press('Escape')
await sleep(400)

await page.mouse.click(bg.x, bg.y, { button: 'right' })
await sleep(300)
await clicked('全部收起')
await sleep(800)
const allCollapsed = (await docOf(small.id)).cards.filter((c) => c.collapsed).length
check('「全部收起」把有子卡的都收起来', allCollapsed >= 2, 'collapsed=' + allCollapsed)
await page.screenshot({ path: join(SHOTS, 'b2-collapse-all.png') })
await page.mouse.click(bg.x, bg.y, { button: 'right' })
await sleep(300)
await clicked('全部展开')
await sleep(800)
check('「全部展开」都放回来', (await docOf(small.id)).cards.every((c) => !c.collapsed))

// Esc 关顶栏浮层
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '外观')
  b && b.click()
})
await sleep(400)
const themeShown = await page.evaluate(() => document.body.innerText.includes('黑底网格'))
await page.keyboard.press('Escape')
await sleep(400)
const themeGone = await page.evaluate(() => !document.body.innerText.includes('黑底网格'))
check('Esc 关掉「外观」浮层', themeShown && themeGone, themeShown + ' → ' + themeGone)

// 搜索框回车跳到第一条
await page.click('#dsh-mindmap-search')
await page.keyboard.type('暗反应')
await sleep(400)
await page.keyboard.press('Enter')
await sleep(500)
const searchState = await page.evaluate(() => ({
  query: document.querySelector('#dsh-mindmap-search').value,
  selected: document.querySelectorAll('[data-mm-sel="1"]').length,
}))
check('搜索回车跳到第一条结果', searchState.query === '' && searchState.selected === 1, JSON.stringify(searchState))

// 帮助面板里能看到新快捷键
await page.keyboard.press('?')
await sleep(500)
const helpText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
check('帮助面板写了 Tab / Enter / Shift+Enter', ['Tab', 'Enter', 'Shift+Enter'].every((k) => helpText.includes(k)))

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
for (const t of titles) {
  const list = await call('/maps')
  for (const m of list.maps || []) {
    if (m.title !== t) continue
    await call('/map/delete', { id: m.id })
    await call('/map/purge', { id: m.id })
  }
}
if (results.some((r) => !r)) process.exitCode = 1
