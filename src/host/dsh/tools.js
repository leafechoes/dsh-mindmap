/**
 * 把一组工具挂到「这一条 Agent」上，并把「到底挂上没有」如实报回去。
 *
 * 两代接口：
 *   0.2.x  agentCtx.get('tools').register(definition)          ← 现在的插件走这条
 *   0.3.x  register() 被移除，改成 ToolRegistry + set(agent, names)
 *          （官方升级指南 v0.2.3-alpha.2 / tool-registry-roots）← 本插件还没适配
 *
 * 为什么不在找不到 register 时静默跳过：
 *   旧写法是 `if (tools?.register) { … }`。到了 0.3.0-rc.x 上 register 没了，
 *   这个 if 会让 Agent **一个工具都没有**，而界面上一切正常、没有报错，
 *   只是 AI 一直说「我看不到导图」。所以这里把结果交回调用方，让它记一条日志。
 */

import { serviceOf } from './capability.js'

function messageOf(error) {
  return String(error?.message || error)
}

/**
 * @param agentCtx  这条 Agent 的作用域 ctx（工具只在它可见）
 * @param definitions 工具定义数组（name / description / parameters / execute …）
 * @returns {{ mode:string, installed:number, total:number, failed:string[], reason:string }}
 */
export function installAgentTools(agentCtx, definitions) {
  const list = Array.isArray(definitions) ? definitions : []
  const report = { mode: 'none', installed: 0, total: list.length, failed: [], reason: '' }

  const tools = serviceOf(agentCtx, 'tools')
  if (!tools) {
    report.reason = '这个作用域里没有 tools 服务'
    return report
  }

  if (typeof tools.register === 'function') {
    report.mode = 'register'
    for (const definition of list) {
      try {
        tools.register(definition)
        report.installed += 1
      } catch (error) {
        report.failed.push(`${definition?.name || '?'}: ${messageOf(error)}`)
      }
    }
    return report
  }

  // 0.3.x 的根注册表：认得出来，但还没接。**不要假装成功**。
  if (typeof tools.set === 'function' || typeof tools.get === 'function' || typeof tools.getAll === 'function') {
    report.mode = 'registry'
    report.reason = 'DSH 0.3 的工具注册改成了 ToolRegistry，本插件还没接上；这几个工具没装上'
    return report
  }

  report.reason = 'tools 服务上既没有 register 也没有 get/getAll'
  return report
}

/** 一行描述，给日志用。 */
export function describeReport(report) {
  if (!report) return '未注册'
  if (report.total === 0) return '没有工具要注册'
  if (report.installed === report.total) return `工具 ${report.installed}/${report.total} 已挂上（${report.mode}）`
  const tail = report.failed.length ? '：' + report.failed.slice(0, 3).join('；') : ''
  return `工具只挂上 ${report.installed}/${report.total}（${report.mode}）${report.reason ? ' — ' + report.reason : ''}${tail}`
}
