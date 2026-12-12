/**
 * 设计自检：这次改动的六处都要能被验证。
 *   1. 自测遮罩不能被双击绕过
 *   2. 标签可多选、多条色条真的分段
 *   3. 删卡会清掉 paths / explainOf 脏引用
 *   4. 视角不写进导图文件（改存 localStorage）
 *   5. Agent 写的图会按真实尺寸自动重排一次（settings.autoLayout）
 *   6. 掌握度只统计正文卡（标题卡不参与）
 * 只临时建一张图，跑完删掉。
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

const mk = (id, level, text, x, y, extra = {}) => ({
  id,
  level,
  type: 'card',
  x,
  y,
  w: 240,
  h: 56,
  autoSize: true,
  text,
  tags: [],
  depth: level ? Math.min(3, level) : 2,
  state: 'none',
  collapsed: false,
  image: null,
  source: null,
  createdBy: 'user',
  ...extra,
})

const main = async () => {
  const created = await call('/map/create', { title: '设计自检' })
  const id = created.id
  // 位置故意叠在一起，并把 autoLayout 打开，模拟 Agent 刚写完的图
  const doc = {
    version: 1,
    id,
    title: '设计自检',
    view: { x: 231, y: 40, zoom: 0.75 },
    settings: { learnMode: 'detail', autoLayout: true },
    cards: [
      mk('r', 1, '# 设计自检', 0, 0),
      mk('a', 2, '## 分支 A', 0, 0),
      mk('a1', 0, 'A 的细节', 0, 0),
      mk('a2', 0, '要删掉的卡', 0, 0),
    ],
    edges: [
      { id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null },
      { id: 'e2', from: 'a', to: 'a1', kind: 'tree', label: null },
      { id: 'e3', from: 'a', to: 'a2', kind: 'tree', label: null },
    ],
    paths: [{ id: 'p1', name: '默认', cardIds: ['r', 'a', 'a2'] }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  await call('/map/save', { id, doc })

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
    if (m.type() === 'error' && !m.text().includes('401') && !m.text().includes('404')) errors.push(m.text())
  })

  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2800)

  // 5) 自动重排：位置变了、标记关掉
  const afterLayout = (await call('/map/read?id=' + encodeURIComponent(id))).doc
  const laidOut = afterLayout.cards.filter((c) => c.id !== 'r').every((c) => c.x > 0)
  check('agent map auto-laid out with real sizes', laidOut, afterLayout.cards.map((c) => c.id + ':' + c.x + ',' + c.y).join(' | '))
  check('autoLayout flag cleared', afterLayout.settings.autoLayout === false)
  check('needsLayout markers removed', afterLayout.cards.every((c) => !c.needsLayout))

  // 4) 视角不进文件
  check('view not persisted into file', afterLayout.view && afterLayout.view.zoom === 1, JSON.stringify(afterLayout.view))
  const storedView = await page.evaluate((mid) => window.localStorage.getItem('dsh-mindmap:view:' + mid), id)
  check('view kept in localStorage', Boolean(storedView), String(storedView).slice(0, 40))

  // 1) 自测：双击遮罩不能进编辑
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '自测')
    btn && btn.click()
  })
  await sleep(600)
  const masked = await page.evaluate(() => [...document.querySelectorAll('[data-card-id]')].filter((n) => (n.innerText || '').includes('点击回忆')).length)
  check('only content cards are masked', masked === 2, 'masked=' + masked)
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('点击回忆'))
    const mask = [...card.querySelectorAll('div')].find((n) => (n.innerText || '').trim() === '点击回忆')
    mask.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  await sleep(400)
  const editing = await page.evaluate(() => document.querySelectorAll('[data-card-id] [data-mm-editor]').length)
  check('double click cannot bypass mask', editing === 0, 'textareas=' + editing)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim().startsWith('自测中'))
    btn && btn.click()
  })
  await sleep(300)

  // 2) 标签：右键菜单里已经没有「标签」这一项；改从编辑态左侧按钮加
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('A 的细节'))
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 20, clientY: r.y + 10 }))
  })
  await sleep(400)
  const menuHasTag = await page.evaluate(() =>
    [...document.querySelectorAll('div')].some((n) => n.children.length === 0 && n.offsetParent !== null && (n.textContent || '').trim().startsWith('标签')),
  )
  check('右键菜单里不再有「标签」这一项', !menuHasTag)
  await page.keyboard.press('Escape')
  await sleep(300)

  // 双击进编辑 → 点左侧两个标签按钮 → Esc
  const tagBox = await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('A 的细节'))
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height * 0.7 }
  })
  await page.mouse.move(tagBox.x, tagBox.y, { steps: 3 })
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(80)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await sleep(700)
  const picked = await page.evaluate(() => {
    const picks = [...document.querySelectorAll('[data-card-id] [data-mm-tagpick]')]
    if (picks.length < 2) return 0
    picks[0].click()
    picks[1].click()
    return 1
  })
  await sleep(600)
  await page.keyboard.press('Escape')
  await sleep(900)
  const tagged = (await call('/map/read?id=' + encodeURIComponent(id))).doc.cards.find((c) => c.id === 'a1')
  check('编辑态点两个标签按钮 → 卡片带两个标签', picked === 1 && tagged.tags.length === 2, JSON.stringify(tagged.tags))
  const stripe = await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('A 的细节'))
    const bar = el.querySelector('[data-mm-tagstripe]')
    if (!bar) return null
    const bg = getComputedStyle(bar).backgroundImage
    const r = bar.getBoundingClientRect()
    const cr = el.getBoundingClientRect()
    return {
      tags: bar.getAttribute('data-tags'),
      colors: [...new Set(bg.match(/rgb\([^)]+\)/g) || [])],
      w: Math.round(r.width),
      h: Math.round(r.height),
      cardH: Math.round(cr.height),
      dots: Boolean(el.querySelector('[data-mm-tagdots]')),
    }
  })
  check(
    'multi-tag shows a long stripe split into two colors',
    Boolean(stripe) && stripe.colors.length === 2 && stripe.h > stripe.cardH * 0.6 && !stripe.dots,
    JSON.stringify(stripe),
  )

  // 3) 删卡清路径
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('要删掉的卡'))
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 20, clientY: r.y + 10 }))
  })
  await sleep(400)
  await page.evaluate(() => {
    const item = [...document.querySelectorAll('div')].find((n) => n.children.length === 0 && (n.textContent || '').trim() === '删除')
    item && item.click()
  })
  await sleep(1000)
  const afterDelete = (await call('/map/read?id=' + encodeURIComponent(id))).doc
  const pathClean = (afterDelete.paths || []).every((p) => !(p.cardIds || []).includes('a2'))
  check('deleting a card cleans learning paths', pathClean, JSON.stringify(afterDelete.paths))

  // 6) 掌握度只算正文卡
  const stats = (await call('/maps')).maps.find((m) => m.id === id).stats
  check('mastery counts content cards only', stats.total === 1, JSON.stringify(stats))

  await page.screenshot({ path: join(SHOTS, '96-redesign.png') })
  console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  await browser.close()

  await call('/map/delete', { id })
  await call('/map/purge', { id })
  console.log('test map removed:', id)
  if (results.some((r) => !r)) process.exitCode = 1
}

main().catch((e) => {
  console.error('FAILED', e)
  process.exit(1)
})

