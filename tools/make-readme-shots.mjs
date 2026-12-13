/**
 * 生成 README 用的截图（docs/images/）。
 *
 * 先起 tools/preview-static.mjs（只读、用 templates/welcome 的示例图），
 * 再用无头 Edge 在 1600×1000 下截两张：图库 + 画布。
 *
 *   node tools/make-readme-shots.mjs
 *
 * 截图里只能是示例图（templates/welcome），不要拿自己的学习资料当素材。
 */
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { browserPath, puppeteer } from './browser.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'docs/images')
const PORT = Number(process.env.PORT || 6510)
const ORIGIN = `http://127.0.0.1:${PORT}`
const VIEW = { width: 1600, height: 1000 }

await mkdir(OUT, { recursive: true })

const server = spawn(process.execPath, [join(ROOT, 'tools/preview-static.mjs')], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const ready = new Promise((ok, fail) => {
  server.stdout.on('data', (buf) => {
    if (String(buf).includes('preview server')) ok()
  })
  server.on('exit', (code) => fail(new Error('preview server exited: ' + code)))
})
await ready

const browser = await puppeteer.launch({
  executablePath: browserPath(),
  headless: 'new',
  defaultViewport: { ...VIEW, deviceScaleFactor: 1 },
  args: ['--no-sandbox'],
})

/** 画布视角：把世界坐标 (cx, cy) 放到屏幕中心。 */
const viewOf = (zoom, cx, cy) => ({
  x: VIEW.width / 2 - cx * zoom,
  y: VIEW.height / 2 - cy * zoom,
  zoom,
})

async function shot(name, { reset = false, zoom, cx, cy } = {}) {
  const page = await browser.newPage()
  if (zoom) {
    const view = viewOf(zoom, cx, cy)
    await page.evaluateOnNewDocument((v) => {
      window.localStorage.setItem('dsh-mindmap:view:mm_welcome01', JSON.stringify(v))
    }, view)
  }
  const query = reset ? '?reset=1' : '?map=mm_welcome01'
  await page.goto(ORIGIN + '/dsh-mindmap/preview' + query, { waitUntil: 'load' })
  await sleep(2600)
  const cards = await page.evaluate(() => document.querySelectorAll('[data-card-id]').length)
  await page.screenshot({ path: join(OUT, name + '.png') })
  console.log(`${name}.png  cards=${cards}`)
  await page.close()
}

try {
  await shot('library', { reset: true })
  await shot('canvas', { zoom: 0.5, cx: 1900, cy: 2600 })
} finally {
  await browser.close()
  server.kill()
}
