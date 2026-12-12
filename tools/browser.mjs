/**
 * 测试用「浏览器 + 驱动」的统一解析入口。
 *
 * 为什么有这个文件：以前 21 个 UI 脚本各自写死了两样东西——
 *   1. 驱动：createRequire('C:/Users/<某个人>/.dsh/profiles/desktop/package.json') → require('puppeteer-core')
 *   2. 浏览器：executablePath: 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
 * 换机器 / 那个人换 Windows 账户 / 卸载 Edge / profile 重装，脚本就全体报错，
 * 而且报的是 "Cannot find module" 或 "Browser was not found at the configured executablePath"，
 * 看不出到底缺什么。这里把两件事都按优先级找一遍，找不到就抛一条能照着做的错误。
 *
 * 查找顺序（驱动）
 *   ① 插件自己的 node_modules（pnpm add -D puppeteer-core 之后就走这条）
 *   ② 环境变量 DSH_PUPPETEER_PATH 指向的 package.json
 *   ③ 完整版 puppeteer（自带浏览器，此时不需要系统浏览器）
 *   ④ DSH profile 的 node_modules（~/.dsh/profiles/<名字>，自动发现，不写死用户名）
 *
 * 查找顺序（浏览器）
 *   ① 环境变量 DSH_MINDMAP_BROWSER / PUPPETEER_EXECUTABLE_PATH / CHROME_PATH
 *   ② Windows 注册表 App Paths（Edge / Chrome / Chromium / Brave）
 *   ③ 常见安装路径（含 %LOCALAPPDATA% 下的用户级安装）
 *   ④ PATH 里的 chromium / chrome / google-chrome（macOS 另查 /Applications）
 *
 * 用法：
 *   import { puppeteer, browserPath } from './browser.mjs'
 *   const browser = await puppeteer.launch({ executablePath: browserPath(), headless: 'new' })
 *
 * 自查：node tools/browser.mjs
 */
import { createRequire } from 'node:module'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, '..')
const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'
const tried = []

/* ------------------------------------------------------------------ 驱动 */

function requireFrom(baseFile, spec) {
  try {
    return createRequire(baseFile)(spec)
  } catch (e) {
    tried.push(`驱动 ${spec} @ ${baseFile}（${String(e.message).split('\n')[0]}）`)
    return null
  }
}

function dshProfilePackageFiles() {
  const out = []
  if (process.env.DSH_PUPPETEER_PATH) out.push(resolve(process.env.DSH_PUPPETEER_PATH))
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const dir = join(dshHome, 'profiles')
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name, 'package.json')
      if (existsSync(p)) out.push(p)
    }
  }
  return out
}

function loadDriver() {
  const local = join(PLUGIN_ROOT, 'package.json')
  const core = requireFrom(local, 'puppeteer-core')
  if (core) return { mod: core, kind: 'puppeteer-core', from: local }
  const full = requireFrom(local, 'puppeteer')
  if (full) return { mod: full, kind: 'puppeteer', from: local }
  for (const pkg of dshProfilePackageFiles()) {
    const c = requireFrom(pkg, 'puppeteer-core')
    if (c) return { mod: c, kind: 'puppeteer-core', from: pkg }
    const f = requireFrom(pkg, 'puppeteer')
    if (f) return { mod: f, kind: 'puppeteer', from: pkg }
  }
  throw new Error(
    '找不到 puppeteer 驱动（puppeteer-core / puppeteer）。\n' +
      '解决办法（任选一条）：\n' +
      '  · 在插件目录执行：pnpm add -D puppeteer-core\n' +
      '  · 或指定 DSH_PUPPETEER_PATH=<某个含 puppeteer-core 的 package.json>\n' +
      '已尝试：\n  ' + (tried.join('\n  ') || '（无）')
  )
}

const driver = loadDriver()

/* ---------------------------------------------------------------- 浏览器 */

function firstExisting(paths) {
  for (const p of paths) {
    if (p && existsSync(p)) return p
  }
  return null
}

function registryAppPath(exe) {
  if (!IS_WIN) return null
  const roots = ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\', 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\']
  for (const root of roots) {
    try {
      const out = execFileSync('reg', ['query', root + exe, '/ve'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'], // 键不存在时 reg 会写 stderr，这里吞掉
      })
      const m = /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(out)
      if (m) {
        const p = m[1].replace(/^"|"$/g, '').trim()
        if (existsSync(p)) return p
      }
    } catch {
      /* 键不存在是常态，不记日志 */
    }
  }
  return null
}

function windowsBrowser() {
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const pf = process.env.ProgramFiles || 'C:\\Program Files'
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  const byRegistry = [
    registryAppPath('msedge.exe'),
    registryAppPath('chrome.exe'),
    registryAppPath('chromium.exe'),
    registryAppPath('brave.exe'),
  ].find(Boolean)
  if (byRegistry) return byRegistry
  return firstExisting([
    join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'),
    join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
    join(local, 'Microsoft\\Edge\\Application\\msedge.exe'),
    join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
    join(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
    join(local, 'Google\\Chrome\\Application\\chrome.exe'),
    join(local, 'Chromium\\Application\\chrome.exe'),
    join(pf, 'Chromium\\Application\\chrome.exe'),
    join(pf, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
    join(pf86, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
  ])
}

function posixBrowser() {
  if (IS_MAC) {
    const p = firstExisting([
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ])
    if (p) return p
  }
  for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome', 'microsoft-edge', 'brave-browser']) {
    try {
      const p = execFileSync(IS_WIN ? 'where' : 'which', [name], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .split(/\r?\n/)[0]
        .trim()
      if (p && existsSync(p)) return p
    } catch {
      /* 没有就是没有 */
    }
  }
  return null
}

let cachedBrowser
/** 返回浏览器可执行文件路径；完整版 puppeteer（自带浏览器）返回 undefined。 */
export function browserPath() {
  if (cachedBrowser !== undefined) return cachedBrowser
  for (const key of ['DSH_MINDMAP_BROWSER', 'PUPPETEER_EXECUTABLE_PATH', 'CHROME_PATH', 'BROWSER_PATH']) {
    const v = process.env[key]
    if (!v) continue
    if (existsSync(v)) {
      cachedBrowser = v
      return cachedBrowser
    }
    throw new Error(`环境变量 ${key} 指向的浏览器不存在：${v}`)
  }
  const found = IS_WIN ? windowsBrowser() : posixBrowser()
  if (found) {
    cachedBrowser = found
    return cachedBrowser
  }
  if (driver.kind === 'puppeteer') {
    cachedBrowser = undefined // 自带浏览器，交给 puppeteer
    return cachedBrowser
  }
  throw new Error(
    '找到 puppeteer-core，但找不到可用的 Chromium 浏览器。\n' +
      '解决办法（任选一条）：\n' +
      '  · 设置 DSH_MINDMAP_BROWSER=<msedge.exe 或 chrome.exe 的完整路径>\n' +
      '  · 或设置 PUPPETEER_EXECUTABLE_PATH=<同上>\n' +
      '  · 或装一个 Edge / Chrome\n' +
      '已尝试：注册表 App Paths（msedge/chrome/chromium/brave）+ 常见安装路径 + PATH'
  )
}

/* -------------------------------------------- headless shell（不登记 Alt+Tab） */

/**
 * 为什么要单独用 chrome-headless-shell：
 * 用系统 Edge/Chrome 的 `--headless=new` 时，Chromium 仍然会建一个"浏览器窗口"，
 * 它打开的页面会被 Windows 登记成标签页，出现在 Alt+Tab 里（标题=页面标题）。
 * 正常 close() 会撤销登记，但脚本卡死/被杀就留下点不开的僵尸卡片，只有重启 explorer 能清。
 * chrome-headless-shell 是只有渲染内核的宿主，**没有浏览器窗口和标签栏**，
 * 从结构上就没有东西可登记 —— 这是"不再产生僵尸窗口"的正解。
 */
function headlessShellFromCache() {
  const root = process.env.PUPPETEER_CACHE_DIR || join(homedir(), '.cache', 'puppeteer')
  const base = join(root, 'chrome-headless-shell')
  if (!existsSync(base)) return null
  const exeName = IS_WIN ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'
  const isDir = (p) => {
    try {
      return statSync(p).isDirectory()
    } catch {
      return false
    }
  }
  const found = []
  for (const ver of readdirSync(base)) {
    const dir = join(base, ver)
    if (!isDir(dir)) continue
    for (const inner of readdirSync(dir)) {
      const innerDir = join(dir, inner)
      if (!isDir(innerDir)) continue
      for (const p of [
        join(innerDir, exeName),
        join(innerDir, 'chrome-headless-shell.app', 'Contents', 'MacOS', 'chrome-headless-shell'),
        join(innerDir, inner + '-win64', exeName),
      ]) {
        if (existsSync(p)) found.push({ ver, p })
      }
    }
  }
  if (!found.length) return null
  // 版本号取最高（'win64-160.0.8195.19' 这种目录名按字典序即可近似）
  found.sort((a, b) => String(b.ver).localeCompare(String(a.ver), 'en', { numeric: true }))
  return found[0].p
}

let cachedShell
/** 返回 chrome-headless-shell 路径；没有就返回 null。可用 DSH_MINDMAP_HEADLESS_SHELL 直接指定。 */
export function headlessShellPath() {
  if (cachedShell !== undefined) return cachedShell
  const explicit = process.env.DSH_MINDMAP_HEADLESS_SHELL
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`DSH_MINDMAP_HEADLESS_SHELL 指向的文件不存在：${explicit}`)
    cachedShell = explicit
    return cachedShell
  }
  cachedShell = headlessShellFromCache()
  return cachedShell
}

/** 想让某次运行强制用系统浏览器（排查用）：DSH_MINDMAP_USE_SYSTEM_BROWSER=1 */
function useSystemBrowser() {
  return process.env.DSH_MINDMAP_USE_SYSTEM_BROWSER === '1'
}

/** 把调用方传的 launch 参数改写成 headless shell 能用的形式。 */
function applyShellMode(options) {
  if (useSystemBrowser()) return options
  const shell = headlessShellPath()
  if (!shell) return options
  return { ...options, headless: 'shell', executablePath: shell }
}

let warnedSystem = false
/** 没有 headless shell 时提醒一次：这种模式会往 Alt+Tab 里登记页面。 */
function warnSystemMode() {
  if (warnedSystem || useSystemBrowser() || headlessShellPath()) return
  warnedSystem = true
  console.error(
    '[browser] 正在用系统浏览器（没装 chrome-headless-shell）。\n' +
      '  Windows 会把测试页登记进 Alt+Tab，脚本非正常退出时会留下点不开的僵尸卡片。\n' +
      '  装一次即可根治：pnpm run setup:test  （= pnpm dlx @puppeteer/browsers install chrome-headless-shell@stable）'
  )
}

/* ------------------------------------------------- 看门狗：别留下孤儿浏览器 */

const WATCHDOG_MS = Number(process.env.DSH_TEST_TIMEOUT_MS || 20 * 60 * 1000)
const live = new Set()

function killTree(browser) {
  try {
    const proc = browser.process()
    if (proc && !proc.killed) proc.kill('SIGKILL')
  } catch {
    /* 已经没了 */
  }
}

function arm(browser) {
  live.add(browser)
  const timer = setTimeout(() => {
    console.error(
      `\n[browser] 测试脚本超过 ${Math.round(WATCHDOG_MS / 60000)} 分钟没结束，强制关掉浏览器。\n` +
        '  这类卡死会把浏览器留在后台（Alt+Tab 里出现点不开的浏览器条目）。\n' +
        '  排查卡在哪一步用 DSH_TEST_TIMEOUT_MS 调小超时；清掉已有孤儿用：node tools/browser.mjs --kill-orphans'
    )
    killTree(browser)
    process.exitCode = 124
  }, WATCHDOG_MS)
  if (typeof timer.unref === 'function') timer.unref()

  const rawClose = browser.close.bind(browser)
  browser.close = async (...args) => {
    clearTimeout(timer)
    live.delete(browser)
    return rawClose(...args)
  }
  return browser
}

function shutdown() {
  for (const b of live) killTree(b)
  live.clear()
}
process.once('exit', shutdown)
process.once('SIGINT', () => {
  shutdown()
  process.exit(130)
})
process.once('SIGTERM', () => {
  shutdown()
  process.exit(143)
})

/** 便捷启动：默认参数与历史脚本一致，额外参数直接覆盖；自带看门狗与退出兜底。 */
export async function launch(options = {}) {
  const exe = browserPath()
  const merged = applyShellMode({
    headless: 'new',
    defaultViewport: { width: 1500, height: 940 },
    args: ['--no-sandbox'],
    ...options,
    ...(exe ? { executablePath: exe } : {}),
  })
  const browser = await driver.mod.launch(merged)
  return arm(browser)
}

/**
 * 脚本里现在用的是 `puppeteer.launch(...)`，所以这里把 launch 包一层：
 * ① 有 chrome-headless-shell 就强制用它（不产生 Alt+Tab 登记）+ 看门狗，
 * ② 没有就退回系统浏览器 + 看门狗。其余 API 原样转发，脚本不用改。
 */
export const puppeteer = new Proxy(driver.mod, {
  get(target, prop) {
    if (prop === 'launch') {
      return (options = {}) => {
        warnSystemMode()
        return Promise.resolve(target.launch(applyShellMode(options))).then(arm)
      }
    }
    const value = Reflect.get(target, prop, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

/** 解析结果，供排查用。 */
export function info() {
  return {
    driver: driver.kind,
    driverFrom: driver.from,
    puppeteerVersion: (() => {
      try {
        return createRequire(driver.from)('puppeteer-core/package.json').version
      } catch {
        try {
          return createRequire(driver.from)('puppeteer/package.json').version
        } catch {
          return 'unknown'
        }
      }
    })(),
    browser: (() => {
      try {
        return browserPath() || '(puppeteer 自带)'
      } catch (e) {
        return '未找到：' + String(e.message).split('\n')[0]
      }
    })(),
    mode: (() => {
      if (useSystemBrowser()) return 'system（强制）'
      try {
        return headlessShellPath() ? 'headless-shell' : 'system（未装 chrome-headless-shell）'
      } catch (e) {
        return 'system（' + String(e.message).split('\n')[0] + '）'
      }
    })(),
    headlessShell: (() => {
      try {
        return headlessShellPath()
      } catch {
        return null
      }
    })(),
  }
}

/** 装 chrome-headless-shell（幂等：已装就跳过）。换机器后跑一次即可。 */
export function installHeadlessShell() {
  let existing = null
  try {
    existing = headlessShellPath()
  } catch {
    existing = null
  }
  if (existing) {
    console.log('chrome-headless-shell 已安装，跳过：')
    console.log('  ' + existing)
    return 0
  }
  const cacheDir = process.env.PUPPETEER_CACHE_DIR || join(homedir(), '.cache', 'puppeteer')
  console.log('正在安装 chrome-headless-shell@stable（约 290MB，装到 ' + cacheDir + '）…')
  const npx = IS_WIN ? 'npx.cmd' : 'npx'
  execFileSync(npx, ['--yes', '@puppeteer/browsers', 'install', 'chrome-headless-shell@stable'], {
    stdio: 'inherit',
    windowsHide: true,
    timeout: 15 * 60 * 1000,
  })
  cachedShell = undefined
  const p = headlessShellPath()
  console.log(p ? '安装完成：' + p : '安装命令已执行，但没找到二进制；可用 DSH_MINDMAP_HEADLESS_SHELL 指定路径')
  return 0
}

/** 清掉以前跑测试留下的孤儿浏览器（只认 puppeteer 的临时 profile，绝不碰你自己的 Edge/Chrome）。 */
export function killOrphans() {
  if (!IS_WIN) {
    console.log('--kill-orphans 目前只实现了 Windows；其他平台用 ps/grep 找 puppeteer_dev_ 的进程。')
    return 0
  }
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'msedge.exe' -or $_.Name -eq 'chrome.exe' -or $_.Name -eq 'chrome-headless-shell.exe') -and $_.CommandLine -like '*puppeteer_dev_*' } | ForEach-Object { $_.ProcessId }",
  ], { encoding: 'utf8', windowsHide: true, timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] })
  const pids = out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  for (const pid of pids) {
    try {
      execFileSync('taskkill', ['/PID', pid, '/T', '/F'], { windowsHide: true, timeout: 10000, stdio: 'ignore' })
    } catch {
      /* 已经退出 */
    }
  }
  console.log(pids.length ? `已清理 ${pids.length} 个测试浏览器进程（puppeteer_dev_ profile）` : '没有发现孤儿测试浏览器')
  return pids.length
}

// node tools/browser.mjs             —— 打印当前解析结果
// node tools/browser.mjs --kill-orphans —— 清掉跑测试留下的孤儿浏览器
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--kill-orphans')) {
    killOrphans()
  } else if (process.argv.includes('--install-shell')) {
    installHeadlessShell()
  } else {
    const i = info()
    console.log('驱动 :', i.driver, 'v' + i.puppeteerVersion)
    console.log('来自 :', i.driverFrom)
    console.log('模式 :', i.mode, '（headless-shell = 不会有 Alt+Tab 登记）')
    console.log('shell:', i.headlessShell || '(未安装)')
    console.log('系统浏览器:', i.browser)
    console.log('看门狗: 单次测试最长', Math.round(WATCHDOG_MS / 60000), '分钟（DSH_TEST_TIMEOUT_MS 可改）')
    if (!i.headlessShell) {
      console.log('')
      console.log('想彻底不再产生 Alt+Tab 僵尸卡片，装一次 headless shell：')
      console.log('  pnpm run setup:test          # 等价于 node tools/browser.mjs --install-shell')
      console.log('  pnpm dlx @puppeteer/browsers install chrome-headless-shell@stable')
    }
  }
}
