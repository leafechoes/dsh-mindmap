/**
 * 把一组工具挂到「这一条 Agent」上，并把「到底挂上没有」如实报回去。
 *
 * 两代都走同一个入口：`agentCtx.get('tools').register(definition)`。
 *   0.2.x  ToolsService.register          —— 注册进调用方 scope
 *   0.3.x  ToolsService.register（仍在）+ 根注册表 setRoot
 *          —— 语义一样：注册进调用方 scope，只是 0.3 下还要有根注册表挂载着
 *   （实测 dsh-tools@0.3.0-alpha.1 与 @0.3.0-rc.1 的 ToolsService 都有 register，
 *     之前的交接文档写「0.3 移除了 register」是错的；只有 get/getAll 时才走下面的兜底）
 *
 * 为什么不在找不到 register 时静默跳过：
 *   旧写法是 `if (tools?.register) { … }`。真到了只剩 get/getAll 的宿主上，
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

  // 只剩 get/getAll（没有 register）的宿主：认得出来，但接不上。**不要假装成功**。
  if (typeof tools.set === 'function' || typeof tools.get === 'function' || typeof tools.getAll === 'function') {
    report.mode = 'registry'
    report.reason = '这个宿主的 tools 服务上没有 register（只剩 get/getAll），本插件接不上；这几个工具没装上'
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
