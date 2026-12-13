/**
 * DSH 运行时能力探测（宿主侧，只读）。
 *
 * 为什么探测「能力」而不是判断「版本号」：
 *   0.2.x 的插件兼容性检查是
 *     semver.satisfies(runtime, range, { includePrerelease: true })
 *   （见 @deepseek-ai/dsh-app-boot 里的 plugin-compatibility / satisfies()）。
 *   预发布版参与比较，所以 `engines.dsh: ">=0.2.1-rc.5 <0.3.0"` **会放行 0.3.0-rc.1**
 *   （0.3.0-rc.1 数值上小于 0.3.0）。版本号写错不会报错，只会让插件半残；
 *   而「某个方法在不在」不会骗人，所以这里一律只看存在性。
 *
 * 本文件只读：不改行为、不注册任何东西，只供启动日志 / GET /dsh-mindmap/api/dsh / 工具注册选路。
 */

import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 各版本都可能在的宿主服务（探测用，不要求都存在）。 */
const SERVICES = [
  'webServer',
  'llm',
  'agentDefaultModel',
  'attachments',
  'tools',
  'systemPrompt',
  'sessionTitle',
  'workspaceRegistry',
  'agents',
  'deepseekAuth',
]

/**
 * 安全取服务。
 * 0.3 起「服务访问错误」被统一（get 可能抛而不是回 undefined），
 * 所以这里一律吞掉异常返回 null——探测本身不能成为新的崩溃点。
 */
export function serviceOf(ctx, name) {
  if (!ctx || typeof ctx.get !== 'function') return null
  try {
    const value = ctx.get(name)
    return value ?? null
  } catch {
    return null
  }
}

/**
 * 运行中的 DSH 版本，纯信息用途。
 * **不要**拿它做分支判断（原因见文件头）；拿不到就返回 null。
 *
 * 为什么默认拿不到：桌面版把 DSH 的 JS 全压在 `<resources>\app.asar` 里，
 * 插件自己的 `require.resolve` 看不见这个目录树，所以 0.2.x 起一直打印 `runtime=?`。
 * 优先读 Electron 主进程给的 `process.resourcesPath`（asar 路径它自己认）；
 * 命令行版再退回 `require.resolve`。两个都不行就仍是 null——不影响任何逻辑。
 */
export function runtimeVersion() {
  const fromEnv = String(process.env.DSH_RUNTIME_VERSION || '').trim()
  if (fromEnv) return fromEnv

  const resources = process.resourcesPath
  if (typeof resources === 'string' && resources) {
    for (const file of [
      join(resources, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json'),
      join(resources, 'app.asar', 'package.json'),
    ]) {
      try {
        const version = JSON.parse(readFileSync(file, 'utf8')).version
        if (typeof version === 'string' && version) return version
      } catch {
        /* 读不到就试下一个 */
      }
    }
  }

  try {
    const require = createRequire(import.meta.url)
    const file = require.resolve('@deepseek-ai/dsh-app-boot/package.json')
    const version = JSON.parse(readFileSync(file, 'utf8')).version
    return typeof version === 'string' && version ? version : null
  } catch {
    return null
  }
}

const has = (obj, key) => typeof obj?.[key] === 'function'

/**
 * 探测一个 ctx（宿主 ctx 或 agentCtx）现在能提供什么。
 * @returns 纯数据，可直接进日志或 JSON 接口。
 */
export function probeCtx(ctx, label = 'host') {
  const services = {}
  for (const name of SERVICES) services[name] = Boolean(serviceOf(ctx, name))

  const tools = serviceOf(ctx, 'tools')
  const prompt = serviceOf(ctx, 'systemPrompt')
  const agents = serviceOf(ctx, 'agents')

  return {
    label,
    runtime: runtimeVersion(),
    services,
    tools: {
      service: Boolean(tools),
      // 两代都有：在 agentCtx 上 register = 只对这一条 Agent 可见
      register: has(tools, 'register'),
      // 两代都有（ToolsService 本身就是 ToolRegistry），单看这一条分不出代际
      registry: has(tools, 'set') || has(tools, 'get') || has(tools, 'getAll'),
      // 0.3 才有的根注册表选择：`ctx.tools.setRoot(registry)`（0.2.1 上没有）
      root: has(tools, 'setRoot'),
    },
    systemPrompt: { section: has(prompt, 'section') },
    agents: {
      service: Boolean(agents),
      create: has(agents, 'create'),
      resume: has(agents, 'resume'),
      get: has(agents, 'get'),
      createFromData: has(agents, 'createFromData'),
    },
  }
}

/** 一行说清探测结果，给启动日志用。 */
export function summarize(caps) {
  if (!caps) return '未探测'
  const t = caps.tools
  // 不要用 runtime 版本号判断代际：0.3.0-rc.1 的 tools 上 register 仍然在（实测 dsh-tools@0.3.0-rc.1）。
  // 有 setRoot 就说明走的是 0.3 的根注册表，register 记到该 Agent 的 scope 里。
  const tools = t.register
    ? t.root ? 'register+root(0.3.x)' : 'register(0.2.x)'
    : t.registry ? 'registry-only(未适配)' : t.service ? 'service-but-no-api' : 'missing'
  const prompt = caps.systemPrompt.section ? 'section' : 'missing'
  const agents = [caps.agents.create && 'create', caps.agents.resume && 'resume', caps.agents.get && 'get'].filter(Boolean).join('/') || 'missing'
  return `runtime=${caps.runtime || '?'} tools=${tools} systemPrompt=${prompt} agents=${agents}`
}
