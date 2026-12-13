/**
 * 插件自更新：检查 + 执行。
 *
 * 为什么要自己写（而不是等宿主）：
 *   DSH 0.2.1 的 pluginManager 只有 install/remove/enable，**没有 update**；
 *   0.2.2 才加了 updateBundle / planGitUpdate / listVersions（见 COMPATIBILITY.md）。
 *   所以这里按能力分三档：官方 updateBundle → installBundle → 只给命令。
 *
 * 两条硬约束：
 *   1) 装完必须重启宿主。宿主代码只在 DSH 启动时加载，这里改不了；
 *      所以状态落盘到 data/update.json，重启后新实例能接着把「要重启」讲清楚。
 *   2) 0.2.2 的 updateBundle 会用 semver.gt 卡版本号：新版本必须**大于**已装版本，
 *      否则直接拒绝。所以每次发版都必须改 package.json 的 version。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serviceOf } from './dsh/capability.js'

const REPO = 'leafechoes/dsh-mindmap'
const API = 'https://api.github.com/repos/' + REPO
const RAW = 'https://raw.githubusercontent.com/' + REPO
const PKG = 'dsh-mindmap'
const CHECK_TTL = 10 * 60 * 1000
const FETCH_TIMEOUT = 9000

let cache = null
let STATE = null // 落盘状态，见 loadState()

const now = () => Date.now()

function cmp(a, b) {
  return a[0] - b[0] || a[1] - b[1]
}

/**
 * 这次运行的 DSH 属于哪条线（只认大版本.次版本）。
 * 用途是筛发布：1.1.0 支持 0.3 线，0.2 线的人不该被推上去。
 * 拿不到就返回 null —— 宁可不筛，也别拦着人家更新。
 *
 * 别再用 `registry` 来判断：`register` 两代都有，而 `registry` 的探测
 * （`has(get)` / `has(getAll)`）在 0.2.2 上也成立（那版的 ToolsService 一样有 `get`），
 * 于是 `register && !registry`、`registry && !register` 两个分支两代都不命中，
 * 函数一路落到 null = **永远不筛**。能区分两代的是 0.3 才有的根注册表 `setRoot`
 * （capability 探测里叫 `tools.root`）。
 */
export function runtimeLine(caps) {
  const tools = caps?.tools
  if (!tools) return null
  if (tools.root === true) return [0, 3]
  if (tools.register === true) return [0, 2]
  return null
}

/** 把 `engines.dsh` 这种范围粗读成上下界，只比「大版本.次版本」。 */
export function rangeAllows(range, line) {
  if (!range || !line) return true
  return String(range)
    .split('||')
    .some((part) => {
      const lower = /(?:>=|\^|~)\s*(\d+)\.(\d+)/.exec(part) || /^\s*(\d+)\.(\d+)/.exec(part)
      const upper = /<\s*(\d+)\.(\d+)/.exec(part)
      if (lower && cmp(line, [Number(lower[1]), Number(lower[2])]) < 0) return false
      if (upper && cmp(line, [Number(upper[1]), Number(upper[2])]) >= 0) return false
      return true
    })
}

async function getJson(url) {
  const res = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-mindmap' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.json()
}

/**
 * 读某个 tag 上的 package.json。
 * 走 api.github.com 的 contents 接口，而不是 raw.githubusercontent.com ——
 * 后者在某些网络环境里连不上（本机就复现过 fetch failed），而 api 是通的。
 */
async function packageAt(ref) {
  const data = await getJson(`${API}/contents/package.json?ref=${encodeURIComponent(ref)}`)
  if (!data || data.type !== 'file' || !data.content) return null
  const text = Buffer.from(String(data.content).replace(/\s+/g, ''), 'base64').toString('utf8')
  return JSON.parse(text)
}

/** 插件自己的版本（装在哪就是哪）。 */
export async function currentVersion(pkgRoot) {
  try {
    return String(JSON.parse(await readFile(join(pkgRoot, 'package.json'), 'utf8')).version || '')
  } catch {
    return ''
  }
}

/**
 * 这个插件是怎么装进来的：读 profile 的 package.json。
 * `link:` / `file:` 是本地开发或本地复制 —— 那种情况不能自助更新。
 */
export async function installInfo(profileDir) {
  const dir = profileDir || process.env.DSH_PROFILE_DIR
  if (!dir) return { spec: '', mode: 'unknown' }
  try {
    const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    const spec = String((manifest.dependencies || {})[PKG] || '')
    if (!spec) return { spec: '', mode: 'unknown' }
    if (/^(link|file):/i.test(spec)) return { spec, mode: 'local' }
    if (/^(github:|git\+|git@|https?:\/\/)/i.test(spec)) return { spec, mode: 'git' }
    return { spec, mode: 'registry' }
  } catch {
    return { spec: '', mode: 'unknown' }
  }
}

/**
 * 查最新一版：从 GitHub releases 里挑**第一个适配当前 DSH 线的**。
 * 适配是靠读那个 tag 上的 package.json 的 engines.dsh 判断的，不是靠猜。
 */
export async function checkUpdate({ pkgRoot, profileDir, caps, force } = {}) {
  if (!force && cache && now() - cache.at < CHECK_TTL) return cache.payload
  const current = await currentVersion(pkgRoot)
  const install = await installInfo(profileDir)
  const line = runtimeLine(caps)
  const base = { current, install, line: line ? line.join('.') : '', checkedAt: new Date().toISOString() }

  try {
    const releases = await getJson(`${API}/releases?per_page=10`)
    const list = (Array.isArray(releases) ? releases : []).filter((r) => r && r.tag_name && !r.draft)
    if (!list.length) return finish(base, { ok: true, latest: null, reason: '仓库还没有发布过版本' })

    for (const release of list) {
      const tag = release.tag_name
      let engines = ''
      try {
        const pkg = await packageAt(tag).catch(() => null)
        engines = pkg?.engines?.dsh || ''
      } catch {
        engines = ''
      }
      if (!rangeAllows(engines, line)) continue
      return finish(base, {
        ok: true,
        latest: {
          version: String(release.name || tag).replace(/^v/, ''),
          tag,
          notes: String(release.body || ''),
          url: String(release.html_url || ''),
          publishedAt: String(release.published_at || ''),
          engines,
        },
        hasUpdate: Boolean(current) && semverGt(String(release.name || tag).replace(/^v/, ''), current),
      })
    }
    return finish(base, { ok: true, latest: null, reason: '没有适配当前 DSH 版本的发布' })
  } catch (error) {
    return finish(base, { ok: false, latest: null, reason: '连不上 GitHub：' + String(error?.message || error) })
  }
}

function finish(base, extra) {
  const payload = { ...base, ...extra, state: STATE || { phase: 'idle' } }
  cache = { at: now(), payload }
  return payload
}

/** 极简版本比较：只用于「有没有新版本」，不参与任何安装决策。 */
export function semverGt(a, b) {
  const parse = (v) => String(v).replace(/^v/, '').split('-')[0].split('.').map((n) => Number(n) || 0)
  const [x, y] = [parse(a), parse(b)]
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] || 0) > (y[i] || 0)) return true
    if ((x[i] || 0) < (y[i] || 0)) return false
  }
  return false
}

/* ------------------------------------------------------------ 状态 */

const STATE_FILE = (dataDir) => join(dataDir, 'update.json')

export function currentState() {
  return STATE || { phase: 'idle' }
}

export async function loadState(dataDir) {
  if (STATE) return STATE
  try {
    STATE = JSON.parse(await readFile(STATE_FILE(dataDir), 'utf8'))
  } catch {
    STATE = { phase: 'idle' }
  }
  return STATE
}

async function saveState(dataDir, next) {
  STATE = { ...next, at: new Date().toISOString() }
  try {
    await mkdir(dataDir, { recursive: true })
    await writeFile(STATE_FILE(dataDir), JSON.stringify(STATE, null, 2))
  } catch {
    /* 状态落不了盘不影响更新本身 */
  }
  return STATE
}

/** 重启之后：版本已经等于装完的那个，就把「要重启」清掉。 */
export function reconcile(state, current) {
  if (!state || state.phase !== 'done') return state
  if (current && state.version && state.version === current) return { phase: 'idle' }
  return state
}

/* ------------------------------------------------------------ 执行 */

/**
 * 真正执行更新。分三档，按宿主有什么来：
 *   official  0.2.2+ 的 pluginManager.updateBundle（带版本校验、认 git 源）
 *   legacy    0.2.1 的 installBundle（同一个 pnpm 实现，换成新的 tag）
 *   manual    本地 link / file 安装，或者宿主没这服务 —— 只报原因
 */
export async function applyUpdate({ ctx, pkgRoot, profileDir, dataDir, caps, version, tag }) {
  if (STATE?.phase === 'installing') return STATE
  const install = await installInfo(profileDir)
  const current = await currentVersion(pkgRoot)
  const pm = serviceOf(ctx, 'pluginManager')

  if (install.mode === 'local') {
    return saveState(dataDir, { phase: 'failed', reason: '这是本地链接安装（link/file），不能自助更新' })
  }
  if (!pm) {
    return saveState(dataDir, { phase: 'failed', reason: '宿主没提供 pluginManager 服务' })
  }
  if (!version || !semverGt(version, current)) {
    return saveState(dataDir, { phase: 'failed', reason: `最新版本 ${version || '?'} 不比当前 ${current} 新` })
  }

  await saveState(dataDir, { phase: 'installing', version, tag, mode: typeof pm.updateBundle === 'function' ? 'official' : 'legacy' })

  // 故意不 await：装的过程可能触发插件重载，把这次 HTTP 响应打断。
  // 调用方应该立刻返回，让界面去轮询 /update/state。
  void (async () => {
    try {
      if (typeof pm.updateBundle === 'function') {
        await pm.updateBundle(PKG, version)
      } else {
        const pinned = String(install.spec).replace(/#.*$/, '') + '#' + (tag || 'v' + version)
        await pm.installBundle(pinned)
      }
      await saveState(dataDir, { phase: 'done', version, restart: true })
    } catch (error) {
      await saveState(dataDir, { phase: 'failed', version, reason: String(error?.message || error) })
    }
  })()

  return STATE
}
