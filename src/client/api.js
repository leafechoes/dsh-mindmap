/** 与宿主通信。 */
const BASE = '/dsh-mindmap/api'

async function request(path, body) {
  const init = { method: body === undefined ? 'GET' : 'POST', headers: { 'x-mindmap': '1' } }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const res = await fetch(BASE + path, init)
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { error: text }
  }
  if (!res.ok) {
    const error = new Error((data && data.error) || '请求失败 ' + res.status)
    error.status = res.status
    error.missing = Boolean(data && data.missing)
    throw error
  }
  return data
}

export const listMaps = () => request('/maps')
// 更新：check 读宿主缓存（10 分钟），force=1 才真的再打一次 GitHub
export const checkUpdate = (force) => request('/update/check' + (force ? '?force=1' : ''))
export const applyUpdate = (version, tag) => request('/update/apply', { version, tag })
export const updateState = () => request('/update/state')
export const createMap = (title, folderId) => request('/map/create', { title, folderId })
export const renameMap = (id, title, folderId) => request('/map/rename', { id, title, folderId })
export const moveMap = (id, folderId) => request('/map/move', { id, folderId })
// 文件夹（index.json v2）：可嵌套；删除 = 解散（里面的图和子文件夹上移，不删图）
export const createFolder = (name, parentId) => request('/folder/create', { name, parentId })
export const renameFolder = (id, name) => request('/folder/rename', { id, name })
export const deleteFolder = (id) => request('/folder/delete', { id })
export const moveFolder = (id, parentId) => request('/folder/move', { id, parentId })
export const copyMap = (id) => request('/map/copy', { id })
export const deleteMap = (id) => request('/map/delete', { id })
export const restoreMap = (id) => request('/map/restore', { id })
export const purgeMap = (id) => request('/map/purge', { id })
export const readMap = (id) => request('/map/read?id=' + encodeURIComponent(id))
export const saveMap = (id, doc) => request('/map/save', { id, doc })
export const uploadAsset = (id, name, data) => request('/asset', { id, name, data })
export const listMaterials = (id) => request('/material/list?id=' + encodeURIComponent(id))
export const importMaterial = (id, name, data) => request('/material/import', { id, name, data })
export const removeMaterial = (id, materialId) => request('/material/remove', { id, materialId })
// 模型与思考等级：目录现读宿主 llm 服务（和 DSH 自己的模型选择器同源），选择按图存
export const getModelChoice = (id) => request('/model/config?id=' + encodeURIComponent(id))
export const setModelChoice = (id, choice) => request('/model/config', { id, choice })
// materialId：只参考这一份材料生成（材料页每份材料一个按钮）；不传是老的「全部材料」路径
export const runAgent = (id, instruction, materialId) => request('/agent/run', { id, instruction, ...(materialId ? { materialId } : null) })
export const agentStatus = (id) => request('/agent/status?id=' + encodeURIComponent(id))
// focus = 用户当前选中的卡片 id；images = 已经栅格好的图（AI 自绘的 SVG 转成的 PNG）
// 不带 focus 的话「这张卡」它只能猜；不转图的话图解卡它只能读图注
export const agentChat = (id, message, focus, images) =>
  request('/agent/chat', {
    id,
    message,
    ...(focus && focus.length ? { focus } : null),
    ...(images && images.length ? { images } : null),
  })
// 等回复时问「它现在在干嘛」；stop 是真的 cancel（取消后 agentChat 会带着已写出的部分回来）
export const agentProgress = (id) => request('/agent/progress?id=' + encodeURIComponent(id))
export const agentStop = (id) => request('/agent/stop', { id })
export const agentExplain = (id, cardId, extra) => request('/agent/explain', { id, cardId, ...(extra || {}) })
// AI 学习模式：讲到第几站（「懂了/有疑问」不在这里，那是卡片自己的 state）
export const learnGet = (id, key) => request('/learn/get?id=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key))
export const learnSet = (id, key, ids, index, at) => request('/learn/set', { id, key, ids, index, at })
// 整图体检：只出问题清单，不改图
export const auditStart = (id) => request('/audit/start', { id })
export const auditStatus = (id) => request('/audit/status?id=' + encodeURIComponent(id))
export const auditStop = (id) => request('/audit/stop', { id })
// 出题：拿选中的公式 / 概念卡出一道题；「收进导图」落成一对题解卡
export const quizStart = (id, cardId) => request('/quiz/start', { id, cardId })
export const quizKeep = (id, payload) => request('/quiz/keep', { id, ...(payload || {}) })
export const agentKeepExplain = (id, messageId) => request('/agent/keep-explain', { id, messageId })
export const agentClearNote = (id, cardId) => request('/agent/clear-note', { id, cardId })
export const agentForgetExplain = (id, messageId) => request('/agent/forget-explain', { id, messageId })
export const agentSession = (id) => request('/agent/session?id=' + encodeURIComponent(id))
// 本导图的 AI 用量（顶栏那个 token 标签用）
export const agentUsage = (id) => request('/agent/usage?id=' + encodeURIComponent(id))
// 超上限提示点「继续用」→ 以后不再弹；点「归档这段会话」→ 下次对话从新会话开始
export const agentUsageAck = (id) => request('/agent/usage/ack', { id })
export const agentSessionRestart = (id) => request('/agent/session/restart', { id })
export const agentHistory = (id) => request('/agent/history?id=' + encodeURIComponent(id))
export const agentHistoryBefore = (id, beforeId, limit) =>
  request(
    '/agent/history-before?id=' +
      encodeURIComponent(id) +
      '&beforeId=' +
      encodeURIComponent(beforeId || '') +
      '&limit=' +
      (limit || 60),
  )
export const listBackups = (id) => request('/map/backups?id=' + encodeURIComponent(id))
export const restoreBackup = (id, name) => request('/map/restore-backup', { id, name })

// 绘图板：草稿是跨导图的草稿箱，自制模版也是全局的（不绑某一张图）
export const listDrawDrafts = () => request('/draw/drafts')
export const listDrawTemplates = () => request('/draw/templates')
export const saveDrawDraft = (payload) => request('/draw/draft/save', payload)
export const removeDrawDraft = (id) => request('/draw/draft/remove', { id })
export const saveDrawTemplate = (payload) => request('/draw/template/save', payload)
export const removeDrawTemplate = (id) => request('/draw/template/remove', { id })

