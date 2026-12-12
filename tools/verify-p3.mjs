/**
 * P3 自检：显示层级四档 / 分支折叠 / 遮挡自测 / 学习路径 / AI 解释。
 * 只临时建一张「P3 自检」图，跑完删掉。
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

const card = (id, level, text, x, y, extra = {}) => ({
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
  state: 'none',
  collapsed: false,
  image: null,
  source: null,
  createdBy: 'user',
  ...extra,
})

const mode = async (page) => page.evaluate(() => document.querySelectorAll('[data-card-id]').length)

const main = async () => {
  const created = await call('/map/create', { title: 'P3 自检' })
  const id = created.id
  const doc = {
    version: 1,
    id,
    title: 'P3 自检',
    view: { x: 0, y: 0, zoom: 1 },
    settings: { learnMode: 'full' },
    cards: [
      card('r', 1, '# P3 自检', 0, 0),
      card('a', 1, '# 分支 A', 460, -120),
      card('a2', 2, '## A 的细节', 920, -160),
      card('a3', 3, '### 推导', 1380, -160),
      card('ab', 0, 'A 的正文', 920, 60),
      card('b', 1, '# 分支 B', 460, 180),
      card('b1', 0, 'B 的正文', 920, 200),
      card('c', 0, '到期的旧卡', 1380, 200, { state: 'review', review: { due: Date.now() - 60000, interval: 1, ease: 2.4, reps: 1, lapses: 0 } }),
    ],
    edges: [
      { id: 'e1', from: 'r', to: 'a', kind: 'tree', label: null },
      { id: 'e2', from: 'a', to: 'a2', kind: 'tree', label: null },
      { id: 'e3', from: 'a2', to: 'a3', kind: 'tree', label: null },
      { id: 'e4', from: 'a', to: 'ab', kind: 'tree', label: null },
      { id: 'e5', from: 'r', to: 'b', kind: 'tree', label: null },
      { id: 'e6', from: 'b', to: 'b1', kind: 'tree', label: null },
      { id: 'e7', from: 'r', to: 'c', kind: 'tree', label: null },
    ],
    paths: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  const saved = await call('/map/save', { id, doc })
  check('test map seeded', saved.ok === true, id)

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

  // 空态引导 + 快捷键面板（先用只有一张根卡的状态看）
  const blank = await call('/map/create', { title: 'P3 空态' })
  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(blank.id), { waitUntil: 'load' })
  await sleep(2200)
  const emptyHint = await page.evaluate(() => document.body.innerText.includes('这张图还只有一张标题卡'))
  check('empty state hint shows', emptyHint)
  await page.evaluate(() => {
    document.activeElement && document.activeElement.blur()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true }))
  })
  await sleep(500)
  const help = await page.evaluate(() => document.body.innerText.includes('快捷键与操作'))
  check('shortcut panel opens with ?', help)
  await page.screenshot({ path: join(SHOTS, '89-help.png') })
  await call('/map/delete', { id: blank.id })
  await call('/map/purge', { id: blank.id })

  await page.goto(ORIGIN + '/dsh-mindmap/preview?map=' + encodeURIComponent(id), { waitUntil: 'load' })
  await sleep(2400)

  check('full mode shows every card', (await mode(page)) === 8, 'cards=' + (await mode(page)))

  // 显示层级：全文 → 骨架 → 脉络 → 细节（每点一次下一档）
  const clickMode = () =>
    page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((n) => (n.getAttribute('title') || '').includes('显示层级'))
      if (!btn) return false
      btn.click()
      return true
    })

  await clickMode()
  await sleep(600)
  check('skeleton keeps only level 1', (await mode(page)) === 3, 'cards=' + (await mode(page)))

  await clickMode()
  await sleep(600)
  check('outline adds level 2', (await mode(page)) === 4, 'cards=' + (await mode(page)))

  await clickMode()
  await sleep(600)
  check('deep adds level 3', (await mode(page)) === 5, 'cards=' + (await mode(page)))

  // Shift+点击退回上一档
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.getAttribute('title') || '').includes('显示层级'))
    if (!btn) return
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
  })
  await sleep(600)
  check('shift+click steps back one tier', (await mode(page)) === 4, 'cards=' + (await mode(page)))

  // 回到全文：后面的折叠 / 自测都在全文下做
  const cycleTo = async (target) => {
    for (let i = 0; i < 5; i += 1) {
      const label = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((n) => (n.getAttribute('title') || '').includes('显示层级'))
        return btn ? btn.textContent : ''
      })
      if (label.includes(target)) return true
      await clickMode()
      await sleep(500)
    }
    return false
  }
  const atFull = await cycleTo('全文')
  await sleep(500)
  check('back to full', atFull && (await mode(page)) === 8, 'cards=' + (await mode(page)))

  // 分支折叠：折叠「分支 B」（按卡片文字定位，别点到根卡）
  const collapsed = await page.evaluate(() => {
    const target = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('分支 B'))
    if (!target) return false
    const btn = target.querySelector('[data-mm-collapse]')
    if (!btn) return false
    btn.click()
    return true
  })
  await sleep(700)
  check('collapse toggle works', collapsed && (await mode(page)) === 7, 'cards=' + (await mode(page)))
  const badge = await page.evaluate(() => [...document.querySelectorAll('[data-mm-collapse][data-collapsed="1"]')].some((n) => /^\d+$/.test((n.textContent || '').trim())))
  check('collapsed card shows hidden count', badge)

  // 展开回去
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll('[data-mm-collapse][data-collapsed="1"]')]
    btns[0] && btns[0].click()
  })
  await sleep(600)

  // 只测疑问：分段控件的右段出现、只遮有疑问的卡（旧 review 也算）
  const dueBtn = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '疑问 1')
    if (!btn) return false
    btn.click()
    return true
  })
  await sleep(700)
  const maskedDue = await page.evaluate(() => [...document.querySelectorAll('[data-card-id]')].filter((n) => (n.innerText || '').includes('点击回忆')).length)
  check('review masks only doubtful cards', dueBtn && maskedDue === 1, 'masked=' + maskedDue)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim().startsWith('疑问 '))
    btn && btn.click()
  })
  await sleep(400)

  // 遮挡自测
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '自测')
    btn && btn.click()
  })
  await sleep(700)
  const masked = await page.evaluate(() => [...document.querySelectorAll('[data-card-id]')].filter((n) => (n.innerText || '').includes('点击回忆')).length)
  check('self-test masks content cards', masked === 3, 'masked=' + masked)

  await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')].find((n) => (n.innerText || '').includes('点击回忆'))
    const mask = [...el.querySelectorAll('div')].find((n) => (n.innerText || '').trim() === '点击回忆')
    mask && mask.click()
  })
  await sleep(500)
  const marks = await page.evaluate(() => ['已掌握', '有疑问'].every((t) => [...document.querySelectorAll('button')].some((n) => (n.textContent || '').trim() === t)))
  check('reveal shows two mastery buttons', marks)

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '已掌握')
    btn && btn.click()
  })
  await sleep(700)
  const progress = await page.evaluate(() => document.body.innerText.includes('自测中 2/'))
  check('mastery counter updates', progress)
  const noNextDue = await page.evaluate(() => !/下次 .+后/.test(document.body.innerText))
  check('no next-review-time hint on the card', noNextDue)

  await page.screenshot({ path: join(SHOTS, '90-selftest.png') })

  // 退出自测，开学习路径
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('自测中'))
    btn && btn.click()
  })
  await sleep(400)
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '路径')
    btn && btn.click()
  })
  await sleep(900)
  const pathBar = await page.evaluate(() => /第\s*1\/\d+\s*站|\d+\/\d+ ·/.test(document.body.innerText) || document.body.innerText.includes('从头'))
  check('learning path bar shows', pathBar)
  const next = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => (n.getAttribute('title') || '') === '下一站')
    if (!btn) return false
    btn.click()
    return true
  })
  await sleep(600)
  const stepped = await page.evaluate(() => document.body.innerText.includes('2/'))
  check('next stop advances', next && stepped)
  const ordered = await page.evaluate(() => {
    const sel = [...document.querySelectorAll('select')].find((n) => [...n.options].some((o) => o.value === 'mastery'))
    if (!sel) return ''
    sel.value = 'mastery'
    sel.dispatchEvent(new Event('change', { bubbles: true }))
    return sel.value
  })
  await sleep(500)
  check('path order can switch to mastery', ordered === 'mastery')
  await page.screenshot({ path: join(SHOTS, '91-path.png') })

  // AI 解释（真调模型）
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-card-id]')][1]
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 20, clientY: r.y + 12 }))
  })
  await sleep(500)
  const explainClicked = await page.evaluate(() => {
    const item = [...document.querySelectorAll('div')].find(
      (n) => n.children.length === 0 && (n.textContent || '').trim().startsWith('AI 解释'),
    )
    if (!item) return false
    item.click()
    return true
  })
  check('context menu opens explain', explainClicked)
  let explained = false
  for (let i = 0; i < 60; i += 1) {
    await sleep(1000)
    const state = await page.evaluate(() => {
      const keep = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '保留到导图')
      const loading = document.body.innerText.includes('Agent 正在读这张卡')
      return { keep: Boolean(keep), loading }
    })
    if (state.keep) {
      explained = true
      break
    }
    // 只有明确出现错误才提前结束
    const failed = await page.evaluate(() => /解释失败|HTTPS? \d|请求失败/.test(document.body.innerText))
    if (failed) break
  }
  check('explain shows up in the agent panel', explained)
  await page.screenshot({ path: join(SHOTS, '92-explain.png') })

  if (explained) {
    const before = await mode(page)
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '保留到导图')
      btn && btn.click()
    })
    await sleep(900)
    check('keep explanation creates card', (await mode(page)) === before + 1, before + ' → ' + (await mode(page)))
  } else {
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '删掉这条')
      btn && btn.click()
    })
  }

  // 库列表的复习进度（宿主 /maps 带 stats）
  const listed = await call('/maps')
  const entry = (listed.maps || []).find((m) => m.id === id)
  check('library exposes mastery stats', Boolean(entry && entry.stats && entry.stats.total > 0), JSON.stringify(entry && entry.stats))
  await page.evaluate(() => localStorage.removeItem('dsh-mindmap:last-open'))
  await page.goto(ORIGIN + '/dsh-mindmap/preview?reset=1', { waitUntil: 'load' })
  await sleep(1600)
  const libText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  check('library card shows review progress', /已会 \d|待复习 \d/.test(libText), libText.slice(0, 80))
  await page.screenshot({ path: join(SHOTS, '95-library.png') })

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







