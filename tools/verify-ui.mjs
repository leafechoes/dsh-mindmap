/**
 * 真实浏览器验收：用 Edge 无头加载预览页（同一套组件 + 真实 Host 接口），
 * 走一遍 P0/P1 关键路径并逐步截图，最后打印控制台错误。
 */
import { puppeteer, browserPath } from './browser.mjs'
import { mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'


const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'tools/shots')
mkdirSync(SHOTS, { recursive: true })
const ORIGIN = process.env.MM_ORIGIN || (process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const issues = []

async function main() {
  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1', '--font-render-hinting=none'],
    defaultViewport: { width: 1500, height: 940 },
  })
  const page = await browser.newPage()
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
    if (m.text().includes('[mm]')) console.log('MM |', m.text())
  })
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e && e.message ? e.message : e)))
  page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url() + ' ' + (r.failure() && r.failure().errorText)))

  const shot = async (name) => {
    await page.screenshot({ path: join(SHOTS, name + '.png') })
    console.log('shot', name)
  }
  const step = async (name, fn) => {
    try {
      await fn()
    } catch (e) {
      issues.push(name + ': ' + String(e && e.message ? e.message : e))
      console.log('STEP FAILED', name, e.message)
    }
  }
  const clickByText = async (text, scope = 'button') => {
    const ok = await page.evaluate(
      (needle, sel) => {
        const nodes = [...document.querySelectorAll(sel)].filter((n) => (n.textContent || '').trim().includes(needle) && n.offsetParent !== null)
        if (!nodes.length) return false
        // 取「最深」的那个，避免点到包着一堆子项的父容器
        nodes.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)
        nodes[0].click()
        return true
      },
      text,
      scope,
    )
    if (!ok) throw new Error('找不到按钮: ' + text)
    await sleep(500)
    return ok
  }

  // 先在宿主 origin 上打开一个 HTML 文档，再把预览文档写进去（预览页不经过鉴权）
  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.setContent(
    '<!doctype html><html><head><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0;background:#0d0d0f}*{box-sizing:border-box}</style></head>' +
      '<body><div id="root"></div><script src="/dsh-mindmap/static/preview.js"></script></body></html>',
    { waitUntil: 'networkidle0', timeout: 30000 },
  )
  await sleep(1500)
  await shot('01-library')

  const title = '验收导图 ' + new Date().toTimeString().slice(0, 5)
  await step('create map', async () => {
    await clickByText('新建导图')
    await shot('02-create-dialog')
    await page.evaluate((t) => {
      const input = document.querySelector('input[placeholder*="细胞"]')
      if (!input) throw new Error('找不到标题输入框')
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, t)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, title)
    await sleep(200)
    await clickByText('创建')
    await sleep(1800)
    await shot('03-canvas')
  })

  const bg = await page.evaluate(() => {
    const el = document.querySelector('[data-canvas-background="1"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height }
  })
  if (!bg) throw new Error('画布没渲染出来')

  // 双击空白 → 新卡 → 输入内容（含公式）
  await step('create card by double click', async () => {
    const px = bg.x + bg.w * 0.62
    const py = bg.y + bg.h * 0.5
    const probe = await page.evaluate((x, y) => {
      const el = document.elementFromPoint(x, y)
      return { tag: el && el.tagName, attrs: el ? el.getAttributeNames() : [], bg: el && el.getAttribute('data-canvas-background') }
    }, px, py)
    console.log('elementAtPoint:', JSON.stringify(probe))
    await page.mouse.move(px, py)
    await page.mouse.down({ clickCount: 1 })
    await page.mouse.up({ clickCount: 1 })
    await sleep(70)
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await sleep(600)
    const count1 = await page.evaluate(() => document.querySelectorAll('[data-card-id]').length)
    console.log('cards after dblclick:', count1)
    await page.keyboard.type('第一条内容：质能方程 $E=mc^2$')
    await sleep(400)
    await shot('04-edit-card')
    await page.keyboard.press('Escape')
    await sleep(500)
    await shot('05-committed')
  })

  // 拖拽卡片
  await step('drag card', async () => {
    const rect = await page.evaluate(() => {
      const el = document.querySelector('[data-card-id]')
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + 10 }
    })
    await page.mouse.move(rect.x, rect.y)
    await page.mouse.down()
    await page.mouse.move(rect.x + 60, rect.y + 90, { steps: 8 })
    await page.mouse.up()
    await sleep(400)
    await shot('06-dragged')
  })

  // 右键 → 改为一级标题
  await step('context menu -> heading', async () => {
    const rect = await page.evaluate(() => {
      const el = document.querySelector('[data-card-id]')
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + 8 }
    })
    await page.mouse.click(rect.x, rect.y, { button: 'right' })
    await sleep(400)
    await shot('07-context-menu')
    await clickByText('改为一级标题', 'div')
    await sleep(500)
    await shot('08-heading')
  })

  // 卡片右侧 + 拖出新子卡
  await step('link drag creates child', async () => {
    const handle = await page.evaluate(() => {
      const card = document.querySelector('[data-card-id]')
      const r = card.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    await page.mouse.move(handle.x, handle.y)
    await sleep(300)
    const plus = await page.evaluate(() => {
      const el = document.querySelector('[data-mm-link="tree"]')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    if (!plus) throw new Error('没有出现 + 手柄')
    await page.mouse.move(plus.x, plus.y)
    await sleep(200)
    const probe = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y)
      return { tag: el && el.tagName, title: el && el.getAttribute && el.getAttribute('title'), cls: el && el.className }
    }, plus)
    console.log('plus probe:', JSON.stringify(probe), 'plusRext:', JSON.stringify(plus))
    await page.mouse.down()
    await page.mouse.move(plus.x + 240, plus.y + 40, { steps: 10 })
    await page.mouse.up()
    await sleep(600)
    await page.keyboard.type('子卡片：由 + 拖出')
    await sleep(300)
    await page.keyboard.press('Escape')
    await sleep(400)
    console.log('cards after link:', await page.evaluate(() => document.querySelectorAll('[data-card-id]').length))
    await shot('09-child-created')
  })

  // 换外观
  await step('switch theme', async () => {
    await clickByText('外观')
    await sleep(300)
    await shot('10-theme-menu')
    await clickByText('暖纸', 'div')
    await sleep(600)
    await shot('11-warm-theme')
  })

  // 一键排版
  await step('auto layout', async () => {
    await clickByText('排版')
    await sleep(700)
    await shot('12-layout')
  })

  // 搜索
  await step('search', async () => {
    await page.evaluate(() => {
      const input = document.getElementById('dsh-mindmap-search')
      input.focus()
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, '质能')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await sleep(500)
    await shot('13-search')
  })

  console.log('--- issues ---')
  console.log(issues.length ? issues.join('\n') : '(none)')
  console.log('--- console errors ---')
  console.log(errors.length ? errors.join('\n') : '(none)')
  await browser.close()

  // 收尾：删掉这次创建的测试图。**只按标题精确定位这一次建的那张**，
  // 绝不按列表批量删（用户的图不可恢复，见 09 数据红线）。
  try {
    const list = await (await fetch(ORIGIN + '/dsh-mindmap/api/maps', { headers: { 'x-mindmap': '1' } })).json()
    const mine = (list.maps || []).filter((m) => m.title === title)
    for (const map of mine) {
      for (const path of ['/map/delete', '/map/purge']) {
        await fetch(ORIGIN + '/dsh-mindmap/api' + path, {
          method: 'POST',
          headers: { 'x-mindmap': '1', 'content-type': 'application/json' },
          body: JSON.stringify({ id: map.id }),
        })
      }
      console.log('cleaned test map', map.id, map.title)
    }
    if (!mine.length) console.log('(没有需要清理的测试图)')
  } catch (e) {
    console.log('cleanup skipped:', String(e && e.message ? e.message : e))
  }
}

main().catch((e) => {
  console.error('VERIFY FAILED:', e)
  process.exit(1)
})
