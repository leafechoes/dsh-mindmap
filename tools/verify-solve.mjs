/**
 * 题解 / 解答支线 / 「出题」按钮的界面验收（**不要模型**，十几秒跑完）。
 *
 * 覆盖：
 *  1) 图例：五种类型在前、「题解」排在「易错」之前（图例顺序＝`TAG_COLORS` 键序）
 *  2) 卡片标签色条：打「题解」的卡显示色条，`data-tags="题解"`
 *  3) 标签按钮列：选中卡片后出现 6 颗按钮（五个类型 + 易错），第 5 颗是「题解」，没有「题目」；
 *     点它能把 `tags:["题解"]` 写进文件
 *  4) 连线：`type:'answer'` 的支线画出粉色胶囊「→ 解答」、箭头 marker 是 `mm-arrow-answer`
 *  5) 「出题」按钮：在「符号」右边同一行；没选中 / 不满足标签时灰着（`data-mm-quiz="0"`），
 *     选中带「公式」或「概念」的卡才亮（`=1`），Esc 清选择后又灰回去
 *
 * 不覆盖（要真模型、几十秒）：点「出题」之后的浮层与题目内容——`/quiz/start` 的上下文与契约由
 * `tools/test-solve.mjs`（纯函数）兜住，浮层的 DOM 钩子是 `[data-mm-quiz-question]` /
 * `[data-mm-quiz-answer]` / `[data-mm-quiz-figure]`。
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

const TITLE = '题解自检'
const mk = (id, level, text, x, y, tags, extra) => ({
  id, level, type: 'card', x, y, w: 300, h: 88, autoSize: true, text, tags: tags || [],
  depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user', ...(extra || {}),
})

// 上次残留按标题清掉（只删自己这一张）
const existing = await call('/maps')
for (const m of existing.maps || []) {
  if (m.title !== TITLE) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}

const created = await call('/map/create', { title: TITLE })
const id = created.id
const cards = [
  mk('kp', 2, '## 顶点式 y=a(x-h)²+k', 120, 40, ['公式']),
  mk('q1', 0, '例 3 已知抛物线顶点为 (2,3)，且过点 (0,7)，求解析式。', 560, 40, ['题解']),
  mk('a1', 0, '设 y=a(x-2)²+3，代入 (0,7) 得 a=1，所以 y=(x-2)²+3。', 1000, 40, ['题解']),
  mk('cpt', 0, '顶点式是怎么来的', 560, 230, ['概念']),
  mk('case', 0, '举个例子：y=(x-1)²+2', 560, 380, ['例子']),
  mk('plain', 0, '没有标签的卡', 560, 530, []),
]
const edges = [
  { id: 'e-tree', from: 'kp', to: 'q1', kind: 'tree', label: null },
  { id: 'e-ans', from: 'q1', to: 'a1', kind: 'branch', type: 'answer', dir: 'fwd', label: null },
  { id: 'e-tree2', from: 'kp', to: 'cpt', kind: 'tree', label: null },
]
await call('/map/save', {
  id,
  doc: {
    version: 1,
    id,
    title: TITLE,
    settings: { legendVisible: true },
    cards,
    edges,
    paths: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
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
// 视角固定成原点，卡片位置就等于文件里的坐标，点哪张卡是确定的
await page.evaluateOnNewDocument((key, value) => window.localStorage.setItem(key, value), 'dsh-mindmap:view:' + id, JSON.stringify({ x: 0, y: 0, zoom: 1 }))
await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
await sleep(2600)

const docOf = async () => (await call('/map/read?id=' + encodeURIComponent(id))).doc
const centerOf = async (selector) => {
  const r = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }, selector)
  return r
}
const clickCard = async (cid) => {
  const p = await centerOf('[data-card-id="' + cid + '"]')
  if (!p) throw new Error('找不到卡片 ' + cid)
  await page.mouse.click(p.x, p.y)
  await sleep(320)
}
const quizState = () =>
  page.evaluate(() => {
    const btn = document.querySelector('[data-mm-quiz]')
    if (!btn) return { missing: true }
    const other = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '符号')
    const b = btn.getBoundingClientRect()
    const s = other ? other.getBoundingClientRect() : null
    return {
      missing: false,
      state: btn.getAttribute('data-mm-quiz'),
      disabled: btn.disabled === true,
      label: (btn.textContent || '').trim(),
      rightOfSymbol: s ? b.left >= s.right - 1 : null,
      sameRow: s ? Math.abs(b.top + b.height / 2 - (s.top + s.height / 2)) < 4 : null,
      title: btn.getAttribute('title') || '',
    }
  })

/* 1) 图例顺序：题解在易错前面 */
const legend = await page.evaluate(() => {
  const el = document.querySelector('[data-mm-legend]')
  if (!el) return null
  const names = [...el.children].map((n) => (n.textContent || '').trim()).filter(Boolean)
  return { text: (el.textContent || '').replace(/\s+/g, ''), names }
})
check('图例渲染出来了', Boolean(legend), legend && legend.names.join('/'))
check('图例里有「题解」', Boolean(legend) && legend.text.includes('题解'), legend && legend.text)
check('题解排在易错前面', Boolean(legend) && legend.text.indexOf('题解') >= 0 && legend.text.indexOf('题解') < legend.text.indexOf('易错'), legend && legend.text)
check('图例里没有「题目」', Boolean(legend) && !legend.text.includes('题目'), legend && legend.text)

/* 2) 题解标签的色条 */
const stripe = await page.evaluate(() => {
  const card = document.querySelector('[data-card-id="q1"]')
  const el = card && card.querySelector('[data-mm-tagstripe]')
  if (!el) return { has: false }
  const bar = el.querySelector('span') || el
  const cs = getComputedStyle(bar)
  const r = el.getBoundingClientRect()
  return { has: true, tags: el.getAttribute('data-tags'), w: Math.round(r.width), bg: cs.backgroundColor, bgImage: cs.backgroundImage }
})
check('打「题解」的卡有色条', stripe.has === true, JSON.stringify({ tags: stripe.tags }))
check('色条 data-tags = 题解', stripe.tags === '题解', JSON.stringify(stripe.tags))

/* 3) 标签按钮列：6 颗，第 5 颗是题解 */
await clickCard('plain')
const picker = await page.evaluate(() => {
  const card = document.querySelector('[data-card-id="plain"]')
  const box = card && card.querySelector('[data-mm-tagpicker]')
  if (!box) return { has: false }
  const buttons = [...box.querySelectorAll('[data-mm-tagpick]')].map((b) => ({
    name: b.getAttribute('data-mm-tagpick'),
    kind: b.getAttribute('data-mm-tagkind'),
    active: b.getAttribute('data-active'),
    title: b.getAttribute('title') || '',
  }))
  return { has: true, buttons }
})
check('选中卡片后出现标签按钮列', picker.has === true, JSON.stringify(picker.buttons && picker.buttons.length))
check(
  '六个按钮：概念/公式/推导/例子/题解/易错',
  picker.has && picker.buttons.length === 6 && picker.buttons.map((b) => b.name).join(',') === '概念,公式,推导,例子,题解,易错',
  picker.has ? picker.buttons.map((b) => b.name).join(',') : 'no picker',
)
check('没有「题目」这颗按钮', picker.has && !picker.buttons.some((b) => b.name === '题目'))
const answerPick = (picker.buttons || []).find((b) => b.name === '题解')
check('题解在「类型」组里（kind=one）', Boolean(answerPick) && answerPick.kind === 'one', answerPick && answerPick.kind)
check('题解按钮的提示写「五个里只能选一个」', Boolean(answerPick) && answerPick.title.includes('五个'), answerPick && answerPick.title)
await page.screenshot({ path: join(SHOTS, 'solve1-tag-picker.png') })

// 点一下「题解」：写进文件
const pickPoint = await centerOf('[data-card-id="plain"] [data-mm-tagpick="题解"]')
await page.mouse.click(pickPoint.x, pickPoint.y)
await sleep(1200)
const savedTags = ((await docOf()).cards.find((c) => c.id === 'plain') || {}).tags || []
check('点「题解」→ 存盘后 tags=["题解"]', JSON.stringify(savedTags) === '["题解"]', JSON.stringify(savedTags))

/* 4) 解答支线的画法 */
const edgeUI = await page.evaluate(() => {
  const label = document.querySelector('[data-mm-edge-label="e-ans"]')
  const marker = document.querySelector('#mm-arrow-answer')
  if (!label) return { hasLabel: false, hasMarker: Boolean(marker) }
  const cs = getComputedStyle(label)
  return { hasLabel: true, text: (label.textContent || '').trim(), color: cs.color, hasMarker: Boolean(marker) }
})
check('解答支线有线上标注', edgeUI.hasLabel === true)
check('标注写的是「→ 解答」', edgeUI.hasLabel && edgeUI.text === '→ 解答', edgeUI.text)
check('标注是题解粉（rgb(228, 107, 176)）', edgeUI.hasLabel && edgeUI.color.replace(/\s/g, '') === 'rgb(228,107,176)', edgeUI.color)
check('箭头 marker 是 mm-arrow-answer', edgeUI.hasMarker === true)

/* 5) 出题按钮：位置 + 亮灰 */
const q0 = await quizState()
check('左下工具条里有「出题」按钮', q0.missing === false)
check('按钮文字是「出题」', q0.missing === false && q0.label === '出题', q0.label)
check('紧挨「符号」右边（同一行）', q0.rightOfSymbol === true && q0.sameRow === true, JSON.stringify({ right: q0.rightOfSymbol, row: q0.sameRow }))
check('没选中卡片时灰着', q0.state === '0' && q0.disabled === true, JSON.stringify({ state: q0.state, disabled: q0.disabled }))
check('灰着时候的提示写清原因', q0.title.includes('选中') || q0.title.includes('标签'), q0.title)

await clickCard('kp')
const q1 = await quizState()
check('选中带「公式」的卡 → 亮起', q1.state === '1' && q1.disabled === false, JSON.stringify({ state: q1.state, disabled: q1.disabled }))
check('亮起后提示变成「出一道题」', q1.title.includes('出一道题'), q1.title)

await clickCard('cpt')
const q2 = await quizState()
check('选中带「概念」的卡 → 也亮起', q2.state === '1' && q2.disabled === false, JSON.stringify({ state: q2.state, disabled: q2.disabled }))

await clickCard('case')
const q3 = await quizState()
check('选中只有「例子」的卡 → 灰着', q3.state === '0' && q3.disabled === true, JSON.stringify({ state: q3.state, disabled: q3.disabled }))

await clickCard('plain')
const q4 = await quizState()
check('选中没有标签的卡 → 灰着', q4.state === '0' && q4.disabled === true, JSON.stringify({ state: q4.state, disabled: q4.disabled }))

await page.keyboard.press('Escape')
await sleep(400)
const q5 = await quizState()
check('Esc 清掉选择 → 又灰回去', q5.state === '0' && q5.disabled === true, JSON.stringify({ state: q5.state, disabled: q5.disabled }))
await clickCard('kp')
await page.screenshot({ path: join(SHOTS, 'solve2-quiz-button.png') })

/* 6) 保存后数据结构还是题解对（客户端改动没有把 type 或答案卡的主干边搞乱） */
await sleep(1200)
const finalDoc = await docOf()
const ansEdge = (finalDoc.edges || []).find((e) => e.id === 'e-ans')
check('存盘后解答支线还在（kind=branch, type=answer）', Boolean(ansEdge) && ansEdge.kind === 'branch' && ansEdge.type === 'answer', JSON.stringify(ansEdge))
check('答案卡仍然没有主干边', !(finalDoc.edges || []).some((e) => e.kind === 'tree' && e.to === 'a1'), JSON.stringify((finalDoc.edges || []).filter((e) => e.to === 'a1')))
check('两张卡都还是「题解」', ['q1', 'a1'].every((cid) => JSON.stringify((finalDoc.cards.find((c) => c.id === cid) || {}).tags) === '["题解"]'))

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
check('页面没有 JS 报错', errors.length === 0)
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
await call('/map/delete', { id })
await call('/map/purge', { id })
console.log('test map removed:', id)
if (results.some((r) => !r)) process.exitCode = 1
