/**
 * 编辑体验三项：
 *  1) 编辑卡片时打开符号面板不会退出编辑，符号能插到光标处
 *  2) 右键菜单贴边时自动往里收；滚轮缩放时自动收起
 *  3) 编辑态直接显示符号本体（不再显示 $...$），卡片下面不再有预览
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
  id, level, type: 'card', x, y, w: 260, h: 56, autoSize: true, text, tags: [],
  depth: 1, state: 'none', collapsed: false, image: null, source: null, createdBy: 'user',
})

const TITLE = '编辑体验自检'
const existing = await call('/maps')
for (const m of existing.maps || []) {
  if (m.title !== TITLE) continue
  await call('/map/delete', { id: m.id })
  await call('/map/purge', { id: m.id })
}
const created = await call('/map/create', { title: TITLE })
const id = created.id
await call('/map/save', {
  id,
  doc: {
    version: 1, id, title: TITLE, settings: {},
    cards: [mk('a', 0, '质量 $m$ 与 $F$', 0, 0), mk('b', 0, 'ABCD', 0, 160)],
    edges: [], paths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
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
await sleep(2600)

const dbl = async (cid) => {
  const r = await page.evaluate((c) => {
    const el = document.querySelector('[data-card-id="' + c + '"]')
    const b = el.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }, cid)
  await page.mouse.move(r.x, r.y)
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await sleep(60)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await sleep(700)
}
const openSymbols = async () => {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '符号')
    b && b.click()
  })
  await page.waitForFunction(() => Boolean(document.querySelector('[data-mm-symbols]')), { timeout: 4000 }).catch(() => {})
  await sleep(300)
}
const pickSymbol = async (tex) => {
  const ok = await page.evaluate((t) => {
    const panel = document.querySelector('[data-mm-symbols]')
    const cell = panel && [...panel.querySelectorAll('[data-symbol]')].find((b) => b.dataset.symbol === t)
    if (!cell) return false
    cell.click()
    return true
  }, tex)
  await sleep(600)
  return ok
}
const editorInfo = () =>
  page.evaluate(() => {
    const el = document.querySelector('[data-card-id] [data-mm-editor]') || document.querySelector('[data-mm-editor]')
    if (!el) return null
    const card = el.closest('[data-card-id]')
    return {
      source: el.getAttribute('data-source'),
      text: el.textContent,
      katex: card ? card.querySelectorAll('.katex').length : 0,
      textareas: document.querySelectorAll('[data-card-id] textarea').length,
    }
  })

/* --------------------------------------- 3) 编辑态显示符号本体 */
await dbl('a')
let info = await editorInfo()
check('双击进入编辑（contenteditable）', Boolean(info))
check('编辑态没有 textarea', info && info.textareas === 0)
check('编辑态直接画出了符号', info && info.katex === 2, 'katex=' + (info && info.katex))
check('编辑态看不到 $...$ 原文', info && !info.text.includes('$m$') && !info.text.includes('$F$'), JSON.stringify(info && info.text))
check('源码仍保留 $...$', info && info.source === '质量 $m$ 与 $F$', JSON.stringify(info && info.source))
await page.screenshot({ path: join(SHOTS, 'd1-editor-symbols.png') })

/* --------------------------------------- 1) 面板不退出编辑 + 插入光标处 */
await openSymbols()
const stillEditing = await page.evaluate(() => Boolean(document.querySelector('[data-card-id="a"] [data-mm-editor]')))
check('打开符号面板没有退出编辑', stillEditing)

const picked = await pickSymbol('\\alpha')
const afterPick = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="a"] [data-mm-editor]')
  return el ? { source: el.getAttribute('data-source'), katex: el.closest('[data-card-id]').querySelectorAll('.katex').length } : null
})
check('面板里点了 α', picked)
check('α 插进了正在编辑的卡', Boolean(afterPick) && String(afterPick.source).includes('$\\alpha$'), JSON.stringify(afterPick && afterPick.source))
check('插入后仍在这张卡的编辑态', Boolean(afterPick))
check('插入后符号数 +1', afterPick && afterPick.katex === 3, 'katex=' + (afterPick && afterPick.katex))

await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="a"] [data-mm-editor]')
  el && el.focus()
})
await page.keyboard.type('Z')
await sleep(400)
const typedAfter = await page.evaluate(() => document.querySelector('[data-card-id="a"] [data-mm-editor]').getAttribute('data-source'))
check('插入后还能接着打字', String(typedAfter).endsWith('$\\alpha$Z'), JSON.stringify(typedAfter))

await page.keyboard.press('Escape')
await sleep(1000)
const savedA = (await call('/map/read?id=' + id)).doc.cards.find((c) => c.id === 'a')
check('退出编辑后内容写进文件', String(savedA.text).includes('$\\alpha$Z'), JSON.stringify(savedA.text))

/* 光标位置：在 B 的 CD 之前插 β */
await dbl('b')
await page.keyboard.press('ArrowLeft')
await page.keyboard.press('ArrowLeft')
await sleep(200)
await openSymbols()
await pickSymbol('\\beta')
const sourceB = await page.evaluate(() => document.querySelector('[data-card-id="b"] [data-mm-editor]').getAttribute('data-source'))
check('符号插在光标处而不是末尾', sourceB === 'AB$\\beta$CD', JSON.stringify(sourceB))
await page.keyboard.press('Escape')
await sleep(900)

/* 换行与粘贴：Enter 应该是换行，不是把卡片提交掉 */
await dbl('b')
await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="b"] [data-mm-editor]')
  if (el) { el.focus(); const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r) }
})
await page.keyboard.press('Enter')
await sleep(300)
const afterEnter = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="b"] [data-mm-editor]')
  return { editing: Boolean(el), source: el && el.getAttribute('data-source') }
})
check('Enter 在卡片里是换行，不会退出编辑', Boolean(afterEnter.editing) && String(afterEnter.source).includes('\n'), JSON.stringify(afterEnter))
await page.keyboard.type('第二行')
await page.keyboard.press('Escape')
await sleep(1000)
const savedB = (await call('/map/read?id=' + id)).doc.cards.find((c) => c.id === 'b')
check('换行写回文件', String(savedB.text).includes('\n第二行'), JSON.stringify(String(savedB.text)))

/* --------------------------------------- 2) 右键菜单不出屏 + 滚轮收起 */
const menuAt = async (x, y, cardId) => {
  await page.evaluate(
    ({ x, y, cardId }) => {
      const target = cardId ? document.querySelector('[data-card-id="' + cardId + '"]') : document.querySelector('[data-canvas-background="1"]')
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: x, clientY: y }))
    },
    { x, y, cardId },
  )
  await sleep(400)
  return page.evaluate(() => {
    const menu = [...document.querySelectorAll('div')].find((n) => n.style.position === 'fixed' && n.style.zIndex === '70' && /删除|适应画布/.test(n.textContent || ''))
    if (!menu) return null
    const r = menu.getBoundingClientRect()
    return { right: r.right, bottom: r.bottom, left: r.left, top: r.top, vw: innerWidth, vh: innerHeight }
  })
}

const cardMenu = await menuAt(1430, 890, 'a')
check('卡片菜单贴右下角也在屏幕内', Boolean(cardMenu) && cardMenu.right <= cardMenu.vw && cardMenu.bottom <= cardMenu.vh, JSON.stringify(cardMenu))
await page.screenshot({ path: join(SHOTS, 'd2-menu-clamped.png') })

await page.mouse.move(700, 500)
await page.mouse.wheel({ deltaY: -240 })
await sleep(500)
const menuGone = await page.evaluate(() => ![...document.querySelectorAll('div')].some((n) => n.style.position === 'fixed' && n.style.zIndex === '70' && /删除|适应画布/.test(n.textContent || '')))
check('滚轮缩放后菜单自动收起', menuGone)

const blankMenu = await menuAt(1435, 895, null)
check('空白菜单贴边也在屏幕内', Boolean(blankMenu) && blankMenu.right <= blankMenu.vw && blankMenu.bottom <= blankMenu.vh, JSON.stringify(blankMenu))
await page.mouse.wheel({ deltaY: 200 })
await sleep(400)

/* 面板 / 菜单都关掉后，编辑态还能正常进出 */
await dbl('b')
await openSymbols()
await page.keyboard.press('Escape')
await sleep(500)
const afterEsc = await page.evaluate(() => ({ closed: !document.querySelector('[data-mm-symbols]'), editor: Boolean(document.querySelector('[data-card-id="b"] [data-mm-editor]')), sel: document.querySelectorAll('[data-mm-sel="1"]').length }))
check('Esc 关面板且焦点回到卡片', afterEsc.closed && afterEsc.editor, JSON.stringify(afterEsc))
await page.keyboard.press('Escape')
await sleep(800)


/* --------------------------------------- 4) 连续插多个符号：面板不关 */
await dbl('a')
await openSymbols()
const pickTwo = await page.evaluate(() => {
  const pick = (tex) => {
    const panel = document.querySelector('[data-mm-symbols]')
    const cell = panel && [...panel.querySelectorAll('[data-symbol]')].find((b) => b.dataset.symbol === tex)
    if (!cell) return false
    cell.click()
    return true
  }
  return pick('\\gamma') && pick('\\delta')
})
await sleep(600)
const afterTwo = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="a"] [data-mm-editor]')
  return { open: Boolean(document.querySelector('[data-mm-symbols]')), source: el ? el.getAttribute('data-source') : '' }
})
check('连续点两个符号都能插入', pickTwo && String(afterTwo.source).includes('$\\gamma$') && String(afterTwo.source).includes('$\\delta$'), JSON.stringify(afterTwo.source))
check('插完符号面板还开着', afterTwo.open)
await page.keyboard.press('Escape')
await sleep(400)
await page.keyboard.press('Escape')
await sleep(900)

/* --------------------------------------- 5) 编辑工具条的三个按钮 */
await dbl('a')
const toolbar = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => ['自适应', '固定'].includes((n.textContent || '').trim()))
  if (!btn) return null
  const r = btn.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: btn.textContent.trim() }
})
check('编辑时能看到固定/自适应按钮', Boolean(toolbar), JSON.stringify(toolbar))
if (toolbar) {
  await page.mouse.click(toolbar.x, toolbar.y)
  await sleep(1300)
  const docAuto = (await call('/map/read?id=' + id)).doc.cards.find((c) => c.id === 'a')
  check('点「自适应/固定」真的生效', Boolean(docAuto) && docAuto.autoSize === false, 'autoSize=' + (docAuto && docAuto.autoSize))
  check('点完还留在编辑态', await page.evaluate(() => Boolean(document.querySelector('[data-card-id="a"] [data-mm-editor]'))))
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((n) => ['自适应', '固定'].includes((n.textContent || '').trim()))
    btn && btn.click()
  })
  await sleep(1300)
  const back = (await call('/map/read?id=' + id)).doc.cards.find((c) => c.id === 'a')
  check('再点一次回到自适应', Boolean(back) && back.autoSize === true)
}

// 插图：选一张 png，应该变成编辑面里的图片原子
const chooserPromise = page.waitForFileChooser({ timeout: 5000 }).catch(() => null)
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').trim() === '插图')
  btn && btn.click()
})
const chooser = await chooserPromise
if (chooser) {
  await chooser.accept([join(ROOT, 'tools/fixtures/photosynthesis.png')])
  await sleep(2000)
}
const imgState = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="a"] [data-mm-editor]')
  return { img: Boolean(document.querySelector('[data-card-id="a"] [data-mm-editor] img[data-img]')), source: el ? el.getAttribute('data-source') : '' }
})
check('「插图」把图片插进卡片', Boolean(chooser) && String(imgState.source).includes('![]('), JSON.stringify({ chooser: Boolean(chooser), tail: imgState.source && imgState.source.slice(-40) }))
check('编辑面里能看见这张图', imgState.img)
await page.keyboard.press('Escape')
await sleep(900)

/* --------------------------------------- 6) 改成三级标题不再消失 */
const beforeRight = await page.evaluate(() => document.querySelectorAll('[data-card-id]').length)

await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="b"]')
  const b = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.x + 20, clientY: b.y + 12 }))
})
await sleep(400)
await page.evaluate(() => {
  const node = [...document.querySelectorAll('div')].find((n) => n.children.length === 0 && (n.textContent || '').trim() === '改为三级标题')
  node && node.click()
})
await sleep(900)
const afterLevel = await page.evaluate(() => ({
  cards: document.querySelectorAll('[data-card-id]').length,
  hasB: Boolean(document.querySelector('[data-card-id="b"]')),
  level: (() => {
    const el = document.querySelector('[data-card-id="b"] [data-mm-level]')
    return el ? el.getAttribute('data-mm-level') : null
  })(),
  styles: (() => {
    const pick = (id) => {
      const el = document.querySelector('[data-card-id="' + id + '"] > div')
      if (!el) return null
      const cs = getComputedStyle(el)
      return { bg: cs.backgroundColor, img: cs.backgroundImage.slice(0, 30), border: cs.borderTopColor }
    }
    return { h3: pick('b'), body: pick('a') }
  })(),
}))
// 标题之间互切：卡片尺寸必须一模一样（只有上方色条变）
const cardWidth = () => page.evaluate(() => {
  const r = document.querySelector('[data-card-id="b"] > div').getBoundingClientRect()
  return { w: Math.round(r.width), h: Math.round(r.height) }
})
const setLevel = async (label) => {
  await page.evaluate(() => {
    const el = document.querySelector('[data-card-id="b"]')
    const b = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.x + 20, clientY: b.y + 12 }))
  })
  await sleep(350)
  await page.evaluate((name) => {
    const node = [...document.querySelectorAll('div')].find((n) => n.children.length === 0 && (n.textContent || '').trim() === name)
    node && node.click()
  }, label)
  await sleep(800)
}
await setLevel('改为一级标题')
const sizeL1 = await cardWidth()
const barL1 = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="b"] [data-mm-levelbar]')
  return el ? Math.round(el.getBoundingClientRect().height) : 0
})
await setLevel('改为三级标题')
const sizeL3 = await cardWidth()
const barL3 = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="b"] [data-mm-levelbar]')
  return el ? Math.round(el.getBoundingClientRect().height) : 0
})
check('一级与三级标题的卡片尺寸完全一致（±1px 取整误差）', Math.abs(sizeL1.w - sizeL3.w) <= 1 && Math.abs(sizeL1.h - sizeL3.h) <= 1, JSON.stringify({ sizeL1, sizeL3 }))
check('级别只改上方色条的粗细', barL1 === 5 && barL3 === 2, JSON.stringify({ barL1, barL3 }))
const barInfo = await page.evaluate(() => {
  const el = document.querySelector('[data-card-id="b"] [data-mm-levelbar]')
  if (!el) return null
  const card = document.querySelector('[data-card-id="b"] > div').getBoundingClientRect()
  const r = el.getBoundingClientRect()
  return { height: Math.round(r.height), above: Math.round(card.top - r.bottom), color: getComputedStyle(el).backgroundColor }
})
check('三级的级别色条更细、贴在卡片上缘', Boolean(barInfo) && barInfo.height <= 2 && Math.abs(barInfo.above) <= 1, JSON.stringify(barInfo))
const docB = (await call('/map/read?id=' + id)).doc.cards.find((c) => c.id === 'b')
check('改成三级标题后卡片还在', afterLevel.hasB && afterLevel.cards === beforeRight, JSON.stringify(afterLevel))
check('三级标题就是第 3 层（不再另存 depth，旧值原样不动）', Boolean(docB) && docB.level === 3 && Number(docB.depth) === 1, JSON.stringify({ level: docB && docB.level, depth: docB && docB.depth }))
check('三级标题有自己的样式（浅底 + 细描边，跟正文卡不同）', afterLevel.level === '3' && JSON.stringify(afterLevel.styles.h3) !== JSON.stringify(afterLevel.styles.body), JSON.stringify(afterLevel))
await page.screenshot({ path: join(SHOTS, 'e3-heading-levels.png') })

console.log('errors:', errors.length ? errors.join(' | ') : '(none)')
console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
await browser.close()
await call('/map/delete', { id })
await call('/map/purge', { id })
console.log('test map removed:', id)
if (results.some((r) => !r)) process.exitCode = 1
