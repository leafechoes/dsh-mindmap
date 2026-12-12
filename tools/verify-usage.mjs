/**
 * 顶栏「本导图 AI 用量」的界面验收（不需要模型）。
 *
 * 为什么要有这一条：这个标签只在桌面顶栏出现、0 也要显示、过了 100 万才标红、
 * 到线**只自动弹一次**，而且弹出来的两个按钮一个有服务端写入（`warnedAt`）、
 * 一个会清会话绑定（`restart`）——全是行为，只能真页面测。
 *
 * 覆盖：
 *  1) 标签在「图例」左边、同一行
 *  2) 没用过 AI 也显示 `AI 0`（`data-mm-usage="empty"`，灰色）
 *  3) 点开小面板：明细、`data-mm-usage-open="1"`、按钮「知道了」
 *  4) 没到线时关掉**不写** `warnedAt`（不然将来那次提示会被吃掉）
 *  5) 账本过线（直接写 usage.json）：标红、写「超上限」、自动弹面板、出现「归档这段会话 / 继续用」
 *  6) 点「继续用」→ 写 `warnedAt`，再开页面**不再自动弹**（标签仍红，手动点还能开）
 *  7) 点「归档这段会话」→ 写 `warnedAt` + 画布飘一句「已归档」
 *
 * 说明：第 5 步直接改测试图自己的 `data/maps/<id>/mindmap/usage.json`
 * （没有「伪造账本」的接口；只动这张自己建的测试图，结尾连图一起删）。
 *
 * 不覆盖：真跑一轮对话后账本有没有涨（要真模型，见 08 §1.2）。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(ROOT, 'tools/shots'), { recursive: true })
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

const TITLE = '用量标签自检'
const base = { level: 0, type: 'card', x: 0, y: 0, w: 260, h: 60, autoSize: true, tags: [], state: 'none', collapsed: false, image: null, createdBy: 'user' }

/*
 * 这个脚本测的是**新宿主**的路由。旧 build（改了代码但没重载插件）会把这些接口回 405，
 * 而客户端会把「拿不到用量」静默吞掉、永远显示 AI 0——那样跑出来的结果毫无意义，还可能误报成功。
 * 所以先探一条：405 就直接退，退出码 2（不算失败，是「环境没准备好」）。
 */
{
  const probe = await fetch(API + '/agent/usage?id=probe', { headers: H }).catch(() => null)
  if (!probe) {
    console.error('SKIP：连不上 ' + ORIGIN + '（DSH 没开？端口不对？先设 DSH_PORT / DSH_ORIGIN）。')
    process.exit(2)
  }
  if (probe.status === 405) {
    console.error('SKIP：这个宿主还是旧 build（GET /agent/usage 回 405）——界面是新的、接口没有。')
    console.error('      先重载插件（plugin_manager set_plugin disable → enable），判据见交接文档 02 §4.1。')
    process.exit(2)
  }
}

for (const m of (await call('/maps')).maps || []) {
  if (m.title !== TITLE) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}
const created = await call('/map/create', { title: TITLE })
const id = created.id
await call('/map/save', {
  id,
  doc: {
    version: 1,
    id,
    title: TITLE,
    settings: { legendVisible: true },
    cards: [{ ...base, id: 'h', level: 1, text: '# 用量自检' }, { ...base, id: 'c', text: '随便一张卡', x: 320, y: 0 }],
    edges: [{ id: 'e1', from: 'h', to: 'c', kind: 'tree', label: null }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
})

const LEDGER_DIR = join(ROOT, 'data', 'maps', id, 'mindmap')
const LEDGER = join(LEDGER_DIR, 'usage.json')
const writeLedger = (data) => {
  mkdirSync(LEDGER_DIR, { recursive: true })
  writeFileSync(LEDGER, JSON.stringify(data, null, 2), 'utf8')
}
const clearLedger = () => rmSync(LEDGER, { force: true })
const readLedger = () => {
  try {
    return JSON.parse(readFileSync(LEDGER, 'utf8'))
  } catch {
    return null
  }
}

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { width: 1500, height: 940 },
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))

const open = async () => {
  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2600)
}

/** 顶栏那块的现状。 */
const state = () =>
  page.evaluate(() => {
    const chip = document.querySelector('[data-mm-usage]')
    // 「图例」是那颗开关按钮（`[data-mm-legend]` 是打开后的图例条本身，两回事）
    const legendBtn = document.querySelector('[title="显示/隐藏标签图例"]')
    const legend = document.querySelector('[data-mm-legend]')
    const panel = document.querySelector('[data-mm-usage-panel]')
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), cy: Math.round(r.top + r.height / 2) }
    }
    const buttons = panel ? [...panel.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) : []
    return {
      chip: Boolean(chip),
      text: chip ? (chip.textContent || '').trim() : '',
      kind: chip ? chip.getAttribute('data-mm-usage') : '',
      open: chip ? chip.getAttribute('data-mm-usage-open') : '',
      chipRect: rect(chip),
      legendBtnRect: rect(legendBtn),
      legendRect: rect(legend),
      panel: Boolean(panel),
      panelText: panel ? (panel.textContent || '').trim() : '',
      buttons,
      flash: (document.querySelector('[data-mm-flash]') || {}).textContent || '',
    }
  })

const clickByText = async (selector, text) =>
  page.evaluate(
    (sel, want) => {
      const hit = [...document.querySelectorAll(sel)].find((el) => (el.textContent || '').trim() === want)
      if (!hit) return false
      hit.click()
      return true
    },
    selector,
    text,
  )

/* ---------------------------------------------------- 1/2. 标签就在那 */

await open()
const s0 = await state()
check('页面打开没报错', errors.length === 0, errors.join(' | '))
check('顶栏有用量标签', s0.chip === true)
check('没用过 AI 也显示 AI 0', s0.text === 'AI 0', JSON.stringify(s0.text))
check('空账本用灰色档（data-mm-usage=empty）', s0.kind === 'empty', s0.kind)
check('图例开关按钮也在', Boolean(s0.legendBtnRect))
check(
  '标签在「图例」按钮左边',
  Boolean(s0.chipRect && s0.legendBtnRect) && s0.chipRect.right <= s0.legendBtnRect.left + 2,
  JSON.stringify([s0.chipRect, s0.legendBtnRect]),
)
check(
  '标签和图例在同一行',
  Boolean(s0.chipRect && s0.legendBtnRect) && Math.abs(s0.chipRect.cy - s0.legendBtnRect.cy) <= 8,
  JSON.stringify([s0.chipRect && s0.chipRect.cy, s0.legendBtnRect && s0.legendBtnRect.cy]),
)
check('图例打开时图例条也在同一行', Boolean(s0.legendRect) && Math.abs(s0.chipRect.cy - s0.legendRect.cy) <= 8, JSON.stringify(s0.legendRect))
check('一开始面板是收起的', s0.panel === false && s0.open === '0', s0.open)

/* ---------------------------------------------------- 3/4. 点开看一眼 */

await page.click('[data-mm-usage]')
await sleep(400)
const s1 = await state()
check('点标签打开面板', s1.panel === true && s1.open === '1', s1.open)
check('面板标题是「本导图 AI 用量」', s1.panelText.includes('本导图 AI 用量'), s1.panelText.slice(0, 40))
check('面板写着 0 token / 0 次请求', s1.panelText.includes('0 token') && s1.panelText.includes('0 次请求'), s1.panelText.slice(0, 80))
check('没到线时按钮是「知道了」', s1.buttons.includes('知道了'), s1.buttons.join('/'))
check('没到线时不出现「归档这段会话」', !s1.buttons.includes('归档这段会话'), s1.buttons.join('/'))

await clickByText('[data-mm-usage-panel] button', '知道了')
await sleep(500)
const s2 = await state()
check('点「知道了」收起面板', s2.panel === false && s2.open === '0', s2.open)
check('没到线时关掉面板不写 warnedAt', !readLedger() || !readLedger().warnedAt, JSON.stringify(readLedger()))

/* ---------------------------------------------------- 5. 过线 */

writeLedger({ input: 900000, output: 200000, cached: 0, turns: 12, updatedAt: new Date().toISOString(), warnedAt: '' })
await open()
const s3 = await state()
check('过线后标红（data-mm-usage=warn）', s3.kind === 'warn', s3.kind)
check('过线后标签写「超上限」', s3.text.includes('超上限') && s3.text.includes('1.10M'), s3.text)
check('过线自动弹一次面板', s3.panel === true && s3.open === '1', s3.open)
check('面板里两个按钮都在', s3.buttons.includes('归档这段会话') && s3.buttons.includes('继续用'), s3.buttons.join('/'))
check('面板写清了多少 token / 多少次请求', s3.panelText.includes('1,100,000') && s3.panelText.includes('12 次请求'), s3.panelText.slice(0, 90))
check('面板说明归档会换新会话、导图不动', s3.panelText.includes('导图'), s3.panelText.slice(-80))

/* ---------------------------------------------------- 6. 继续用 */

await clickByText('[data-mm-usage-panel] button', '继续用')
await sleep(700)
const s4 = await state()
check('点「继续用」收起面板', s4.panel === false, String(s4.panel))
check('「继续用」写下 warnedAt', Boolean(readLedger() && readLedger().warnedAt), JSON.stringify(readLedger() && readLedger().warnedAt))
check('用量数字没被动过', readLedger() && readLedger().input === 900000 && readLedger().output === 200000, JSON.stringify(readLedger()))

await open()
const s5 = await state()
check('再开页面不再自动弹（只弹一次）', s5.panel === false && s5.open === '0', s5.open)
check('标签仍然标红', s5.kind === 'warn' && s5.text.includes('超上限'), s5.text)
await page.click('[data-mm-usage]')
await sleep(400)
const s6 = await state()
check('手动点还能打开面板', s6.panel === true && s6.open === '1', s6.open)
await page.click('[data-mm-usage]')
await sleep(300)
const s7 = await state()
check('再点一下收起（标签是开关）', s7.panel === false, String(s7.panel))

/* ---------------------------------------------------- 7. 归档这段会话 */

writeLedger({ input: 900000, output: 200000, cached: 0, turns: 12, updatedAt: new Date().toISOString(), warnedAt: '' })
await open()
const s8 = await state()
check('重置账本后又自动弹（还没点过）', s8.panel === true && s8.open === '1', s8.open)
await clickByText('[data-mm-usage-panel] button', '归档这段会话')
await sleep(900)
const s9 = await state()
check('点「归档这段会话」收起面板', s9.panel === false, String(s9.panel))
check('归档也写下 warnedAt', Boolean(readLedger() && readLedger().warnedAt), JSON.stringify(readLedger() && readLedger().warnedAt))
check('画布上飘一句「已归档」', s9.flash.includes('已归档'), JSON.stringify(s9.flash))
const session = await call('/agent/session?id=' + id)
check('会话绑定清空了（下一次是新会话）', (session.sessionId || '') === '' && Number(session.turns || 0) === 0, JSON.stringify(session))

await page.screenshot({ path: join(ROOT, 'tools/shots', 'u2-usage.png') })

await browser.close()
clearLedger()
await call('/map/delete', { id })
await call('/map/purge', { id })

const failed = results.filter((r) => !r).length
console.log('\n' + (results.length - failed) + '/' + results.length + ' passed')
if (failed) process.exitCode = 1
