/**
 * 外部接入适配层的验收：证明「装了听它的、没装一行联动都不跑」。
 *
 * 这是本次改动里唯一能证明门控成立的测试，别删。四个场景：
 *   ① 什么插件都没有        → 纯按宽度走；注册表为空；**没有任何观察器被挂上**
 *   ② 模拟装了 pocket(mobile) → 采用它的布局；注册表里有 dsh-pocket
 *   ③ 模拟装了 pocket(desktop) + 窄屏 → 保持桌面布局（平板显式选桌面那种情形）
 *   ④ URL 参数 ?dsh-layout=desktop + 窄屏 → URL 压过一切
 *   ⑤ ?mm-remote=off         → 整层不启动（排障开关）
 */
import { puppeteer, browserPath } from './browser.mjs'
const ORIGIN = process.env.MM_ORIGIN || process.env.DSH_ORIGIN || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084')

const results = []
const check = (name, ok, extra) => {
  results.push({ name, ok: Boolean(ok) })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

/**
 * 在页面脚本之前注入：装一个能计数的 MutationObserver，并在 body 出现时写 pocket 属性。
 * 注意 puppeteer 会把函数 toString 后丢进页面，闭包拿不到外面变量，所以参数只能走实参。
 */
function instrument(layout) {
  window.__mmObservers = []
  const Native = window.MutationObserver
  window.MutationObserver = class extends Native {
    observe(target, options) {
      try {
        window.__mmObservers.push({
          isBody: target === document.body,
          filter: options && options.attributeFilter ? options.attributeFilter.slice() : null,
          attributes: Boolean(options && options.attributes),
        })
      } catch {
        /* 忽略 */
      }
      return super.observe(target, options)
    }
  }
  if (!layout) return
  const ATTRIBUTE = 'data-dsh-pocket-layout'
  const apply = () => {
    if (!document.body) return false
    document.body.setAttribute(ATTRIBUTE, layout)
    return true
  }
  // 注入脚本是在「文档还不存在」时执行的：documentElement / body 都可能是 null，
  // 直接 observe(documentElement) 会抛错，轮询最省事
  if (!apply()) {
    const timer = setInterval(() => {
      if (apply()) clearInterval(timer)
    }, 10)
    setTimeout(() => clearInterval(timer), 5000)
  }
}

async function inspect(page) {
  return page.evaluate(() => {
    const host = document.querySelector('[data-mm-layout]')
    const bridge = window.__DSH_REMOTE__
    const pocketObservers = (window.__mmObservers || []).filter(
      (o) => o.isBody && Array.isArray(o.filter) && o.filter.includes('data-dsh-pocket-layout'),
    ).length
    return {
      layout: host ? host.getAttribute('data-mm-layout') : null,
      input: host ? host.getAttribute('data-mm-input') : null,
      hasCanvas: Boolean(host),
      adapters: bridge ? bridge.list().map((a) => a.id) : null,
      hasBridge: Boolean(bridge),
      pocketObservers,
      pocketAttr: document.body ? document.body.getAttribute('data-dsh-pocket-layout') : 'no-body',
      width: window.innerWidth,
    }
  })
}

async function open(browser, { width, height, query = '', pocket = null }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e && e.message ? e.message : e)))
  await page.setViewport({ width, height, hasTouch: width < 800, isMobile: width < 800 })
  await page.evaluateOnNewDocument(instrument, pocket)
  await page.goto(ORIGIN + '/dsh-mindmap/preview' + query, { waitUntil: 'networkidle2' })
  await page.waitForSelector('[data-mm-layout]', { timeout: 20000 })
  // 补检窗口是 120/400/1200ms，等它跑完再断言，别跟「还没探测到」混淆
  await sleep(1600)
  return { page, errors }
}

async function main() {
  const created = await api('/map/create', { title: '接入层验收-' + Date.now().toString(36) })
  const id = created.id
  const query = '?map=' + encodeURIComponent(id)

  const browser = await puppeteer.launch({
    executablePath: browserPath(),
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu'],
    defaultViewport: null,
  })

  try {
    /* ------------------------------------------------ ① 什么都没装 + 窄屏 */
    {
      const { page, errors } = await open(browser, { width: 390, height: 844, query })
      const state = await inspect(page)
      check('① 窄屏 + 无插件 → 布局仍是 mobile（自己按宽度算）', state.layout === 'mobile', JSON.stringify(state))
      check('① 注册表存在但为空', state.hasBridge && Array.isArray(state.adapters) && state.adapters.length === 0)
      check('① 没有挂任何 pocket 属性观察器（没装就不启动）', state.pocketObservers === 0, 'observers=' + state.pocketObservers)
      check('① 页面无脚本错误', errors.length === 0, errors.join(' | '))
      await page.close()
    }

    /* ------------------------------------------------ ①b 什么都没装 + 宽屏 */
    {
      const { page } = await open(browser, { width: 1280, height: 900, query })
      const state = await inspect(page)
      check('①b 宽屏 + 无插件 → 桌面布局', state.layout === 'desktop', 'width=' + state.width + ' layout=' + state.layout)
      check('①b 宽屏也不挂 pocket 观察器', state.pocketObservers === 0)
      await page.close()
    }

    /* ------------------------------------------------ ② 装了 pocket(mobile) */
    {
      const { page } = await open(browser, { width: 390, height: 844, query, pocket: 'mobile' })
      const state = await inspect(page)
      check('② 装了 pocket → 适配器被登记', Array.isArray(state.adapters) && state.adapters.includes('dsh-pocket'), JSON.stringify(state.adapters))
      check('② 采用 pocket 的布局结论（mobile）', state.layout === 'mobile', String(state.layout))
      check('② 只挂 1 个属性观察器（且只盯那一个属性）', state.pocketObservers === 1, 'observers=' + state.pocketObservers)
      await page.close()
    }

    /* ------------------------------------------------ ③ 平板：窄屏但 pocket 说走桌面 */
    {
      const { page } = await open(browser, { width: 390, height: 844, query, pocket: 'desktop' })
      const state = await inspect(page)
      check('③ 窄屏 + pocket 说 desktop → 保持桌面布局（听它的）', state.layout === 'desktop', JSON.stringify(state))
      check('③ 输入方式仍然是 touch（布局与输入正交）', state.input === 'touch', String(state.input))
      await page.close()
    }

    /* ------------------------------------------------ ④ URL 参数压过适配器 */
    {
      const { page } = await open(browser, { width: 390, height: 844, query: query + '&dsh-layout=desktop', pocket: 'mobile' })
      const state = await inspect(page)
      check('④ ?dsh-layout=desktop 压过 pocket', state.layout === 'desktop', JSON.stringify(state))
      check('④ URL 适配器也被登记', Array.isArray(state.adapters) && state.adapters.includes('url-layout-hint'), JSON.stringify(state.adapters))
      await page.close()
    }

    /* ------------------------------------------------ ⑤ 排障开关 */
    {
      const { page } = await open(browser, { width: 390, height: 844, query: query + '&mm-remote=off', pocket: 'mobile' })
      const state = await inspect(page)
      check('⑤ mm-remote=off → 整层不启动（连全局契约都不建）', !state.hasBridge || (Array.isArray(state.adapters) && state.adapters.length === 0), String(state.hasBridge) + ' ' + JSON.stringify(state.adapters))
      check('⑤ 关掉后仍按宽度走', state.layout === 'mobile', String(state.layout))
      await page.close()
    }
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
  console.error('verify-remote failed:', e)
  process.exitCode = 1
})
