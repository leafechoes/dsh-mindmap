/**
 * 手机视口验收：真浏览器 + 真触摸事件（CDP Input.dispatchTouchEvent）。
 *
 * 覆盖的正是「桌面能跑、手机上手一碰就废」的那几条：
 *   · 布局能不能塞进 390px（不横向溢出、工具条够高）
 *   · 单指拖空白是不是平移（不是框选）
 *   · 双指捏合能不能缩放
 *   · 长按能不能出菜单（菜单要变成贴底抽屉）
 *   · 点卡片能不能出操作条
 *   · 符号面板 / Agent 面板是不是铺满或抽屉化
 *   · 没装任何外部接入插件时 window.__DSH_REMOTE__ 里是空的
 *
 * 造一张自己的测试图，跑完自己删（不要碰用户数据）。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
mkdirSync(SHOTS, { recursive: true })
const ORIGIN = process.env.MM_ORIGIN || process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
const check = (name, ok, extra) => {
  results.push({ name, ok: Boolean(ok) })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

async function api(path, body) {
  const res = await fetch(ORIGIN + '/dsh-mindmap/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-mindmap': '1', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status)
  return data
}

async function main() {
  const created = await api('/map/create', { title: '移动端验收-' + Date.now().toString(36) })
  const id = created.id
  console.log('test map', id)

  // 三张卡：中间那张用来点/长按，右侧留空给平移
  const doc = created.doc
  doc.cards = [
    { id: 'c1', level: 1, type: 'card', x: 0, y: 0, w: 260, h: 60, autoSize: true, text: '# 移动端验收', tags: [], state: 'none', collapsed: false, image: null, source: null, createdBy: 'user' },
    { id: 'c2', level: 0, type: 'card', x: 0, y: 140, w: 260, h: 56, autoSize: true, text: '长按我出菜单', tags: ['concept'], state: 'none', collapsed: false, image: null, source: null, createdBy: 'user' },
    { id: 'c3', level: 0, type: 'card', x: 0, y: 260, w: 260, h: 56, autoSize: true, text: '手指拖得动吗', tags: [], state: 'none', collapsed: false, image: null, source: null, createdBy: 'user' },
  ]
  doc.edges = [
    { id: 'e1', from: 'c1', to: 'c2', kind: 'tree', label: null },
    { id: 'e2', from: 'c1', to: 'c3', kind: 'tree', label: null },
  ]
  await api('/map/save', { id, doc })

  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1', '--font-render-hinting=none'],
    defaultViewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  })

  try {
    const page = await browser.newPage()
    // 预览页在 iframe 之外，直接就是 App
    const errors = []
    page.on('pageerror', (e) => errors.push('pageerror: ' + String(e && e.message ? e.message : e)))
    page.on('console', (m) => {
      if (m.type() === 'error' && !/401|404/.test(m.text())) errors.push('console: ' + m.text())
    })

    await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'networkidle2' })
    await page.waitForSelector('[data-card-id]', { timeout: 20000 })
    await sleep(700)
    const shot = async (name) => {
      await page.screenshot({ path: join(SHOTS, 'mobile-' + name + '.png') })
    }
    await shot('01-canvas')

    /* ---------------------------------------------------------- 布局 */
    const layout = await page.evaluate(() => {
      const host = document.querySelector('[data-mm-zoom-pct]')
      const bar = document.querySelector('[data-mm-bar]')
      const buttons = bar ? [...bar.querySelectorAll('button')] : []
      const heights = buttons.map((b) => Math.round(b.getBoundingClientRect().height))
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hasBar: Boolean(bar),
        barBottom: bar ? Math.round(bar.getBoundingClientRect().bottom) : null,
        minButton: heights.length ? Math.min(...heights) : 0,
        compact: host ? host.getBoundingClientRect().width < 400 : false,
        remote: (window.__DSH_REMOTE__ && window.__DSH_REMOTE__.list().length) || 0,
        hasRemoteContract: Boolean(window.__DSH_REMOTE__),
      }
    })
    check('窄屏不横向溢出', layout.overflowX <= 0, 'overflowX=' + layout.overflowX)
    check('窄屏底部工具条存在', layout.hasBar)
    check('工具条贴底', layout.barBottom !== null && layout.barBottom >= 840, 'bottom=' + layout.barBottom)
    check('工具条按钮够高（≥36）', layout.minButton >= 36, 'min=' + layout.minButton)
    check('外部接入契约已建立但列表为空（没装 pocket）', layout.hasRemoteContract && layout.remote === 0, 'adapters=' + layout.remote)

    const cdp = await page.createCDPSession()
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })

    /* ---------------------------------------------------------- 顶栏「⋯」抽屉 */
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.getAttribute('title') === '更多操作')
      if (btn) btn.click()
    })
    await sleep(350)
    const moreSheet = await page.evaluate(() => {
      const el = document.querySelector('[data-mm-sheet]')
      if (!el) return null
      return { text: (el.textContent || '').replace(/\s+/g, ' ').slice(0, 80) }
    })
    check('顶栏「⋯」打开操作抽屉', Boolean(moreSheet) && /撤销/.test(moreSheet.text || ''), moreSheet ? moreSheet.text : 'none')
    check('抽屉里有外观/导出/历史', Boolean(moreSheet) && /外观/.test(moreSheet.text) && /导出/.test(moreSheet.text) && /历史版本/.test(moreSheet.text))
    await shot('02-more-sheet')
    // 关抽屉：点遮罩
    await touch('touchStart', [{ x: 20, y: 120, id: 1, force: 1 }])
    await touch('touchEnd', [])
    await sleep(300)
    check('点遮罩能关掉抽屉', !(await page.evaluate(() => Boolean(document.querySelector('[data-mm-sheet]')))))

    /* ---------------------------------------------------------- 单指拖空白 = 平移（不是框选） */
    // 先找一块**肯定是空白**的地方（缩放到 233% 时屏幕上到处是卡片，硬编码坐标会误判）
    const spot = await page.evaluate(() => {
      for (let y = 140; y < 780; y += 30) {
        for (let x = 20; x < 375; x += 30) {
          const el = document.elementFromPoint(x, y)
          if (el && el.dataset && el.dataset.canvasBackground) return { x, y }
        }
      }
      return null
    })
    check('画布上找得到空白区域', Boolean(spot), spot ? spot.x + ',' + spot.y : 'none')

    const panBefore = await page.evaluate(() => document.querySelector('[data-card-id]').parentElement.style.transform)
    if (spot) {
      await touch('touchStart', [{ x: spot.x, y: spot.y, id: 1, radiusX: 8, radiusY: 8, force: 1 }])
      await sleep(50)
      for (const dx of [15, 35, 60, 85, 105]) {
        await touch('touchMove', [{ x: Math.max(4, spot.x - dx), y: spot.y, id: 1, radiusX: 8, radiusY: 8, force: 1 }])
        await sleep(30)
      }
      await touch('touchEnd', [])
      await sleep(250)
    }
    const afterPan = await page.evaluate(() => ({
      transform: document.querySelector('[data-card-id]').parentElement.style.transform,
      cards: document.querySelectorAll('[data-card-id]').length,
      box: document.querySelector('[data-mm-sheet]') ? 'sheet' : 'none',
    }))
    check('单指拖空白 = 平移画布', panBefore !== afterPan.transform, panBefore + ' → ' + afterPan.transform)
    check('平移没有误建新卡（不是框选/双击）', afterPan.cards === 3, 'cards=' + afterPan.cards)
    await shot('02-panned')

    /* --------------------------------------------------- 窄屏层级角标（四档要认得出来） */
    const tierOf = () =>
      page.evaluate(() => {
        const btn = document.querySelector('[data-mm-tier]')
        if (!btn) return null
        return { tier: btn.getAttribute('data-mm-tier'), label: btn.getAttribute('data-mm-tier-label'), badge: (btn.textContent || '').trim() }
      })
    const tier0 = await tierOf()
    check('窄屏层级按钮带档位角标（全文=全）', Boolean(tier0 && tier0.tier === '4' && tier0.label === '全文' && tier0.badge === '全'), JSON.stringify(tier0))
    await page.evaluate(() => document.querySelector('[data-mm-tier]').click())
    await sleep(500)
    const tier1 = await tierOf()
    check('点一下变一级，角标跟着变', Boolean(tier1 && tier1.tier === '1' && tier1.label === '一级' && tier1.badge === '一'), JSON.stringify(tier1))
    for (let i = 0; i < 3; i += 1) {
      await page.evaluate(() => document.querySelector('[data-mm-tier]').click())
      await sleep(400)
    }
    const tierBack = await tierOf()
    check('四档循环回全文', Boolean(tierBack && tierBack.tier === '4'), JSON.stringify(tierBack))
    await shot('02b-tier-badge')

    /* ---------------------------------------------------------- 长按卡片 → 抽屉 */
    const box = await page.evaluate(() => {
      const el = document.querySelector('[data-card-id="c2"]')
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })

    await touch('touchStart', [{ x: box.x, y: box.y, id: 1, radiusX: 8, radiusY: 8, force: 1 }])
    await sleep(700)
    await touch('touchEnd', [])
    await sleep(450)
    const sheet = await page.evaluate(() => {
      const el = document.querySelector('[data-mm-sheet]')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { title: (el.textContent || '').slice(0, 40), width: Math.round(r.width), height: Math.round(r.height), viewport: window.innerWidth }
    })
    check('长按卡片弹出抽屉式菜单', Boolean(sheet), sheet ? sheet.title.replace(/\s+/g, ' ') : 'none')
    check('抽屉占满屏宽', sheet ? Math.abs(sheet.width - sheet.viewport) <= 1 : false, sheet ? sheet.width + '/' + sheet.viewport : '')
    check('长按后没有误触菜单项（卡片还是 3 张）', (await page.evaluate(() => document.querySelectorAll('[data-card-id]').length)) === 3)
    await shot('03-longpress-sheet')

    // 关掉抽屉（点遮罩）
    await touch('touchStart', [{ x: 20, y: 200, id: 1, force: 1 }])
    await touch('touchEnd', [])
    await sleep(250)

    /* ---------------------------------------------------------- 点卡片 → 操作条 */
    await touch('touchStart', [{ x: box.x, y: box.y, id: 1, force: 1 }])
    await touch('touchEnd', [])
    await sleep(300)
    const actionBar = await page.evaluate(() => {
      const bar = document.querySelector('[data-mm-actionbar]')
      if (!bar) return null
      const texts = [...bar.querySelectorAll('button')].map((b) => (b.textContent || '').trim())
      return { texts }
    })
    check('点卡片出现触摸操作条', Boolean(actionBar), actionBar ? actionBar.texts.join('/') : 'none')
    check('操作条有「改字/子卡」', Boolean(actionBar && actionBar.texts.includes('改字') && actionBar.texts.includes('子卡')))
    await shot('04-action-bar')

    /* ---------------------------------------------------------- 捏合缩放 */
    const zoomBefore = await page.evaluate(() => Number(document.querySelector('[data-mm-zoom-pct]').getAttribute('data-mm-zoom-pct')))
    await touch('touchStart', [
      { x: 150, y: 380, id: 1, radiusX: 8, radiusY: 8, force: 1 },
      { x: 240, y: 380, id: 2, radiusX: 8, radiusY: 8, force: 1 },
    ])
    await sleep(60)
    await touch('touchMove', [
      { x: 110, y: 380, id: 1, radiusX: 8, radiusY: 8, force: 1 },
      { x: 280, y: 380, id: 2, radiusX: 8, radiusY: 8, force: 1 },
    ])
    await sleep(80)
    await touch('touchMove', [
      { x: 90, y: 380, id: 1, radiusX: 8, radiusY: 8, force: 1 },
      { x: 300, y: 380, id: 2, radiusX: 8, radiusY: 8, force: 1 },
    ])
    await sleep(80)
    await touch('touchEnd', [])
    await sleep(300)
    const zoomAfter = await page.evaluate(() => Number(document.querySelector('[data-mm-zoom-pct]').getAttribute('data-mm-zoom-pct')))
    check('双指张开放大', zoomAfter > zoomBefore * 1.15, zoomBefore + '% → ' + zoomAfter + '%')
    await shot('04-pinched')

    /* ---------------------------------------------------------- 符号面板变抽屉 */
    await page.evaluate(() => {
      const bar = document.querySelector('[data-mm-bar]')
      const btn = [...bar.querySelectorAll('button')].find((b) => b.getAttribute('title') && b.getAttribute('title').includes('符号'))
      if (btn) btn.click()
    })
    await sleep(400)
    const symbolSheet = await page.evaluate(() => {
      const el = document.querySelector('[data-mm-sheet]')
      if (!el) return null
      const symbols = el.querySelectorAll('[data-symbol]').length
      const cols = el.querySelector('[style*="grid-template-columns"]')
      return { symbols, width: Math.round(el.getBoundingClientRect().width), cols: cols ? getComputedStyle(cols).gridTemplateColumns.split(' ').length : 0 }
    })
    check('符号面板在窄屏变成抽屉', Boolean(symbolSheet), symbolSheet ? symbolSheet.symbols + ' 个符号' : 'none')
    await shot('05-symbol-sheet')
    await touch('touchStart', [{ x: 20, y: 120, id: 1, force: 1 }])
    await touch('touchEnd', [])
    await sleep(250)

    /* ---------------------------------------------------------- Agent 面板铺满 */
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.getAttribute('title') && b.getAttribute('title').includes('Agent'))
      if (btn) btn.click()
    })
    await sleep(450)
    const agent = await page.evaluate(() => {
      const el = document.querySelector('[data-mm-sheet]')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { width: Math.round(r.width), viewport: window.innerWidth }
    })
    check('Agent 面板铺满窄屏', Boolean(agent) && Math.abs(agent.width - agent.viewport) <= 1, agent ? agent.width + '/' + agent.viewport : 'none')
    await shot('06-agent-panel')

    check('没有页面级错误', errors.length === 0, errors.join(' | '))
  } finally {
    await browser.close()
    // 只删自己按 id 建的那张（用户数据红线：绝不按列表批量删）
    try {
      await api('/map/delete', { id })
      await api('/map/purge', { id })
    } catch (e) {
      console.log('!! 清理测试图失败，请手动删除 ' + id + '：' + String(e && e.message ? e.message : e))
    }
  }

  const failed = results.filter((r) => !r.ok)
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed')
  if (failed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error('verify-mobile failed:', e)
  process.exitCode = 1
})
