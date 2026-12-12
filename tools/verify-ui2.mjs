/**
 * 第二轮验收：标签 / 缩放拖拽尺寸 / 撤销重做 / 多选对齐 / 导出。
 * 复用同一套预览页与真实 Host 接口。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'


const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
const DL = join(ROOT, 'tools/shots/dl')
mkdirSync(SHOTS, { recursive: true })
mkdirSync(DL, { recursive: true })
const ORIGIN = (process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const issues = []

const html =
  '<!doctype html><html><head><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0;background:#0d0d0f}*{box-sizing:border-box}</style></head>' +
  '<body><div id="root"></div><script src="/dsh-mindmap/static/preview.js"></script></body></html>'

const main = async () => {
  const created = await (
    await fetch(ORIGIN + '/dsh-mindmap/api/map/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mindmap': '1' },
      body: JSON.stringify({ title: '第二轮验收' }),
    })
  ).json()

  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    defaultViewport: { width: 1400, height: 900 },
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage()
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('401') && !m.text().includes('404')) errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))

  const client = await page.createCDPSession()
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL })

  const shot = async (n) => {
    await page.screenshot({ path: join(SHOTS, n + '.png') })
    console.log('shot', n)
  }
  const step = async (name, fn) => {
    try {
      await fn()
    } catch (e) {
      issues.push(name + ': ' + e.message)
      console.log('STEP FAILED', name, e.message)
    }
  }
  const clickByText = async (text, scope = 'button') => {
    const ok = await page.evaluate(
      (needle, sel) => {
        const nodes = [...document.querySelectorAll(sel)].filter((n) => (n.textContent || '').trim().includes(needle) && n.offsetParent !== null)
        if (!nodes.length) return false
        nodes.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)
        nodes[0].click()
        return true
      },
      text,
      scope,
    )
    if (!ok) throw new Error('找不到: ' + text)
    await sleep(450)
  }
  const cardCount = () => page.evaluate(() => document.querySelectorAll('[data-card-id]').length)

  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' })
  await page.setContent(html, { waitUntil: 'networkidle0' })
  await sleep(1500)
  await page.evaluate((id) => document.querySelector('[data-map-id="' + id + '"]').click(), created.id)
  await sleep(1500)

  // 建三张卡：双击 → 输入 → Esc
  const bg = await page.evaluate(() => {
    const r = document.querySelector('[data-canvas-background="1"]').getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height }
  })
  const makeCard = async (fx, fy, text) => {
    const px = bg.x + bg.w * fx
    const py = bg.y + bg.h * fy
    await page.mouse.move(px, py)
    await page.mouse.down({ clickCount: 1 })
    await page.mouse.up({ clickCount: 1 })
    await sleep(70)
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await sleep(500)
    await page.keyboard.type(text)
    await sleep(250)
    await page.keyboard.press('Escape')
    await sleep(350)
  }

  await step('make cards', async () => {
    await makeCard(0.34, 0.34, '第一张：概念')
    await makeCard(0.58, 0.34, '第二张：公式 $a^2+b^2=c^2$')
    await makeCard(0.34, 0.62, '第三张：例子')
    console.log('cards:', await cardCount())
    await shot('20-three-cards')
  })

  // 标签：右键菜单里已经没有这一项了，改走「编辑态左侧按钮」
  await step('tag cycle', async () => {
    const box = await page.evaluate(() => {
      const el = document.querySelectorAll('[data-card-id]')[0].getBoundingClientRect()
      return { x: el.x + el.width / 2, y: el.y + 8 }
    })
    await page.mouse.click(box.x, box.y, { button: 'right' })
    await sleep(350)
    const menuHasTag = await page.evaluate(() =>
      [...document.querySelectorAll('div')].some((n) => n.children.length === 0 && n.offsetParent !== null && (n.textContent || '').trim().startsWith('标签')),
    )
    if (menuHasTag) throw new Error('右键菜单里还留着「标签」项')
    await page.keyboard.press('Escape')
    await sleep(300)

    const c = await page.evaluate(() => {
      const r = document.querySelectorAll('[data-card-id]')[0].getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + Math.min(r.height - 6, r.height * 0.7) }
    })
    await page.mouse.move(c.x, c.y, { steps: 3 })
    await page.mouse.down({ clickCount: 1 })
    await page.mouse.up({ clickCount: 1 })
    await sleep(80)
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await sleep(700)
    const picked = await page.evaluate(() => {
      const b = document.querySelector('[data-mm-tagpick="概念"]')
      if (!b) return false
      b.click()
      return true
    })
    if (!picked) throw new Error('编辑态左侧没有标签按钮')
    await sleep(400)
    await shot('21-tag')
    await page.keyboard.press('Escape')
    await sleep(400)
    const stripe = await page.evaluate(() => {
      const el = document.querySelectorAll('[data-card-id]')[0]
      const bar = el.querySelector('[data-mm-tagstripe]')
      return bar ? bar.getAttribute('data-tags') : ''
    })
    if (stripe !== '概念') throw new Error('标签没写上去: ' + stripe)
  })

  // 撤销 / 重做
  await step('undo redo', async () => {
    const before = await cardCount()
    await page.keyboard.down('Control')
    await page.keyboard.press('z')
    await page.keyboard.up('Control')
    await sleep(400)
    const afterUndo = await shot('23-undo')
    await page.keyboard.down('Control')
    await page.keyboard.down('Shift')
    await page.keyboard.press('z')
    await page.keyboard.up('Shift')
    await page.keyboard.up('Control')
    await sleep(400)
    console.log('cards before/after undo:', before, await cardCount())
    void afterUndo
  })

  // 多选 + 对齐
  await step('multi select + align', async () => {
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('[data-card-id]')]
      const fire = (el, type) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 10, clientY: 10, button: 0 }))
      // 用画布框选更接近真实操作：从左上拖到右下
    })
    const b = await page.evaluate(() => {
      const r = document.querySelector('[data-canvas-background="1"]').getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    })
    await page.mouse.move(b.x + 10, b.y + 10)
    await page.mouse.down()
    await page.mouse.move(b.x + b.w - 10, b.y + b.h - 20, { steps: 12 })
    await page.mouse.up()
    await sleep(400)
    const selected = await page.evaluate(() => [...document.querySelectorAll('[data-card-id]')].filter((n) => n.getAttribute('data-mm-sel') === '1').length)
    console.log('selected:', selected)
    await shot('24-box-select')
    if (selected > 1) {
      const box = await page.evaluate(() => {
        const el = document.querySelectorAll('[data-card-id]')[0].getBoundingClientRect()
        return { x: el.x + el.width / 2, y: el.y + 8 }
      })
      await page.mouse.click(box.x, box.y, { button: 'right' })
      await sleep(350)
      await clickByText('水平等距', 'div')
      await sleep(500)
    }
    await shot('25-aligned')
  })

  // 导出 Markdown / SVG
  await step('export', async () => {
    await clickByText('导出')
    await sleep(300)
    await clickByText('Markdown 大纲', 'div')
    await sleep(1200)
    await clickByText('导出')
    await sleep(300)
    await clickByText('SVG 矢量图', 'div')
    await sleep(2000)
    const files = existsSync(DL) ? readdirSync(DL).map((f) => ({ f, size: statSync(join(DL, f)).size })) : []
    console.log('downloads:', JSON.stringify(files))
  })

  await shot('26-final')
  console.log('--- issues ---')
  console.log(issues.length ? issues.join('\n') : '(none)')
  console.log('--- errors ---')
  console.log(errors.length ? errors.join('\n') : '(none)')
  await browser.close()
  // 自己建的测试图自己收掉，别留在用户的导图库里
  if (created && created.id) {
    const post = (path) =>
      fetch(ORIGIN + '/dsh-mindmap/api' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-mindmap': '1' },
        body: JSON.stringify({ id: created.id }),
      }).catch(() => null)
    await post('/map/delete')
    await post('/map/purge')
    console.log('test map removed:', created.id)
  }
}

main().catch((e) => {
  console.error('FAILED', e)
  process.exit(1)
})
