/** 材料 + 与这张图的专属 Agent 对话。 */
const React = require('react')
const h = React.createElement

import { listMaterials, importMaterial, removeMaterial, runAgent, agentStatus, agentChat, agentProgress, agentStop, agentHistory, agentHistoryBefore, agentSession } from './api.js'
import { Icon, ToolButton } from './ui.js'
import { useEnv } from './env/index.js'
import { figureForModel } from './raster.js'

const PANEL = '#16171c'
const BORDER = 'rgba(127,127,140,.28)'
const TEXT = '#e8e9ee'
const MUTED = '#8b90a0'
/** 桌面侧栏宽度。画布要按这个值往左让（Editor → Canvas 的 agentInset），改一处就够。 */
export const AGENT_PANEL_WIDTH = 420

// 能导入的格式：**和 host/parse.js 的 MATERIAL_EXTS 保持一致**（那边是唯一的事实来源）。
// 不一致会出现"选择框能选、导进来报错"或者反过来。
const MATERIAL_EXTS = ['.md', '.markdown', '.txt', '.docx', '.doc', '.pptx', '.ppt', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov', '.webm']
const MATERIAL_ACCEPT = MATERIAL_EXTS.join(',')
const MATERIAL_LABEL = 'md / txt / Word / PPT / PDF / 图片 / 视频'

const KIND_LABEL = {
  md: 'Markdown',
  markdown: 'Markdown',
  txt: '文本',
  docx: 'Word',
  doc: 'Word',
  pptx: 'PPT',
  ppt: 'PPT',
  pdf: 'PDF',
  image: '图片',
  video: '视频',
}

function fmtSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '')
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/** 一句话说清「它现在在干嘛」，外加已经等了多久（不显示秒数时用户分不清卡死还是慢）。 */
function progressText(data) {
  if (data && data.stopped) return '正在停止…'
  const seconds = Math.max(0, Math.round((Number(data && data.elapsedMs) || 0) / 1000))
  const label = (data && data.label) || '正在回复…'
  return seconds >= 2 ? label + ' ' + seconds + ' 秒' : label
}

export default function AgentPanel({ mapId, initialTab, historyVersion, pending, focusCards, onKeepExplain, onForgetExplain, onClose, onApplied, onTurnApplied }) {
  const env = useEnv()
  const compact = env.compact
  const [tab, setTab] = React.useState(initialTab === 'material' ? 'material' : 'chat')
  const [materials, setMaterials] = React.useState([])
  const [messages, setMessages] = React.useState([])
  const [input, setInput] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [sending, setSending] = React.useState(false)
  const [progress, setProgress] = React.useState(null)
  const [stopping, setStopping] = React.useState(false)
  const [error, setError] = React.useState('')
  const [instruction, setInstruction] = React.useState('')
  const [run, setRun] = React.useState(null)
  const [session, setSession] = React.useState(null)
  const [mode, setMode] = React.useState('')
  const [acting, setActing] = React.useState('')
  const [expanded, setExpanded] = React.useState(() => new Set())
  // 一共存了多少条（含「更早的」那些），用来决定要不要显示「载入更早」
  const [total, setTotal] = React.useState(0)
  const [olderBusy, setOlderBusy] = React.useState(false)
  const keepScroll = React.useRef(false)
  const fileRef = React.useRef(null)
  const timer = React.useRef(null)
  const scrollRef = React.useRef(null)

  const refresh = React.useCallback(() => {
    listMaterials(mapId)
      .then((data) => setMaterials(data.materials || []))
      .catch((e) => setError(String(e.message || e)))
    agentHistory(mapId)
      .then((data) => {
        const list = data.messages || []
        setMessages(list)
        setTotal(typeof data.total === 'number' ? data.total : list.length)
      })
      .catch(() => {})
    agentSession(mapId)
      .then((data) => {
        if (data && data.sessionId) setSession(data)
      })
      .catch(() => {})
  }, [mapId])

  React.useEffect(() => {
    refresh()
  }, [refresh])

  // 解释请求在 Editor 里跑，完成后靠这个版本号把历史重新拉一遍
  React.useEffect(() => {
    if (!historyVersion) return
    agentHistory(mapId)
      .then((data) => {
        const list = data.messages || []
        setMessages(list)
        setTotal(typeof data.total === 'number' ? data.total : list.length)
      })
      .catch(() => {})
  }, [historyVersion, mapId])

  React.useEffect(() => () => clearTimeout(timer.current), [])

  /**
   * 等回复的时候每 700ms 问一次宿主「它现在在干嘛」。
   * 建图那种活要几十秒，只写「正在回复…」用户分不清是慢还是卡死——
   * 宿主能读到会话里的 tool/call（读材料 / 写 8 张卡），照着念就够。
   */
  React.useEffect(() => {
    if (!sending) {
      setProgress(null)
      return undefined
    }
    let alive = true
    let next = null
    const tick = async () => {
      const data = await agentProgress(mapId).catch(() => null)
      if (!alive) return
      if (data) setProgress(data)
      next = setTimeout(tick, 700)
    }
    tick()
    return () => {
      alive = false
      if (next) clearTimeout(next)
    }
  }, [sending, mapId])

  // 新消息进来时贴到底部；「载入更早」是往上翻，不能把视口拽走
  React.useEffect(() => {
    if (keepScroll.current) {
      keepScroll.current = false
      return
    }
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, run])

  const loadOlder = async () => {
    if (olderBusy || messages.length === 0) return
    setOlderBusy(true)
    const el = scrollRef.current
    const fromBottom = el ? el.scrollHeight - el.scrollTop : 0
    try {
      const data = await agentHistoryBefore(mapId, messages[0].id, 60)
      const older = data.messages || []
      if (older.length) {
        keepScroll.current = true
        setMessages((prev) => older.concat(prev))
        setTotal(typeof data.total === 'number' ? data.total : total)
        requestAnimationFrame(() => {
          const node = scrollRef.current
          if (node) node.scrollTop = node.scrollHeight - fromBottom
        })
      } else {
        setTotal(messages.length)
      }
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setOlderBusy(false)
    }
  }

  const poll = React.useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      try {
        const data = await agentStatus(mapId)
        const current = data.run
        setRun(current)
        if (current && current.done) {
          if (current.phase === 'done') {
            onApplied && onApplied(current)
            agentHistory(mapId)
              .then((d) => {
                const list = d.messages || []
                setMessages(list)
                setTotal(typeof d.total === 'number' ? d.total : list.length)
              })
              .catch(() => {})
          }
          return
        }
        if (current) poll()
      } catch (e) {
        setError(String(e.message || e))
      }
    }, 900)
  }, [mapId, onApplied])

  const upload = async (files) => {
    setError('')
    for (const file of files) {
      // 先挡格式：选择框只是建议，拖拽和多选都能带进来别的
      const ext = ('.' + (String(file.name || '').split('.').pop() || '')).toLowerCase()
      if (!MATERIAL_EXTS.includes(ext)) {
        setError(file.name + '：不支持这种格式。能导入的是：' + MATERIAL_LABEL)
        continue
      }
      setBusy('解析 ' + file.name + '…')
      try {
        const data = await readFileAsBase64(file)
        await importMaterial(mapId, file.name, data)
        refresh()
      } catch (e) {
        setError(file.name + '：' + String(e.message || e))
      }
    }
    setBusy('')
  }

  const send = async () => {
    const text = input.trim()
    if (!text || sending) return
    setInput('')
    setError('')
    setSending(true)
    setStopping(false)
    setMessages((prev) => [...prev, { id: 'tmp-' + Date.now(), role: 'user', text }])
    try {
      // 选中卡上是 AI 自绘的 SVG 时先栅格成 PNG（模型只收位图），再连「当前选中」一起发
      const svgs = (focusCards || []).map((card) => String(card.image || '')).filter((rel) => /\.svg$/i.test(rel))
      const images = svgs.length ? (await Promise.all(svgs.map((rel) => figureForModel(mapId, rel)))).filter(Boolean) : []
      // 带上当前选中：用户说「这张卡」时它才知道是哪张
      const res = await agentChat(mapId, text, (focusCards || []).map((card) => card.id), images)
      if (res && res.mode) setMode(res.mode)
      if (res && res.sessionId) setSession((prev) => ({ ...(prev || {}), sessionId: res.sessionId, turns: res.turns || 0, live: true }))
      if (!res.reply) {
        if (res && res.stopped) setError('已停止。已经写进导图的内容会保留。')
        else setError('Agent 没有回复' + (res && res.note ? '：' + res.note : ''))
      }
      const hist = await agentHistory(mapId)
      const list = hist.messages || []
      if (typeof hist.total === 'number') setTotal(hist.total)
      // 历史一条都没有时保留刚发的那条，别让用户看到自己消息被「清掉」
      setMessages((prev) => (list.length ? list : prev))
      // 它可能刚用工具改过这张图：让画布自己对一次 revision（本地有没落盘的改动时会跳过）
      if (res && res.revision) Promise.resolve(onTurnApplied && onTurnApplied(res)).catch(() => {})
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setSending(false)
      setStopping(false)
    }
  }

  // 停止：真的 cancel 这一轮（宿主收尾后上面那个 agentChat 会带着已经写出的部分回来）
  const stopRun = async () => {
    if (stopping) return
    setStopping(true)
    try {
      await agentStop(mapId)
    } catch (e) {
      setStopping(false)
      setError(String(e.message || e))
    }
  }

  const generate = async () => {
    setError('')
    setBusy('提交给 Agent…')
    try {
      await runAgent(mapId, instruction.trim())
      setBusy('')
      setRun({ phase: 'starting', logs: [], done: false })
      setTab('chat')
      poll()
    } catch (e) {
      setBusy('')
      setError(String(e.message || e))
    }
  }

  const running = run && !run.done
  const logs = (run && run.logs) || []
  // 输入框上方那一行：告诉用户「这句话会带上你选中的卡」。
  // 不然它突然知道你说的是哪张，反而显得莫名其妙。
  const focusText = (focusCards || []).length
    ? '当前选中：' + (focusCards || []).map((card) => '「' + String(card.title || '') + '」').join('、')
    : ''

  const tabBtn = (id, label) =>
    h(
      'button',
      {
        key: id,
        type: 'button',
        onClick: () => setTab(id),
        style: {
          flex: '0 0 auto',
          padding: '8px 2px 7px',
          marginBottom: -1,
          cursor: 'pointer',
          fontSize: 12,
          border: 'none',
          borderBottom: '2px solid ' + (tab === id ? '#7aa2ff' : 'transparent'),
          background: 'transparent',
          color: tab === id ? TEXT : MUTED,
          transition: 'color .12s ease, border-color .12s ease',
        },
      },
      label,
    )

  return h(
    'div',
    {
      'data-mm-sheet': compact ? '1' : undefined,
      style: {
        position: 'absolute',
        right: 0,
        top: 0,
        bottom: 0,
        // 窄屏：铺满整个编辑区。420px 的侧栏在 390px 屏幕上会把画布挤没
        width: compact ? '100%' : AGENT_PANEL_WIDTH,
        // 桌面：编辑区比 420 还窄时（比如导图开在很窄的容器里）不能再按 420 往外顶——
        // 绝对定位右贴边时超出的部分是**左边**，一裁就把每行开头的字切掉了。
        maxWidth: '100%',
        zIndex: 45,
        display: 'flex',
        flexDirection: 'column',
        background: PANEL,
        borderLeft: compact ? 'none' : '1px solid ' + BORDER,
        color: TEXT,
        font: '13px/1.6 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
        boxShadow: compact ? 'none' : '-12px 0 32px rgba(0,0,0,.35)',
        // 键盘弹起时输入区不要被挡：整列用 dvh 兜住（不支持 dvh 的老浏览器退回 100%）
        height: compact ? '100dvh' : undefined,
        paddingBottom: compact ? 'env(safe-area-inset-bottom, 0px)' : undefined,
      },
    },
    h('style', null, '.mm-in{animation:mmIn .26s cubic-bezier(.2,.7,.3,1) both}@keyframes mmIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}'),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '13px 16px 9px' } },
      h('div', { style: { fontWeight: 650, fontSize: 13.5, letterSpacing: 0.2 } }, 'Agent'),
      session && session.sessionId
        ? h('span', {
            'data-agent-session': session.sessionId,
            'data-agent-mode': mode || 'session',
            'data-agent-turns': String(session.turns || 0),
            title:
              (mode === 'fallback' ? '降级：一次性问答' : '真会话') +
              ' · 已聊 ' + (session.turns || 0) + ' 轮 · ' + session.sessionId,
            style: {
              width: 6,
              height: 6,
              borderRadius: 999,
              background: mode === 'fallback' ? '#e0a33a' : '#4bbf7a',
              cursor: 'help',
            },
          })
        : null,
      h('div', { style: { flex: '1 1 auto' } }),
      h('button', { type: 'button', onClick: onClose, style: { background: 'none', border: 'none', color: MUTED, cursor: 'pointer', padding: 4 } }, h(Icon, { name: 'close', size: 14 })),
    ),
    h('div', { style: { display: 'flex', gap: 18, padding: '0 16px', borderBottom: '1px solid ' + BORDER } },
      tabBtn('chat', '对话'),
      tabBtn('material', materials.length ? '材料 ' + materials.length : '材料'),
    ),

    tab === 'material'
      ? h(
          'div',
          { style: { flex: '1 1 auto', display: 'flex', flexDirection: 'column', minHeight: 0 } },
          h(
            'div',
            { style: { padding: '10px 12px', borderBottom: '1px solid ' + BORDER, display: 'flex', gap: 8, alignItems: 'center' } },
            h(ToolButton, { icon: 'plus', label: '导入材料', onClick: () => fileRef.current && fileRef.current.click(), disabled: Boolean(busy) || running }),
            h('input', {
              ref: fileRef,
              type: 'file',
              multiple: true,
              accept: MATERIAL_ACCEPT,
              style: { display: 'none' },
              onChange: (e) => {
                const files = [...(e.target.files || [])]
                e.target.value = ''
                if (files.length) upload(files)
              },
            }),
            h('span', { style: { color: MUTED, fontSize: 11 } }, MATERIAL_LABEL),
          ),
          h(
            'div',
            { style: { flex: '1 1 auto', overflow: 'auto', padding: 10 } },
            materials.length === 0
              ? h('div', { style: { color: MUTED, fontSize: 12, padding: '18px 6px', textAlign: 'center', border: '1px dashed ' + BORDER, borderRadius: 10 } }, '还没有材料。导入一份教案、课件或笔记试试。')
              : materials.map((m) =>
                  h(
                    'div',
                    { key: m.id, style: { border: '1px solid ' + BORDER, borderRadius: 9, padding: '8px 10px', marginBottom: 8 } },
                    h(
                      'div',
                      { style: { display: 'flex', gap: 6, alignItems: 'baseline' } },
                      h('span', { style: { fontSize: 10.5, color: MUTED, padding: '0 5px', border: '1px solid ' + BORDER, borderRadius: 999 } }, KIND_LABEL[m.kind] || m.kind),
                      h('span', { style: { flex: '1 1 auto', fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, m.name),
                      h(
                        'button',
                        {
                          type: 'button',
                          title: '移除',
                          onClick: async () => {
                            try {
                              const data = await removeMaterial(mapId, m.id)
                              setMaterials(data.materials || [])
                            } catch (e) {
                              setError(String(e.message || e))
                            }
                          },
                          style: { border: 'none', background: 'none', color: MUTED, cursor: 'pointer', padding: 0 },
                        },
                        h(Icon, { name: 'trash', size: 12 }),
                      ),
                    ),
                    h(
                      'div',
                      { style: { color: MUTED, fontSize: 11, marginTop: 3 } },
                      [
                        m.pages ? m.pages + ' 页' : '',
                        m.chars ? m.chars + ' 字' : '',
                        m.truncated
                          ? '已截断（只存了前 ' + m.chars + ' 字）'
                          : !m.fullChars && m.chars >= 20000
                            ? '旧版导入（可能只有前 2 万字，重新导入可读全文）'
                            : '',
                        m.note,
                        fmtSize(m.size),
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    ),
                  ),
                ),
          ),
          h(
            'div',
            { style: { borderTop: '1px solid ' + BORDER, padding: 10, display: 'grid', gap: 8 } },
            h('textarea', {
              value: instruction,
              onChange: (e) => setInstruction(e.target.value),
              placeholder: '生成要求（可选）：例如「只讲前三节」「重点画推导」',
              style: {
                width: '100%',
                minHeight: 50,
                resize: 'vertical',
                borderRadius: 8,
                border: '1px solid ' + BORDER,
                background: 'rgba(0,0,0,.24)',
                color: TEXT,
                fontSize: 12,
                padding: '7px 9px',
                outline: 'none',
                boxSizing: 'border-box',
                fontFamily: 'inherit',
              },
            }),
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h(ToolButton, { icon: 'spark', label: running ? '生成中…' : '用材料生成导图', onClick: generate, disabled: Boolean(busy) || running || materials.length === 0 }),
              busy ? h('span', { style: { color: MUTED, fontSize: 11.5 } }, busy) : null,
            ),
          ),
        )
      : h(
          React.Fragment,
          null,
          h(
            'div',
            { ref: scrollRef, style: { flex: '1 1 auto', overflow: 'auto', padding: '14px 16px 8px', display: 'grid', gap: 14, alignContent: 'start' } },
            messages.length === 0
              ? h(
                  'div',
                  { style: { color: MUTED, fontSize: 12.5, lineHeight: 1.9, padding: '4px 2px' } },
                  h('div', { style: { color: TEXT, fontSize: 13, marginBottom: 6 } }, '问它点什么'),
                  h('div', null, '· 把第三节整理成两个分支'),
                  h('div', null, '· 这张卡是什么意思'),
                  h('div', null, '· 用材料里那张图补个例子'),
                )
              : h(
                  React.Fragment,
                  null,
                  total > messages.length
                    ? h(
                        'div',
                        { key: 'load-older', style: { display: 'flex', justifyContent: 'center' } },
                        h(
                          'button',
                          {
                            type: 'button',
                            onClick: loadOlder,
                            disabled: olderBusy,
                            title: '历史完整保存在这张图里，这里只是没一次全部铺开',
                            style: {
                              border: '1px solid ' + BORDER,
                              background: 'none',
                              color: '#8fb4ff',
                              fontSize: 11.5,
                              padding: '4px 13px',
                              borderRadius: 999,
                              cursor: olderBusy ? 'default' : 'pointer',
                              opacity: olderBusy ? 0.6 : 1,
                            },
                          },
                          olderBusy ? '载入中…' : '更早的 ' + (total - messages.length) + ' 条',
                        ),
                      )
                    : null,
                  ...messages.map((m, index) => {
                  const isUser = m.role === 'user'
                  const isExplain = m.kind === 'explain'
                  const text = String(m.text || '').slice(0, 4000)
                  const long = text.length > 220
                  const open = expanded.has(m.id)
                  const body = long && !open ? text.slice(0, 220).replace(/\s+\S*$/, '') + '…' : text
                  const last = index === messages.length - 1

                  // 解释提问：不占一个气泡，做成一条小标题行
                  if (isExplain && isUser) {
                    return h(
                      'div',
                      {
                        key: m.id,
                        style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 10.5, color: 'rgba(232,192,122,.9)' },
                      },
                      h('span', { style: { padding: '1px 7px', borderRadius: 999, border: '1px solid rgba(240,180,41,.35)' } }, '解释'),
                      h(
                        'span',
                        { style: { opacity: 0.85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                        String(m.title || m.cardId || ''),
                      ),
                    )
                  }

                  return h(
                    'div',
                    { key: m.id, className: last ? 'mm-in' : undefined, style: { display: 'grid', gap: 7, justifyItems: isUser ? 'end' : 'start' } },
                    h(
                      'div',
                      {
                        style: {
                          maxWidth: '88%',
                          padding: '10px 13px',
                          borderRadius: isUser ? '12px 12px 4px 12px' : '12px 12px 12px 4px',
                          background: isUser ? 'rgba(122,162,255,.14)' : isExplain ? 'rgba(240,180,41,.08)' : 'rgba(127,127,140,.10)',
                          border: isExplain ? '1px solid rgba(240,180,41,.26)' : '1px solid transparent',
                          color: m.error ? '#ff9a9a' : undefined,
                          fontSize: 12.5,
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          lineHeight: 1.75,
                        },
                      },
                      isExplain
                        ? h(
                            'div',
                            { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, fontSize: 10.5, color: 'rgba(232,192,122,.95)' } },
                            h('span', null, 'AI 解释'),
                            m.kept ? h('span', { style: { opacity: 0.75 } }, '· 已收进这张卡的讲解') : null,
                          )
                        : null,
                      body,
                      long
                        ? h(
                            'button',
                            {
                              type: 'button',
                              onClick: () =>
                                setExpanded((prev) => {
                                  const next = new Set(prev)
                                  if (next.has(m.id)) next.delete(m.id)
                                  else next.add(m.id)
                                  return next
                                }),
                              style: {
                                marginTop: 6,
                                padding: 0,
                                border: 'none',
                                background: 'none',
                                color: '#8fb4ff',
                                fontSize: 11.5,
                                cursor: 'pointer',
                              },
                            },
                            open ? '收起' : '展开全文 · ' + text.length + ' 字',
                          )
                        : null,
                    ),
                    isExplain && !m.kept && (onKeepExplain || onForgetExplain)
                      ? h(
                          'div',
                          { style: { display: 'flex', gap: 6 } },
                          h(ToolButton, {
                            key: 'keep',
                            label: acting === m.id ? '处理中…' : '收进讲解',
                            disabled: Boolean(acting),
                            onClick: async () => {
                              if (!onKeepExplain) return
                              setActing(m.id)
                              try {
                                await onKeepExplain(m)
                              } finally {
                                setActing('')
                              }
                            },
                          }),
                          h(ToolButton, {
                            key: 'drop',
                            label: '删掉这条',
                            disabled: Boolean(acting),
                            onClick: async () => {
                              if (!onForgetExplain) return
                              setActing(m.id)
                              try {
                                await onForgetExplain(m)
                              } finally {
                                setActing('')
                              }
                            },
                          }),
                        )
                      : null,
                  )
                }),
              ),
            pending && pending.status === 'running'
              ? h(
                  'div',
                  { className: 'mm-in', style: { display: 'flex', alignItems: 'center', gap: 8, color: MUTED, fontSize: 12 } },
                  h('span', { style: { width: 6, height: 6, borderRadius: 999, background: '#e0a33a', animation: 'mmIn 1s ease-in-out infinite alternate' } }),
                  '正在解释「' + String(pending.title || '这张卡').slice(0, 30) + '」',
                )
              : sending
                ? h(
                    'div',
                    { className: 'mm-in', style: { display: 'grid', gap: 6 } },
                    h(
                      'div',
                      { style: { display: 'flex', alignItems: 'center', gap: 8, color: MUTED, fontSize: 12 } },
                      h('span', { style: { width: 6, height: 6, borderRadius: 999, background: '#4bbf7a', animation: 'mmIn 1s ease-in-out infinite alternate' } }),
                      h('span', { 'data-agent-progress': '1' }, progressText(progress)),
                      h('div', { style: { flex: '1 1 auto' } }),
                      h(ToolButton, {
                        key: 'stop',
                        label: stopping ? '停止中…' : '停止',
                        title: '停止这一轮（已经写进导图的内容会保留）',
                        disabled: Boolean(stopping),
                        onClick: stopRun,
                      }),
                    ),
                    // 它刚才说的一句话：读图/写卡时先有短句再接工具，显示出来等待就没那么空
                    progress && progress.text
                      ? h(
                          'div',
                          { style: { color: 'rgba(139,144,160,.9)', fontSize: 11, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
                          '· ' + String(progress.text).slice(-90),
                        )
                      : null,
                  )
                : null,
          ),
          run
            ? h(
                'div',
                { style: { borderTop: '1px dashed ' + BORDER, padding: '6px 12px', maxHeight: 130, overflow: 'auto' } },
                h('div', { style: { fontSize: 11, color: run.phase === 'error' ? '#ff8a8a' : run.done ? '#8ad6a8' : MUTED } }, run.done ? (run.phase === 'error' ? '生成失败' : '完成：+' + run.cards + ' 张卡、' + run.edges + ' 条连线') : '生成中：' + run.phase),
                run.reason ? h('div', { style: { fontSize: 11, color: MUTED } }, run.reason) : null,
                run.error ? h('div', { style: { fontSize: 11, color: '#ff8a8a' } }, run.error) : null,
                logs.map((item, index) => h('div', { key: index, style: { fontSize: 10.5, color: MUTED, lineHeight: 1.5 } }, '· ' + item.message)),
              )
            : null,
          error
            ? h(
                'div',
                { style: { color: '#ff8a8a', fontSize: 11.5, padding: '0 12px 6px', lineHeight: 1.6 } },
                error,
                h('div', { style: { color: MUTED, fontSize: 10.5, marginTop: 2 } }, '详细原因：data/logs/agent.log'),
              )
            : null,
          h(
            'div',
            { style: { borderTop: '1px solid ' + BORDER, padding: '12px 16px 14px', display: 'grid', gap: 8 } },
            focusText
              ? h(
                  'div',
                  {
                    'data-agent-focus': '1',
                    title: '这句会带上你当前选中的卡片，说「这张卡 / 它」时它就知道是哪张',
                    style: { fontSize: 11, color: MUTED, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
                  },
                  focusText,
                )
              : null,
            h(
              'div',
              { style: { display: 'flex', gap: 10, alignItems: 'flex-end' } },
              h('textarea', {
                value: input,
                onChange: (e) => setInput(e.target.value),
                onKeyDown: (e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                },
                placeholder: '问点什么…',
                rows: 2,
                style: {
                  flex: '1 1 auto',
                  resize: 'none',
                  borderRadius: 10,
                  border: '1px solid ' + BORDER,
                  background: 'rgba(0,0,0,.22)',
                  color: TEXT,
                  // 手机上 <16px 会触发 iOS 自动放大整页，而且缩不回去
                  fontSize: compact ? 16 : 12.5,
                  padding: '9px 11px',
                  lineHeight: 1.6,
                  outline: 'none',
                  boxSizing: 'border-box',
                  fontFamily: 'inherit',
                },
              }),
              h(ToolButton, { icon: 'spark', label: sending ? '…' : '发送', onClick: send, disabled: sending || !input.trim() }),
            ),
          ),
        ),
  )
}








