/** 导图编辑器：加载、自动保存、撤销重做、工具栏。 */
const React = require('react')
const h = React.createElement

import { readMap, saveMap, listBackups, restoreBackup, agentExplain, agentKeepExplain, agentForgetExplain, agentClearNote, learnGet, learnSet, auditStart, auditStatus, auditStop, quizStart, quizKeep, agentUsage, agentUsageAck, agentSessionRestart } from './api.js'
import { figureForModel, primeModelPreviews } from './raster.js'
import AgentPanel, { AGENT_PANEL_WIDTH } from './AgentPanel.js'
import { PRESETS, themeFromPreset, TAG_COLORS, readable } from './theme.js'
import { LAYOUT_STYLES, EDGE_STYLES, layoutStyleOf, edgeStyleOf, layoutCards } from './layouts.js'
import Canvas from './Canvas.js'
import DrawingBoard from './DrawingBoard.js'
import { Icon, ToolButton, Modal, TextField, Sheet } from './ui.js'
import { downloadMarkdown, downloadSvg, downloadPng } from './exportMap.js'
import { useEnv } from './env/index.js'

/** 五种排版样式各自的图标（ui.js 里的名字）。 */
const LAYOUT_ICONS = {
  right: 'layoutRight',
  mindmap: 'layoutMindmap',
  down: 'layoutDown',
  split: 'layoutSplit',
  radial: 'layoutRadial',
}

/**
 * 搜索框：和画布名字**同一行、贴它右边**（桌面顶栏里的一颗胶囊）。
 * 窄屏（compact）顶栏塞不下，仍旧浮在画布左上角 —— 位置和挪进顶栏之前一模一样，
 * 只是渲染的人从 Canvas 换成了 Editor（状态也上移到这里）。
 *
 * 为什么放在 Editor：画布名字在顶栏，搜索要贴着它；而「跳到那张卡」的能力先由
 * Canvas 通过 apiRef.focusCard 暴露出来（居中与否只有画布知道视口多大）。
 */
function MapSearch({ theme, textColor, floating, query, onChange, hits, onPick }) {
  const hudBg = (theme.panel || theme.bg) + 'eb'
  const hudBorder = '1px solid ' + textColor + '26'
  // 顶栏那一版要跟旁边的 ToolButton 一个体量（30 高点、8 圆角、同一道淡边框），
  // 否则整行看起来像突然贴了一张浮窗；画布上那一版维持原来的 HUD 胶囊。
  const shell = floating
    ? {
        position: 'absolute',
        left: 14,
        top: 14,
        zIndex: 25,
        padding: '4px 8px',
        borderRadius: 9,
        background: hudBg,
        border: hudBorder,
        backdropFilter: 'blur(8px)',
      }
    : {
        position: 'relative',
        // 可以缩：面板窄（顶栏这一行只有几百 px）时先让搜索框自己变窄，
        // 否则它会和右边那排按钮一起把顶栏撑出去，导出就被挤到看不见
        flex: '0 1 186px',
        minWidth: 104,
        boxSizing: 'border-box',
        height: 30,
        padding: '0 8px',
        borderRadius: 8,
        // 不能写 overflow:hidden —— 结果下拉是这颗胶囊的子节点，会被一起裁掉
        background: 'transparent',
        border: '1px solid rgba(127,127,140,.26)',
      }
  return h(
    'div',
    {
      'data-mm-search': '1',
      style: { ...shell, display: 'flex', alignItems: 'center', gap: 6 },
    },
    h(Icon, { name: 'search', size: 14, color: textColor }),
    h('input', {
      id: 'dsh-mindmap-search',
      value: query,
      onChange: (e) => onChange(e.target.value),
      onKeyDown: (e) => {
        e.stopPropagation()
        if (e.key === 'Enter' && hits.length) {
          onPick(hits[0].id)
          // 跳过去之后把焦点还给画布，否则 Tab / Delete 这些快捷键会被输入框吃掉
          e.currentTarget.blur()
        }
        if (e.key === 'Escape') {
          onChange('')
          e.currentTarget.blur()
        }
      },
      placeholder: '搜索卡片…',
      style: {
        // 浮在画布上时是固定宽；在顶栏里交给外壳的宽度（外壳能缩，输入框跟着缩）
        ...(floating ? { width: 150 } : { flex: '1 1 0', minWidth: 0 }),
        border: 'none',
        outline: 'none',
        background: 'transparent',
        color: textColor,
        fontSize: 12,
        padding: '2px 0',
      },
    }),
    hits.length
      ? h(
          'div',
          {
            style: {
              position: 'absolute',
              left: 0,
              top: 'calc(100% + 6px)',
              width: 280,
              maxHeight: 260,
              overflow: 'auto',
              background: hudBg,
              border: hudBorder,
              color: textColor,
              borderRadius: 10,
              padding: 4,
              boxShadow: '0 12px 32px rgba(0,0,0,.5)',
              zIndex: 2,
            },
          },
          hits.map((c) =>
            h(
              'div',
              {
                key: c.id,
                onClick: () => onPick(c.id),
                style: { padding: '6px 8px', borderRadius: 6, cursor: 'pointer', fontSize: 12, color: textColor, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
              },
              String(c.text || '')
                .replace(/^#{1,6}\s+/, '')
                .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图]')
                .replace(/\$([^$\n]*)\$/g, '$1')
                .replace(/\(\(([A-Za-z0-9_-]+)\)\)/g, '↗引用')
                .replace(/\n/g, ' ')
                .slice(0, 60) || c.id,
            ),
          ),
        )
      : null,
  )
}

/**
 * 顶栏里「外观」和「导出」之间那颗排版按钮：主键按「当前样式」重排整张图；
 * 右边的小三角拉开面板 —— 上面是五种排版（图标），下面是「连线」曲线 / 折线
 * 和「自动」开关（自动排版开着时，主键本身变成这个开关的快切：点一下就关）。
 */
function LayoutPicker({ styleId, edgeStyle, autoOn, open, onToggle, onClose, onApply, onEdgeStyle, onAutoToggle, theme, textColor }) {
  const rootRef = React.useRef(null)
  React.useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [open, onClose])

  const current = LAYOUT_STYLES.find((s) => s.id === styleId) || LAYOUT_STYLES[0]
  const hudBg = (theme.panel || theme.bg) + 'eb'
  const button = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    height: '100%',
    padding: '0 8px',
    border: 'none',
    background: 'transparent',
    color: textColor,
    font: 'inherit',
    fontSize: 12.5,
    cursor: 'pointer',
    WebkitTapHighlightColor: 'transparent',
  }
  return h(
    'div',
    { ref: rootRef, 'data-mm-layout-picker': '1', style: { position: 'relative', flex: '0 0 auto' } },
    h(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'stretch',
          height: 30,
          borderRadius: 8,
          border: '1px solid ' + (autoOn ? theme.accent + 'aa' : open ? theme.accent + '99' : textColor + '26'),
          background: autoOn ? theme.accent + '14' : open ? theme.accent + '16' : 'transparent',
          overflow: 'hidden',
        },
      },
      h(
        'button',
        {
          type: 'button',
          'data-mm-layout-apply': styleId,
          // 自动排版开着时，主键就是它的快切开关（关掉后变回「排版」＝只排这一次）
          'data-mm-auto-toggle': autoOn ? '1' : '0',
          title: autoOn
            ? '自动排版：开 · 点一下关闭（收起/展开、新建/删除后自动重排）'
            : '按「' + current.name + '」重排整张图（只排这一次）',
          onClick: () => (autoOn && onAutoToggle ? onAutoToggle(false) : onApply(styleId)),
          style: { ...button, background: autoOn ? theme.accent + '26' : 'transparent', color: autoOn ? theme.accent : textColor },
        },
        h(Icon, { name: autoOn ? 'refresh' : LAYOUT_ICONS[styleId] || 'layoutRight', size: 15, color: autoOn ? theme.accent : textColor }),
        h('span', null, autoOn ? '自动' : '排版'),
      ),
      h(
        'button',
        {
          type: 'button',
          title: '选择排版样式',
          'aria-label': '选择排版样式',
          'aria-expanded': open ? 'true' : 'false',
          onClick: onToggle,
          style: { ...button, width: 18, padding: 0, justifyContent: 'center', borderLeft: '1px solid ' + textColor + '1f', opacity: 0.78 },
        },
        h(Icon, { name: 'chevDown', size: 10, color: textColor }),
      ),
    ),
    open
      ? h(
          'div',
          {
            style: {
              position: 'absolute',
              right: 0,
              top: 'calc(100% + 8px)',
              width: 68,
              padding: 6,
              display: 'grid',
              gap: 4,
              background: '#16171c',
              border: '1px solid rgba(127,127,140,.32)',
              borderRadius: 12,
              boxShadow: '0 18px 44px rgba(0,0,0,.55)',
              zIndex: 5,
            },
          },
          LAYOUT_STYLES.map((s) => {
            const on = s.id === styleId
            const rowBg = on ? theme.accent + '24' : 'transparent'
            return h(
              'button',
              {
                key: s.id,
                type: 'button',
                'data-mm-layout-option': s.id,
                title: s.name + '：' + s.hint,
                'aria-label': s.name + '：' + s.hint,
                'aria-pressed': on ? 'true' : 'false',
                onClick: () => onApply(s.id),
                onMouseEnter: (e) => {
                  if (!on) e.currentTarget.style.background = 'rgba(127,127,140,.16)'
                },
                onMouseLeave: (e) => {
                  e.currentTarget.style.background = rowBg
                },
                style: {
                  height: 46,
                  padding: 0,
                  borderRadius: 9,
                  display: 'grid',
                  placeItems: 'center',
                  cursor: 'pointer',
                  background: rowBg,
                  border: '1px solid ' + (on ? theme.accent + 'aa' : 'transparent'),
                },
              },
              h(Icon, { name: LAYOUT_ICONS[s.id], size: 26, color: on ? theme.accent : '#e8e9ee' }),
            )
          }),
          // 分隔线 + 连线样式（曲线 / 折线）：切换后整张图的主干和支线统一成一种
          h('div', { key: 'edge-sep', style: { height: 1, margin: '2px 2px 0', background: 'rgba(127,127,140,.24)' } }),
          h('div', { key: 'edge-label', style: { fontSize: 10, lineHeight: '12px', color: '#8b90a0', textAlign: 'center', padding: '2px 0 0' } }, '连线'),
          h(
            'div',
            { key: 'edge-row', 'data-mm-edge-picker': '1', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 } },
            EDGE_STYLES.map((s) =>
              h(
                'button',
                {
                  key: s.id,
                  type: 'button',
                  'data-mm-edge-style': s.id,
                  title: s.name + '：' + s.hint,
                  'aria-label': s.name + '：' + s.hint,
                  'aria-pressed': edgeStyle === s.id ? 'true' : 'false',
                  onClick: () => onEdgeStyle && onEdgeStyle(s.id),
                  onMouseEnter: (e) => {
                    if (edgeStyle !== s.id) e.currentTarget.style.background = 'rgba(127,127,140,.16)'
                  },
                  onMouseLeave: (e) => {
                    e.currentTarget.style.background = edgeStyle === s.id ? theme.accent + '24' : 'transparent'
                  },
                  style: {
                    height: 28,
                    padding: 0,
                    borderRadius: 7,
                    border: '1px solid ' + (edgeStyle === s.id ? theme.accent + 'aa' : 'rgba(127,127,140,.24)'),
                    background: edgeStyle === s.id ? theme.accent + '24' : 'transparent',
                    color: edgeStyle === s.id ? theme.accent : '#c7cad3',
                    font: 'inherit',
                    fontSize: 11,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  },
                },
                s.name,
              ),
            ),
          ),
          // 分隔线 + 自动排版开关：开着时收起/展开、新建/删除都会自动重排
          h('div', { key: 'auto-sep', style: { height: 1, margin: '2px 2px 0', background: 'rgba(127,127,140,.24)' } }),
          h(
            'button',
            {
              key: 'auto',
              type: 'button',
              'data-mm-auto-layout': autoOn ? '1' : '0',
              title: autoOn ? '自动排版：开（收起/展开、新建/删除后自动重排）' : '自动排版：关（点一下打开）',
              'aria-label': '自动排版开关',
              'aria-pressed': autoOn ? 'true' : 'false',
              onClick: () => onAutoToggle && onAutoToggle(!autoOn),
              style: {
                height: 30,
                padding: 0,
                borderRadius: 7,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                border: '1px solid ' + (autoOn ? theme.accent + 'aa' : 'rgba(127,127,140,.24)'),
                background: autoOn ? theme.accent + '24' : 'transparent',
                color: autoOn ? theme.accent : '#c7cad3',
                font: 'inherit',
                fontSize: 11,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              },
            },
            h('span', null, '自动'),
            // 小开关：胶囊 + 滑块（面板只有 56px 宽，做不成带标签的开关）
            h(
              'span',
              {
                style: {
                  width: 16,
                  height: 9,
                  borderRadius: 5,
                  display: 'inline-block',
                  position: 'relative',
                  background: autoOn ? theme.accent : 'rgba(127,127,140,.55)',
                },
              },
              h('span', {
                style: {
                  position: 'absolute',
                  top: 1,
                  left: autoOn ? 8 : 1,
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  background: autoOn ? '#101114' : '#e8e9ee',
                },
              }),
            ),
          ),
        )
      : null,
  )
}

export default function Editor({ id, onBack, onMissing }) {
  const env = useEnv()
  const compact = env.compact
  const [doc, setDoc] = React.useState(null)
  const [error, setError] = React.useState('')
  const [status, setStatus] = React.useState('loading')
  const [selection, setSelection] = React.useState(() => new Set())
  const [editingId, setEditingId] = React.useState(null)
  const [conflict, setConflict] = React.useState(null)
  const [sizes, setSizes] = React.useState(() => new Map())
  const [themeOpen, setThemeOpen] = React.useState(false)
  const [moreOpen, setMoreOpen] = React.useState(false)
  // 排版：顶栏「外观」和「导出」之间那颗按钮的下拉（五种样式，参考图那条竖排图标）
  const [layoutOpen, setLayoutOpen] = React.useState(false)
  // 搜索：输入框在顶栏（贴着画布名字），命中与跳转也在这里算
  const [searchQuery, setSearchQuery] = React.useState('')
  // 绘图板：画布侧只要「把画好的图落成一张图解卡」，位置由画布算（它才知道视口多大）
  const [drawOpen, setDrawOpen] = React.useState(false)
  const canvasApi = React.useRef(null)
  // Esc 关掉顶栏这些浮层（画布自己的 Esc 管不到它们，用户按了没反应会以为卡住）
  React.useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      setThemeOpen(false)
      setExportOpen(false)
      setHistoryOpen(false)
      setMoreOpen(false)
      setLayoutOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])


  const [exportOpen, setExportOpen] = React.useState(false)
  const [agentOpen, setAgentOpen] = React.useState(false)
  const [agentTab, setAgentTab] = React.useState('chat')
  const [historyVersion, setHistoryVersion] = React.useState(0)
  const [explainRun, setExplainRun] = React.useState(null)
  const [historyOpen, setHistoryOpen] = React.useState(false)
  // 本导图的 AI 用量（顶栏小标签）：先按 0 显示，拉到账本再换（用户要"0 也显示"）
  const [usage, setUsage] = React.useState(() => ({ input: 0, output: 0, cached: 0, turns: 0, total: 0, limit: 0, warn: false, warned: false }))
  // 用量小面板：点顶栏那个标签打开；超上限时自动弹一次
  const [usageOpen, setUsageOpen] = React.useState(false)
  const usagePrompted = React.useRef(false)
  const [backups, setBackups] = React.useState([])
  const [historyBusy, setHistoryBusy] = React.useState('')
  const [historyError, setHistoryError] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const docRef = React.useRef(null)
  const viewRef = React.useRef({ x: 0, y: 0, zoom: 1 })
  const past = React.useRef([])
  const future = React.useRef([])
  const [hist, setHist] = React.useState(0)
  const timer = React.useRef(null)
  const saving = React.useRef(false)
  // 本地还有没落盘的改动（含「冲突未处理」）：AI 改完图要同步时，有它就不许盖掉用户正在改的东西
  const pendingLocal = React.useRef(false)
  const sizesRef = React.useRef(sizes)
  sizesRef.current = sizes
  // 卸载前的补存（实体在 doSave 后面才定义；上面的 effect 只在卸载时读它）
  const flushRef = React.useRef(() => {})

  React.useEffect(() => {
    let alive = true
    setStatus('loading')
    readMap(id)
      .then((data) => {
        if (!alive) return
        docRef.current = data.doc
        viewRef.current = data.doc.view || { x: 0, y: 0, zoom: 1 }
        setDoc(data.doc)
        setStatus('saved')
        // 图里有 AI 自绘的 SVG：后台先把 PNG 存到它旁边（老图也顺手补上），AI 那边就不用等转换
        primeModelPreviews(id, data.doc.cards)
      })
      .catch((e) => {
        if (!alive) return
        // 这张图已经不在了（被删/被清理）：直接退回图库，别停在报错页
        if (e && (e.missing || e.status === 404)) {
          if (onMissing) onMissing()
          else onBack && onBack()
          return
        }
        setError(String(e.message || e))
        setStatus('error')
      })
    return () => {
      alive = false
    }
  }, [id])

  React.useEffect(
    () => () => {
      clearTimeout(timer.current)
      // 防抖里还压着一次没落盘就卸载了：先把它送出去再走。
      // 「收起 / 展开一张卡」是点一下就结束的动作，用户常常 650ms 内就点「返回」——
      // 以前这里只有 clearTimeout，于是回到图库再打开，那张卡又是展开着的（看着像没记住）。
      flushRef.current()
    },
    [],
  )

  /**
   * 顶栏的 AI 用量：25 秒对一次就行（它是个账本，不是进度条）。
   * 聊天、解释、体检、出题、建图都会记进同一个 usage.json，所以轮询比"在每个动作后刷新"更不容易漏。
   */
  React.useEffect(() => {
    let alive = true
    const tick = () => {
      agentUsage(id)
        .then((data) => {
          if (alive && data) setUsage(data)
        })
        .catch(() => {})
    }
    tick()
    const poll = setInterval(tick, 25000)
    return () => {
      alive = false
      clearInterval(poll)
    }
  }, [id])

  /**
   * 超了提示线：**只自动弹一次**（本地 ref 记一次，服务端还记 `warnedAt`）。
   * 用户点「继续用」或「归档这段会话」之后，这张图以后都不再弹。
   */
  React.useEffect(() => {
    if (!usage.warn || usage.warned || usagePrompted.current) return
    usagePrompted.current = true
    setUsageOpen(true)
  }, [usage.warn, usage.warned])

  /**
   * 关掉用量面板。只有**已经过线**才算「继续用」（写 warnedAt，以后不再弹）；
   * 平时点开看一眼再关掉，不该把将来的那次提示也吃掉。
   */
  const dismissUsage = React.useCallback(async () => {
    setUsageOpen(false)
    if (!usage.warn) return
    try {
      const next = await agentUsageAck(id)
      if (next) setUsage(next)
    } catch {
      /* 记不下来就下次开页面再说，不打断用户 */
    }
  }, [id, usage.warn])

  /** 归档这段会话：清掉会话绑定，下次对话从新会话开始（导图、卡片、聊天记录都不动）。 */
  const restartUsageSession = React.useCallback(async () => {
    setUsageOpen(false)
    try {
      await agentSessionRestart(id)
      canvasApi.current?.flash?.('已归档：下次对话会从一条新会话开始（导图不动）')
      const next = await agentUsageAck(id)
      if (next) setUsage(next)
    } catch (e) {
      setError(String(e.message || e))
    }
  }, [id])

  /**
   * 讲解（含学习模式的预取）都从这里走：卡片上是 AI 自绘的 SVG 时，先把它栅格成 PNG 一起发过去。
   * 模型只收位图，`.svg` 直接发会被拒——不转的话这类图解卡永远「AI 看不见自己的图」。
   */
  const explainWithFigures = React.useCallback(
    async (cardId, extra) => {
      let images = []
      try {
        const card = ((docRef.current && docRef.current.cards) || []).find((item) => item.id === cardId)
        if (card && /\.svg$/i.test(String(card.image || ''))) {
          const png = await figureForModel(id, card.image)
          if (png) images = [png]
        }
      } catch {
        /* 转不出来就只发文字，别让讲解整轮失败 */
      }
      return agentExplain(id, cardId, { ...(extra || {}), ...(images.length ? { images } : null) })
    },
    [id],
  )

  /** 右键「AI 解释」/ AI 学习模式的每一站：请求与状态都在 Editor 上，关掉面板/切走也不会丢，结果落在会话历史里 */
  const explainSeq = React.useRef(0)
  const explainCard = React.useCallback(
    async (cardId, options) => {
      const card = (docRef.current && docRef.current.cards ? docRef.current.cards : []).find((c) => c.id === cardId)
      const title = String((card && card.text) || '')
        .replace(/^#{1,6}\s*/, '')
        .split('\n')[0]
        .slice(0, 60)
      // 连着切站时只认最后一站：前面的结果不覆盖状态，免得提示条一直闪「已生成」
      const seq = ++explainSeq.current
      setAgentTab('chat')
      setAgentOpen(true)
      setExplainRun({ cardId, title, status: 'running', learn: Boolean(options && options.learn) })
      try {
        const extra = options && options.learn ? { learn: true, path: options.path, index: options.index, fresh: options.fresh } : undefined
        await explainWithFigures(cardId, extra)
        if (seq === explainSeq.current) setExplainRun({ cardId, title, status: 'done', learn: Boolean(options && options.learn) })
      } catch (e) {
        if (seq === explainSeq.current) setExplainRun({ cardId, title, status: 'error', error: String(e.message || e) })
      } finally {
        if (seq === explainSeq.current) setHistoryVersion((n) => n + 1)
      }
    },
    [id, explainWithFigures],
  )

  // 学习进度与预取：身份必须稳定，否则 Canvas 的 effect 每次渲染都会重跑，进度会写成刷屏
  const learnGetCb = React.useCallback(
    (key) => learnGet(id, key).then((r) => (r && r.progress) || null).catch(() => null),
    [id],
  )
  const learnSetCb = React.useCallback(
    (key, ids, index, at) => learnSet(id, key, ids, index, at).catch(() => {}),
    [id],
  )
  const prefetchCb = React.useCallback(
    (cardId, options) => explainWithFigures(cardId, { ...(options || {}), prefetch: true }).catch(() => {}),
    [explainWithFigures],
  )
  const auditStartCb = React.useCallback(() => auditStart(id), [id])
  const auditStopCb = React.useCallback(() => auditStop(id), [id])
  const auditStatusCb = React.useCallback(() => auditStatus(id).then((r) => (r && r.run) || null).catch(() => null), [id])
  // 出题：一次请求出一道题；「收进导图」写盘后把整张图读回来（和「收进讲解」同一条路子）
  const quizStartCb = React.useCallback((cardId) => quizStart(id, cardId), [id])
  const quizKeepCb = React.useCallback(
    async (payload) => {
      const result = await quizKeep(id, payload)
      const data = await readMap(id)
      docRef.current = data.doc
      setDoc(data.doc)
      // 出题的图是写进题目卡正文的 SVG：落完立刻存一份 PNG 预览
      primeModelPreviews(id, data.doc.cards)
      return result
    },
    [id],
  )

  const keepExplain = React.useCallback(
    async (message) => {
      try {
        await agentKeepExplain(id, message.id)
        const data = await readMap(id)
        docRef.current = data.doc
        setDoc(data.doc)
        setHistoryVersion((n) => n + 1)
        // 收进讲解后立刻把那张卡的讲解框打开，否则用户找不到东西去哪了
        canvasApi.current?.openNote?.(message.cardId)
      } catch (e) {
        setError(String(e.message || e))
      }
    },
    [id],
  )

  /** 清空某张卡的讲解框 */
  const clearNote = React.useCallback(
    async (cardId) => {
      try {
        await agentClearNote(id, cardId)
        const data = await readMap(id)
        docRef.current = data.doc
        setDoc(data.doc)
      } catch (e) {
        setError(String(e.message || e))
      }
    },
    [id],
  )

  const forgetExplain = React.useCallback(
    async (message) => {
      try {
        await agentForgetExplain(id, message.id)
        setHistoryVersion((n) => n + 1)
      } catch (e) {
        setError(String(e.message || e))
      }
    },
    [id],
  )

  const doSave = React.useCallback(async () => {
    const current = docRef.current
    if (!current || saving.current) return
    saving.current = true
    setStatus('saving')
    try {
      const payload = JSON.parse(JSON.stringify(current))
      // 视角不写进文件（Canvas 自己存 localStorage），否则换窗口大小就会用旧视角
      delete payload.view
      for (const card of payload.cards || []) {
        const s = sizesRef.current.get(card.id)
        if (s && card.autoSize !== false) {
          card.w = Math.round(s.w)
          card.h = Math.round(s.h)
        }
      }
      const res = await saveMap(id, payload)
      if (res.ok) {
        pendingLocal.current = false
        const next = { ...docRef.current, revision: res.revision, updatedAt: res.updatedAt }
        docRef.current = next
        setDoc(next)
        setStatus('saved')
      } else if (res.conflict) {
        // 冲突没处理完之前一直算「本地有改动」：这期间 AI 再改图也不能直接同步过来
        pendingLocal.current = true
        setConflict(res.doc)
        setStatus('conflict')
      }
    } catch (e) {
      setStatus('error')
      setError(String(e.message || e))
    } finally {
      saving.current = false
    }
  }, [id])

  const schedule = React.useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      doSave()
    }, 650)
  }, [doSave])

  // 卸载时的那次补存（上面 effect 的清理函数调它）。正在存的那一次已经抓了旧内容，
  // 所以等它落地再补一次；最多补 3 次，别在「保存一直失败」时原地死循环。
  flushRef.current = () => {
    const attempt = (left) => {
      if (left <= 0 || !pendingLocal.current) return
      if (saving.current) {
        setTimeout(() => attempt(left - 1), 150)
        return
      }
      doSave()
    }
    attempt(3)
  }

  // 手机上「锁屏 / 切走 / 从后台划掉」不一定还给你 650ms 的防抖时间，
  // 所以页面一藏起来就先落盘。桌面端同样受益（关窗口前不再丢最后一次编辑）。
  React.useEffect(() => {
    const flush = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') doSave()
    }
    const onPageHide = () => doSave()
    document.addEventListener('visibilitychange', flush)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [doSave])

  const mutate = React.useCallback(
    (fn, opts = {}) => {
      const prev = docRef.current
      if (!prev) return
      const draft = JSON.parse(JSON.stringify(prev))
      fn(draft)
      if (opts.history !== false) {
        past.current.push(prev)
        if (past.current.length > 80) past.current.shift()
        future.current = []
        setHist((n) => n + 1)
      }
      docRef.current = draft
      setDoc(draft)
      if (opts.save !== false) {
        pendingLocal.current = true
        schedule()
      }
    },
    [schedule],
  )

  /**
   * AI 在宿主那边改完了这张图（聊天里让它加卡 / 改卡 / 收进讲解）：
   * 面板每轮结束后叫一次，只做一件事——对 revision。
   *
   * 为什么要有它：宿主写文件之后画布是不知道的（没有推送通道），
   * 以前要等用户自己改一下东西、撞出「这张导图在别处被改过」，点「载入最新」才看得见 AI 干的活。
   * 这里本地没有未落盘的改动就静默换成新版本；有就原地不动，交给那条冲突条（绝不悄悄盖掉用户正在改的）。
   */
  const syncFromDisk = React.useCallback(async () => {
    const before = docRef.current
    if (!before) return
    if (pendingLocal.current) return
    const data = await readMap(id).catch(() => null)
    if (!data || !data.doc) return
    if (String(data.doc.revision || '') === String(before.revision || '')) return
    const prev = new Set((before.cards || []).map((card) => card.id))
    const added = (data.doc.cards || []).filter((card) => !prev.has(card.id))
    // 把 AI 改动前的那一版压进撤销栈：Ctrl+Z 正好撤销它这次改动，
    // 而不是把用户自己上一次（已经存过的）编辑连 AI 的卡一起撤掉
    past.current.push(before)
    if (past.current.length > 80) past.current.shift()
    future.current = []
    setHist((n) => n + 1)
    docRef.current = data.doc
    setDoc(data.doc)
    setStatus('saved')
    // AI 刚画好的图：立刻把 PNG 预览存到它旁边（第一次解释就不用等转换）
    primeModelPreviews(id, data.doc.cards)
    if (added.length) {
      canvasApi.current?.flash?.('AI 改了这张图：新增 ' + added.length + ' 张卡')
      // 新卡的位置是宿主按父子关系估的，可能当前不在视野里：直接把第一张居中。
      // select:false —— 只把视野挪过去，不要顺手改掉用户自己的选中（触摸端弹操作条很吵）
      canvasApi.current?.focusCard?.(added[0].id, { select: false })
    } else {
      canvasApi.current?.flash?.('AI 改了这张图，已同步')
    }
  }, [id])

  /**
   * 给「AI 对话」带上当前选中（含正在编辑）的卡：用户说「这张卡 / 它」时它才知道是哪张。
   * 只带 id 与首行——首行给面板显示「当前选中：…」，让用户知道这句话带了上下文。
   */
  const focusCards = React.useMemo(() => {
    const ids = [...(editingId ? [editingId] : []), ...selection].slice(0, 3)
    if (!ids.length) return []
    const byId = new Map(((doc && doc.cards) || []).map((card) => [card.id, card]))
    return ids
      .map((cardId) => byId.get(cardId))
      .filter(Boolean)
      .map((card) => ({
        id: card.id,
        image: String(card.image || ''),
        title: String(card.text || '').replace(/^#{1,6}\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 24) || '（空卡）',
      }))
  }, [doc, selection, editingId])

  const pushHistory = React.useCallback(() => {
    const prev = docRef.current
    if (!prev) return
    past.current.push(prev)
    if (past.current.length > 80) past.current.shift()
    future.current = []
    setHist((n) => n + 1)
  }, [])

  const undo = React.useCallback(
    (isRedo) => {
      const cur = docRef.current
      if (!cur) return
      // 撤销/重做恢复的是「当时的快照」，快照里的 revision 是那一刻的服务端版本。
      // 直接拿去写盘会被乐观锁判成「冲突」（别人也改了）——其实并没有别人，只是令牌过期了。
      // 这里换成「当前已知的最新 revision」：客户端确实是从最新版本往回退/往前重做的。
      const stamp = (snapshot) => (snapshot && cur.revision ? { ...snapshot, revision: cur.revision } : snapshot)
      if (isRedo) {
        const next = future.current.pop()
        if (!next) return
        past.current.push(cur)
        docRef.current = stamp(next)
      } else {
        const prev = past.current.pop()
        if (!prev) return
        future.current.push(cur)
        docRef.current = stamp(prev)
      }
      setDoc(docRef.current)
      setSelection(new Set())
      setEditingId(null)
      setHist((n) => n + 1)
      schedule()
    },
    [schedule],
  )

  const onMeasure = React.useCallback((cardId, w, hgt) => {
    setSizes((prev) => {
      const old = prev.get(cardId)
      if (old && Math.abs(old.w - w) < 0.6 && Math.abs(old.h - hgt) < 0.6) return prev
      const next = new Map(prev)
      next.set(cardId, { w, h: hgt })
      return next
    })
  }, [])

  const pickImage = React.useCallback(
    (cardId) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/*'
      input.onchange = () => {
        const file = input.files && input.files[0]
        if (!file) return
        const reader = new FileReader()
        reader.onload = async () => {
          try {
            const dataUrl = String(reader.result || '')
            const res = await fetch('/dsh-mindmap/api/asset', {
              method: 'POST',
              headers: { 'x-mindmap': '1', 'content-type': 'application/json' },
              body: JSON.stringify({ id, name: file.name, data: dataUrl.split(',')[1] || '' }),
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || '上传失败')
            mutate((draft) => {
              const card = draft.cards.find((c) => c.id === cardId)
              if (!card) return
              // 有主图的卡就换图，否则插到正文末尾（和画布上粘贴图片同一套判断）
              if (card.image) card.image = data.path
              else card.text = (card.text ? card.text + '\n' : '') + '![](' + data.path + ')'
            })
          } catch (e) {
            window.alert(String(e.message || e))
          }
        }
        reader.readAsDataURL(file)
      }
      input.click()
    },
    [id, mutate],
  )

  /**
   * 绘图板 → 画布：PNG 先落到这张图的 assets/（和粘贴图片同一条通道），
   * 再让画布在当前视野中间建一张图解卡。失败时把错误抛回绘图板显示。
   */
  const addDrawingToCanvas = React.useCallback(
    async ({ dataUrl, title }) => {
      const base64 = String(dataUrl || '').split(',')[1] || ''
      if (!base64) throw new Error('绘图是空的')
      const res = await fetch('/dsh-mindmap/api/asset', {
        method: 'POST',
        headers: { 'x-mindmap': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ id, name: 'drawing.png', data: base64 }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '图片没存下来')
      const api = canvasApi.current
      if (!api) throw new Error('画布还没准备好，稍后再试')
      api.addFigure(data.path, { title })
    },
    [id],
  )

  if (status === 'loading' || !doc) {
    return h(
      'div',
      { style: { height: '100%', display: 'grid', placeItems: 'center', background: '#0d0d0f', color: '#8b90a0', font: '13px system-ui' } },
      status === 'error' ? '打不开这张导图：' + error : '加载中…',
    )
  }

  const baseTheme = themeFromPreset((doc.theme && doc.theme.preset) || 'black-grid')
  const theme = { ...baseTheme, ...(doc.theme || {}) }
  if (!theme.heading) theme.heading = baseTheme.heading
  const textColor = readable(theme.bg)
  const canUndo = past.current.length > 0
  const canRedo = future.current.length > 0
  void hist

  // 输入即过滤（和挪进顶栏之前同一套：取前 8 条，纯列表不分组）
  const searchHits = searchQuery.trim()
    ? (doc.cards || []).filter((c) => String(c.text || '').toLowerCase().includes(searchQuery.trim().toLowerCase())).slice(0, 8)
    : []
  // 跳转交给画布：只有它知道视口多大、该把这张卡居中到哪儿（顺带选中它）
  const pickSearchHit = (cardId) => {
    const api = canvasApi.current
    if (api && api.focusCard) api.focusCard(cardId)
    setSearchQuery('')
  }
  const searchBox = h(MapSearch, {
    theme,
    textColor,
    floating: compact,
    query: searchQuery,
    onChange: setSearchQuery,
    hits: searchHits,
    onPick: pickSearchHit,
  })

  // 按当前（或指定）样式重排整张图：位置写进卡片、样式记进 settings，撤销能退回去
  const applyLayout = (styleId) => {
    const next = layoutStyleOf({ layoutStyle: styleId })
    // 排之前先问画布「正中间是哪张卡」（含它此刻的坐标），排完按它的位移把画面追回去
    const anchor = canvasApi.current?.takeAnchor?.()
    const pos = layoutCards(next, doc.cards || [], doc.edges || [], sizes)
    if (!pos.size) return
    mutate((draft) => {
      for (const card of draft.cards) {
        const p = pos.get(card.id)
        if (!p) continue
        card.x = p.x
        card.y = p.y
      }
      draft.settings = { ...(draft.settings || {}), layoutStyle: next }
    })
    setSelection(new Set())
    setLayoutOpen(false)
    // 不 fit：缩放一变整张图就「跳」一下。只把排版前正中间那张卡平移回原来的屏幕位置，
    // 缩放、环形放射的占比都保持你此刻看到的样子。
    if (anchor) setTimeout(() => canvasApi.current?.trackTo?.(anchor), 80)
  }

  const runExport = async (kind) => {
    setExportOpen(false)
    setBusy('导出中…')
    try {
      if (kind === 'md') downloadMarkdown(doc)
      if (kind === 'svg') await downloadSvg(doc, sizes, theme)
      if (kind === 'png') await downloadPng(doc, sizes, theme)
    } catch (e) {
      window.alert(String(e.message || e))
    } finally {
      setBusy('')
    }
  }

  const openHistory = async () => {
    setExportOpen(false)
    setHistoryOpen(true)
    setHistoryError('')
    setHistoryBusy('读取中…')
    try {
      const data = await listBackups(id)
      setBackups(data.backups || [])
    } catch (e) {
      setHistoryError(String(e.message || e))
    } finally {
      setHistoryBusy('')
    }
  }

  const doRestore = async (name) => {
    setHistoryBusy('恢复中…')
    setHistoryError('')
    try {
      const data = await restoreBackup(id, name)
      docRef.current = data.doc
      setDoc(data.doc)
      setStatus('saved')
      setHistoryOpen(false)
    } catch (e) {
      setHistoryError(String(e.message || e))
    } finally {
      setHistoryBusy('')
    }
  }

  /* ------------------------------------------------------------ 顶栏的动作清单 */
  // 桌面：直接摊成图标；窄屏：收进「⋯」抽屉。两处用同一份清单，避免以后加了功能
  // 只在一边生效（这类漏改最难发现）。

  const legendOn = doc.settings?.legendVisible !== false
  const currentLayout = layoutStyleOf(doc.settings)
  const currentEdge = edgeStyleOf(doc.settings)
  // 自动排版开关（存在导图里，退出再进也记得）。关着时「排版」只排这一次；
  // 开着时收起展开、新建删除都由 Canvas 在动作完成后重排（见 Canvas 的 autoRef）。
  const autoLayoutOn = Boolean(doc.settings && doc.settings.autoLayoutOn)
  const toggleAutoLayout = (on) => {
    const next = on === undefined ? !autoLayoutOn : Boolean(on)
    if (!next) {
      // 关：只改开关，卡片一个字节都不动（手已经摆好的位置不能被「关掉」这件事洗一遍）
      mutate((draft) => {
        draft.settings = { ...(draft.settings || {}), autoLayoutOn: false }
      })
      canvasApi.current?.flash?.('自动排版：关（「排版」只排这一次）')
      return
    }
    // 开：先按当前样式排一次，让「打开」这一刻就有个排好的样子；之后交给 Canvas
    const style = currentLayout
    const anchor = canvasApi.current?.takeAnchor?.()
    const pos = layoutCards(style, doc.cards || [], doc.edges || [], sizes)
    mutate((draft) => {
      for (const card of draft.cards) {
        const p = pos.get(card.id)
        if (!p) continue
        card.x = p.x
        card.y = p.y
      }
      draft.settings = { ...(draft.settings || {}), autoLayoutOn: true, layoutStyle: style }
    })
    canvasApi.current?.flash?.('自动排版：开（收起/展开、新建/删除后自动重排）')
    // 和手动排版一样：不缩放，只把排版前正中间那张卡追回原来的屏幕位置
    if (anchor) setTimeout(() => canvasApi.current?.trackTo?.(anchor), 80)
  }
  // 连线样式只改 settings，不动卡片；整张图的主干 + 支线会一起换家族
  const setEdgeStyle = (id) => {
    const next = edgeStyleOf({ edgeStyle: id })
    mutate((draft) => {
      draft.settings = { ...(draft.settings || {}), edgeStyle: next }
    })
  }
  const toggleLegend = () =>
    mutate((draft) => {
      draft.settings = draft.settings || {}
      draft.settings.legendVisible = draft.settings.legendVisible === false
    })

  const themeRows = PRESETS.map((p) =>
    h(
      'div',
      {
        key: p.id,
        onClick: () => {
          mutate((draft) => {
            draft.theme = themeFromPreset(p.id)
          })
          setThemeOpen(false)
        },
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 8px',
          borderRadius: 7,
          cursor: 'pointer',
          color: '#e8e9ee',
          fontSize: 12.5,
          background: theme.preset === p.id ? 'rgba(122,162,255,.16)' : 'transparent',
        },
      },
      h('span', { style: { width: 14, height: 14, borderRadius: 4, background: p.bg, border: '1px solid ' + p.grid } }),
      p.name,
      h('div', { style: { flex: '1 1 auto' } }),
      theme.preset === p.id ? h(Icon, { name: 'check', size: 13, color: theme.accent }) : null,
    ),
  )

  const exportRows = [
    ...['md', 'svg', 'png'].map((kind) =>
      h(
        'div',
        {
          key: kind,
          onClick: () => runExport(kind),
          style: { padding: '7px 9px', borderRadius: 7, cursor: 'pointer', color: '#e8e9ee', fontSize: 12.5 },
          onMouseEnter: (e) => (e.currentTarget.style.background = 'rgba(127,127,140,.16)'),
          onMouseLeave: (e) => (e.currentTarget.style.background = 'transparent'),
        },
        kind === 'md' ? 'Markdown 大纲' : kind === 'svg' ? 'SVG 矢量图' : 'PNG 图片',
      ),
    ),
    h('div', { key: 'sep', style: { height: 1, background: 'rgba(127,127,140,.22)', margin: '4px 6px' } }),
    h(
      'div',
      {
        key: 'history',
        onClick: openHistory,
        style: { padding: '7px 9px', borderRadius: 7, cursor: 'pointer', color: '#e8e9ee', fontSize: 12.5 },
        onMouseEnter: (e) => (e.currentTarget.style.background = 'rgba(127,127,140,.16)'),
        onMouseLeave: (e) => (e.currentTarget.style.background = 'transparent'),
      },
      '历史版本…',
    ),
  ]

  // 窄屏「⋯」抽屉：每行 46px，手指够得到
  const sheetRow = (key, label, onClick, opts = {}) =>
    h(
      'div',
      {
        key,
        onClick: () => {
          if (opts.disabled) return
          onClick()
        },
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 46,
          padding: '0 6px',
          borderRadius: 8,
          color: opts.danger ? '#f06565' : '#e8e9ee',
          fontSize: 15,
          opacity: opts.disabled ? 0.4 : 1,
          cursor: opts.disabled ? 'default' : 'pointer',
        },
      },
      label,
      opts.hint ? h('span', { style: { fontSize: 12, color: '#8b90a0' } }, opts.hint) : null,
    )

  const moreRows = [
    sheetRow('undo', '撤销', () => undo(false), { disabled: !canUndo }),
    sheetRow('redo', '重做', () => undo(true), { disabled: !canRedo }),
    sheetRow('legend', legendOn ? '隐藏图例' : '显示图例', () => {
      toggleLegend()
      setMoreOpen(false)
    }),
    sheetRow(
      'theme',
      '外观…',
      () => {
        setMoreOpen(false)
        setThemeOpen(true)
      },
      { hint: PRESETS.find((p) => p.id === theme.preset)?.name || '' },
    ),
    sheetRow(
      'layout',
      '排版样式…',
      () => {
        setMoreOpen(false)
        setLayoutOpen(true)
      },
      { hint: (LAYOUT_STYLES.find((s) => s.id === currentLayout)?.name || '') + (autoLayoutOn ? ' · 自动' : '') },
    ),
    sheetRow(
      'export',
      '导出…',
      () => {
        setMoreOpen(false)
        setExportOpen(true)
      },
    ),
    sheetRow('history', '历史版本…', () => {
      setMoreOpen(false)
      openHistory()
    }),
  ]

  return h(
    'div',
    {
      style: {
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: theme.bg,
        color: textColor,
        font: '13px/1.55 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
        position: 'relative',
        overflow: 'hidden',
      },
    },
    // 工具栏
    h(
      'div',
      {
        style: {
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          gap: compact ? 6 : 8,
          padding: compact ? '6px 8px' : '7px 12px',
          // pocket 会给 frame 垫安全区，但「直接用手机浏览器打开 DSH」时没人垫，
          // 所以这里自己兜一层（没有刘海时 env() 是 0，不占地方）
          paddingTop: compact ? 'calc(env(safe-area-inset-top, 0px) + 6px)' : 7,
          borderBottom: '1px solid rgba(127,127,140,.2)',
          background: theme.panel || 'rgba(20,21,26,.9)',
          position: 'relative',
          zIndex: 40,
        },
      },
      h(ToolButton, { icon: 'back', label: compact ? undefined : '导图库', title: '回导图库', onClick: onBack }),
      h('input', {
        value: doc.title,
        onChange: (e) => {
          const value = e.target.value
          mutate((draft) => {
            draft.title = value
          }, { history: false })
        },
        onKeyDown: (e) => {
          e.stopPropagation()
          if (e.key === 'Enter') e.currentTarget.blur()
        },
        style: {
          // 窄屏要让标题先让位（minWidth:0 才真的能被压缩，否则 flex 子项不会缩到内容宽度以下）
          minWidth: 0,
          maxWidth: compact ? 'none' : 320,
          flex: '1 1 auto',
          height: compact ? 38 : 30,
          padding: '0 8px',
          borderRadius: 7,
          border: '1px solid transparent',
          background: 'transparent',
          color: textColor,
          // 手机上 <16px 的输入框会触发 iOS 自动放大整页
          fontSize: compact ? 16 : 14,
          fontWeight: 600,
          outline: 'none',
        },
        onFocus: (e) => (e.currentTarget.style.border = '1px solid rgba(122,162,255,.5)'),
        onBlur: (e) => (e.currentTarget.style.border = '1px solid transparent'),
      }),
      // 搜索：贴着画布名字的右边（窄屏顶栏放不下，那一份浮在画布左上，见下面画布那一块）
      compact ? null : searchBox,
      // 图例：开着就紧跟在搜索框右边，同一行（不再自己占一整行）
      !compact && legendOn ? h(LegendBar, { textColor }) : null,
      h(
        'span',
        {
          style: {
            flex: '0 0 auto',
            fontSize: compact ? 10.5 : 11,
            padding: compact ? '2px 6px' : '2px 8px',
            borderRadius: 999,
            border: '1px solid rgba(127,127,140,.3)',
            color: status === 'error' ? '#f06565' : status === 'saved' ? 'rgba(140,200,160,.95)' : 'rgba(220,200,140,.95)',
            whiteSpace: 'nowrap',
          },
        },
        status === 'saved' ? (compact ? '已存' : '已保存') : status === 'saving' ? (compact ? '存…' : '保存中…') : status === 'conflict' ? (compact ? '冲突' : '有冲突') : status === 'error' ? (compact ? '失败' : '保存失败') : '—',
      ),
      // 窄屏：其余动作全收进「⋯」抽屉。桌面上它们本来就摆得下，保持原样。
      compact
        ? [
            h('div', { key: 'sp', style: { flex: '0 0 auto' } }),
            h(ToolButton, { key: 'more', icon: 'more', title: '更多操作', active: moreOpen, onClick: () => setMoreOpen((v) => !v) }),
          ]
        : [
            h('div', { key: 'sp', style: { flex: '1 1 auto' } }),
            h(ToolButton, { key: 'undo', icon: 'undo', title: '撤销 Ctrl+Z', onClick: () => undo(false), disabled: !canUndo }),
            h(ToolButton, { key: 'redo', icon: 'redo', title: '重做 Ctrl+Shift+Z', onClick: () => undo(true), disabled: !canRedo }),
            // AI 用量：放在「图例」左边。点一下开小面板；超上限时它会自动弹一次
            h(
              'div',
              { key: 'usage', style: { position: 'relative', flex: '0 0 auto' } },
              h(UsageChip, { usage, open: usageOpen, onClick: () => setUsageOpen((v) => !v) }),
              usageOpen
                ? h(
                    Popover,
                    { width: 272 },
                    h(
                      'div',
                      { 'data-mm-usage-panel': '1', style: { padding: '4px 8px 8px', display: 'grid', gap: 8 } },
                      h('div', { style: { fontSize: 12, fontWeight: 650 } }, '本导图 AI 用量'),
                      h(
                        'div',
                        { style: { fontSize: 11.5, lineHeight: 1.7, color: 'rgba(200,204,215,.82)' } },
                        Number(usage.total).toLocaleString() + ' token（输入 ' + Number(usage.input).toLocaleString() + ' · 输出 ' + Number(usage.output).toLocaleString() + '）',
                        h('br'),
                        Number(usage.turns || 0) + ' 次请求' + (usage.limit ? ' · 提示线 ' + fmtTokens(usage.limit) : ''),
                      ),
                      usage.warn
                        ? h(
                            'div',
                            { style: { fontSize: 11.5, lineHeight: 1.7, color: '#f0a165' } },
                            '这张图的 AI 用量已经过了提示线。归档后下次对话从新会话开始——模型不用背着旧历史，每轮更省，也不容易忘事。导图本身不动。',
                          )
                        : h(
                            'div',
                            { style: { fontSize: 11.5, lineHeight: 1.7, color: 'rgba(139,144,160,.9)' } },
                            '解释、AI 学习、体检、出题、建图和对话都会记在这里。',
                          ),
                      h(
                        'div',
                        { style: { display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' } },
                        usage.warn
                          ? h(ToolButton, {
                              key: 'restart',
                              label: '归档这段会话',
                              title: '归档后下次对话从新会话开始，导图与卡片不动',
                              onClick: restartUsageSession,
                            })
                          : null,
                        h(ToolButton, { key: 'ok', label: usage.warn ? '继续用' : '知道了', onClick: dismissUsage }),
                      ),
                    ),
                  )
                : null,
            ),
            h(ToolButton, {
              key: 'legend',
              icon: 'tag',
              label: '图例',
              title: '显示/隐藏标签图例',
              active: doc.settings?.legendVisible !== false,
              onClick: toggleLegend,
            }),
            h(
              'div',
              { key: 'theme', style: { position: 'relative' } },
              h(ToolButton, { icon: 'palette', label: '外观', onClick: () => setThemeOpen((v) => !v), active: themeOpen }),
              themeOpen ? h(Popover, null, themeRows) : null,
            ),
            // 排版：外观和导出之间（老位置），主键重排、小三角选样式
            h(LayoutPicker, {
              key: 'layout',
              styleId: currentLayout,
              edgeStyle: currentEdge,
              autoOn: autoLayoutOn,
              open: layoutOpen,
              onToggle: () => setLayoutOpen((v) => !v),
              onClose: () => setLayoutOpen(false),
              onApply: applyLayout,
              onEdgeStyle: setEdgeStyle,
              onAutoToggle: toggleAutoLayout,
              theme,
              textColor,
            }),
            h(
              'div',
              { key: 'export', style: { position: 'relative' } },
              h(ToolButton, { icon: 'export', label: '导出', onClick: () => setExportOpen((v) => !v), active: exportOpen }),
              exportOpen ? h(Popover, { width: 170 }, exportRows) : null,
            ),
          ],
    ),
    // 窄屏的三个抽屉（桌面走顶栏里的浮动小窗）
    compact && moreOpen ? h(Sheet, { title: '更多操作', onClose: () => setMoreOpen(false) }, moreRows) : null,
    compact && themeOpen ? h(Sheet, { title: '外观', onClose: () => setThemeOpen(false) }, themeRows) : null,
    compact && exportOpen ? h(Sheet, { title: '导出', onClose: () => setExportOpen(false) }, exportRows) : null,
    // 窄屏的排版样式抽屉（桌面是顶栏里那颗按钮的竖排图标面板）
    compact && layoutOpen
      ? h(
          Sheet,
          { title: '排版样式', onClose: () => setLayoutOpen(false) },
          LAYOUT_STYLES.map((s) => {
            const on = s.id === currentLayout
            return h(
              'div',
              {
                key: s.id,
                'data-mm-layout-option': s.id,
                onClick: () => applyLayout(s.id),
                style: { display: 'flex', alignItems: 'center', gap: 12, minHeight: 56, padding: '0 6px', borderRadius: 8, cursor: 'pointer' },
              },
              h(Icon, { name: LAYOUT_ICONS[s.id], size: 26, color: on ? theme.accent : textColor }),
              h(
                'div',
                { style: { display: 'grid', gap: 2, flex: '1 1 auto', minWidth: 0 } },
                h('span', { style: { fontSize: 15, color: on ? theme.accent : '#e8e9ee' } }, s.name),
                h('span', { style: { fontSize: 11.5, color: '#8b90a0' } }, s.hint),
              ),
              on ? h(Icon, { name: 'check', size: 16, color: theme.accent }) : null,
            )
          }).concat([
            h('div', { key: 'edge-sep', style: { height: 1, background: 'rgba(127,127,140,.22)', margin: '6px 4px' } }),
            h(
              'div',
              { key: 'edge-row', 'data-mm-edge-picker': '1', style: { display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, padding: '0 6px' } },
              h('span', { style: { fontSize: 14, color: '#e8e9ee' } }, '连线'),
              h(
                'div',
                { style: { marginLeft: 'auto', display: 'flex', gap: 6 } },
                EDGE_STYLES.map((s) => {
                  const on = s.id === currentEdge
                  return h(
                    'button',
                    {
                      key: s.id,
                      type: 'button',
                      'data-mm-edge-style': s.id,
                      onClick: () => setEdgeStyle(s.id),
                      style: {
                        height: 34,
                        padding: '0 14px',
                        borderRadius: 8,
                        border: '1px solid ' + (on ? theme.accent + 'aa' : 'rgba(127,127,140,.28)'),
                        background: on ? theme.accent + '24' : 'transparent',
                        color: on ? theme.accent : '#e8e9ee',
                        font: 'inherit',
                        fontSize: 13,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      },
                    },
                    s.name,
                  )
                }),
              ),
            ),
            h('div', { key: 'auto-sep', style: { height: 1, background: 'rgba(127,127,140,.22)', margin: '6px 4px' } }),
            h(
              'div',
              { key: 'auto-row', 'data-mm-auto-layout': autoLayoutOn ? '1' : '0', style: { display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, padding: '0 6px' } },
              h(
                'div',
                { style: { display: 'grid', gap: 2 } },
                h('span', { style: { fontSize: 14, color: autoLayoutOn ? theme.accent : '#e8e9ee' } }, '自动排版'),
                h('span', { style: { fontSize: 11.5, color: '#8b90a0' } }, '收起展开、新建删除后自动重排'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  title: autoLayoutOn ? '点一下关闭自动排版' : '点一下打开自动排版',
                  'aria-pressed': autoLayoutOn ? 'true' : 'false',
                  onClick: () => toggleAutoLayout(!autoLayoutOn),
                  style: {
                    marginLeft: 'auto',
                    width: 46,
                    height: 26,
                    borderRadius: 13,
                    border: '1px solid ' + (autoLayoutOn ? theme.accent : 'rgba(127,127,140,.4)'),
                    background: autoLayoutOn ? theme.accent + '2e' : 'rgba(127,127,140,.16)',
                    position: 'relative',
                    cursor: 'pointer',
                    padding: 0,
                  },
                },
                h('span', {
                  style: {
                    position: 'absolute',
                    top: 3,
                    left: autoLayoutOn ? 23 : 3,
                    width: 18,
                    height: 18,
                    borderRadius: 9,
                    background: autoLayoutOn ? theme.accent : '#c7cad3',
                  },
                }),
              ),
            ),
          ]),
        )
      : null,
    // 画布这一块：绘图板也挂在这里，占的正是画布的面积（不盖顶栏、不铺满整屏）
    h(
      'div',
      { style: { flex: '1 1 auto', minHeight: 0, minWidth: 0, position: 'relative', display: 'flex' } },
      h(Canvas, {
        doc,
        mutate,
        pushHistory,
        selection,
        setSelection,
        editingId,
        setEditingId,
        sizes,
        onMeasure,
        viewRef,
        accent: theme.accent,
        onPickImage: pickImage,
        onExplain: explainCard,
        // AI 学习模式：上一站还在生成时先不发起下一站，等它回来再讲最新那一站（只保留最后一站）
        explainBusy: Boolean(explainRun && explainRun.status === 'running'),
        // 学习进度（存到 mindmap/learn.json，只记讲到第几站）
        onLearnGet: learnGetCb,
        onLearnSet: learnSetCb,
        // 预取下一站：只进宿主缓存，不动面板、不写历史；用户切过去就能秒出
        onPrefetchExplain: prefetchCb,
        // 整图体检：只出问题清单，不自动改图
        onAuditStart: auditStartCb,
        onAuditStatus: auditStatusCb,
        onAuditStop: auditStopCb,
        // 出题：选中公式 / 概念卡时亮起；「收进导图」落成一对题解卡
        onQuizStart: quizStartCb,
        onQuizKeep: quizKeepCb,
        // 讲解框：清空某张卡的讲解
        onClearNote: clearNote,
        apiRef: canvasApi,
        onOpenDrawing: () => {
          // 绘图板盖在画布上：先把画布自己的浮层收掉（只选中一张卡时的手指点条 z 比它高）
          setSelection(new Set())
          setDrawOpen(true)
        },
        onOpenAgent: (tab) => {
          setAgentTab(tab === 'material' ? 'material' : 'chat')
          setAgentOpen(true)
        },
        // 面板是不透明侧栏（桌面 420px），画布的贴右浮层要给它让位，否则底部路径条会被压住
        agentInset: agentOpen && !compact ? AGENT_PANEL_WIDTH : 0,
        onUndo: undo,
        onRequestSearch: () => {
          const el = document.getElementById('dsh-mindmap-search')
          if (el) el.focus()
        },
      }),
      // 窄屏的搜索框：浮在画布左上（位置与挪进顶栏之前一致），桌面那份在顶栏里
      compact ? searchBox : null,
      drawOpen
        ? h(DrawingBoard, {
            mapId: id,
            accent: theme.accent,
            onClose: () => setDrawOpen(false),
            onAddToCanvas: addDrawingToCanvas,
          })
        : null,
    ),
    conflict
      ? h('div',
          {
            style: {
              position: 'absolute',
              left: compact ? 8 : '50%',
              right: compact ? 8 : undefined,
              // 窄屏要抬到底部工具条和卡片操作条之上，否则会被它们盖住
              bottom: compact ? 'calc(env(safe-area-inset-bottom, 0px) + 108px)' : 24,
              transform: compact ? 'none' : 'translateX(-50%)',
              zIndex: 60,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 10,
              padding: '10px 14px',
              borderRadius: 10,
              background: '#2a1f22',
              border: '1px solid #7a3b3b',
              color: '#ffd7d7',
              fontSize: 12.5,
            },
          },
          '这张导图在别处被改过（可能来自 Agent）。',
          h(ToolButton, {
            label: '载入最新',
            onClick: () => {
              pendingLocal.current = false
              docRef.current = conflict
              setDoc(conflict)
              setConflict(null)
              setStatus('saved')
            },
          }),
          h(ToolButton, {
            label: '保留我的',
            onClick: () => {
              docRef.current = { ...docRef.current, revision: conflict.revision }
              setConflict(null)
              schedule()
            },
          }),
        )
      : null,
    agentOpen
      ? h(AgentPanel, {
          mapId: id,
          initialTab: agentTab,
          historyVersion,
          pending: explainRun,
          onKeepExplain: keepExplain,
          onForgetExplain: forgetExplain,
          onClose: () => setAgentOpen(false),
          // 每轮对话结束后对一次 revision：AI 刚改过图的话，画布立刻跟上（见 syncFromDisk）
          onTurnApplied: syncFromDisk,
          // 当前选中/正在编辑的卡：面板会把它写进请求，AI 才知道「这张卡」是哪张
          focusCards: focusCards,
          onApplied: async () => {
            try {
              // 批量生成写的是宿主上的文件：本地干净就静默换版本（不会再先 doSave 撞出一条
              // 假的「这张导图在别处被改过」）。本地还有没落盘的改动，才走原来那套先落盘再读回。
              await syncFromDisk()
              if (!pendingLocal.current) return
              await doSave()
              const data = await readMap(id)
              docRef.current = data.doc
              setDoc(data.doc)
              setStatus('saved')
              primeModelPreviews(id, data.doc.cards)
            } catch (e) {
              setError(String(e.message || e))
            }
          },
        })
      : null,
    historyOpen
      ? h(
          Modal,
          {
            title: '历史版本',
            width: 460,
            onClose: () => setHistoryOpen(false),
            footer: [h(ToolButton, { key: 'c', label: '关闭', onClick: () => setHistoryOpen(false) })],
          },
          h(
            'div',
            { style: { display: 'grid', gap: 8 } },
            h('div', { style: { fontSize: 11.5, color: '#8b90a0' } }, '每次自动保存或 AI 生成前都会留一份快照，保留最近 20 个。恢复时会把当前版本也存一份。'),
            historyError ? h('div', { style: { color: '#ff8a8a', fontSize: 12 } }, historyError) : null,
            historyBusy ? h('div', { style: { color: '#8b90a0', fontSize: 12 } }, historyBusy) : null,
            backups.length === 0 && !historyBusy
              ? h('div', { style: { color: '#8b90a0', fontSize: 12, padding: '12px 0' } }, '还没有快照（保存一次或生成一次就会有了）。')
              : null,
            h(
              'div',
              { style: { maxHeight: 300, overflow: 'auto', display: 'grid', gap: 6 } },
              backups.map((b) =>
                h(
                  'div',
                  {
                    key: b.name,
                    style: { display: 'flex', alignItems: 'center', gap: 10, border: '1px solid rgba(127,127,140,.28)', borderRadius: 8, padding: '7px 10px' },
                  },
                  h('span', { style: { fontSize: 12.5, fontVariantNumeric: 'tabular-nums' } }, b.at),
                  h('span', { style: { fontSize: 11, color: '#8b90a0' } }, b.cards + ' 张卡 · ' + Math.max(1, Math.round(b.bytes / 1024)) + ' KB'),
                  h('div', { style: { flex: '1 1 auto' } }),
                  h(ToolButton, { label: '恢复', onClick: () => doRestore(b.name), disabled: Boolean(historyBusy) }),
                ),
              ),
            ),
          ),
        )
      : null,
    busy
      ? h('div', { style: { position: 'absolute', left: '50%', top: 60, transform: 'translateX(-50%)', zIndex: 60, background: 'rgba(20,21,26,.92)', border: '1px solid rgba(127,127,140,.3)', borderRadius: 8, padding: '6px 12px', fontSize: 12, color: '#e8e9ee' } }, busy)
      : null,
  )
}

/** 顶栏浮层：贴着工具栏按钮往下弹的小窗（桌面专用）。 */
function Popover({ children, width = 220 }) {
  return h(
    'div',
    {
      style: {
        position: 'absolute',
        right: 0,
        top: 36,
        width,
        background: '#16171c',
        border: '1px solid rgba(127,127,140,.3)',
        borderRadius: 10,
        padding: 6,
        boxShadow: '0 16px 40px rgba(0,0,0,.5)',
        zIndex: 50,
      },
    },
    children,
  )
}

/** token 数的短写法：860 / 1.2k / 12k / 1.02M。 */
function fmtTokens(value) {
  const n = Math.max(0, Number(value) || 0)
  if (n < 1000) return String(n)
  if (n < 10000) return (n / 1000).toFixed(1) + 'k'
  if (n < 1000000) return Math.round(n / 1000) + 'k'
  return (n / 1000000).toFixed(2) + 'M'
}

/**
 * 顶栏的「本导图 AI 用量」小标签（放在「图例」左边）。
 *
 * 一直都在：还没用过 AI 就显示 `AI 0`（用户要的就是"0 也显示"），
 * 只有真的过了提示线（默认 100 万 token）才标红并加一句「超上限」。
 */
function UsageChip({ usage, open, onClick }) {
  if (!usage) return null
  const total = Math.max(0, Number(usage.total) || 0)
  const warn = Boolean(usage.warn) && total > 0
  const detail = total
    ? [
        '本导图累计 AI 用量：' + total.toLocaleString() + ' token',
        '输入 ' + Number(usage.input).toLocaleString() + ' · 输出 ' + Number(usage.output).toLocaleString() +
          (usage.cached ? ' · 命中缓存 ' + Number(usage.cached).toLocaleString() : ''),
        '共 ' + Number(usage.turns || 0) + ' 次请求（解释 / 学习 / 体检 / 出题 / 建图 / 对话都算）',
        warn ? '已经超过提示线 ' + fmtTokens(usage.limit) + '。点开可以归档会话，或者继续用。' : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '这张图还没用过 AI。解释 / 学习 / 体检 / 出题 / 建图 / 对话的用量都会记在这里。'
  return h(
    'button',
    {
      type: 'button',
      'data-mm-usage': warn ? 'warn' : total ? 'ok' : 'empty',
      'data-mm-usage-open': open ? '1' : '0',
      title: detail,
      onClick,
      style: {
        flex: '0 0 auto',
        height: 30,
        padding: '0 9px',
        font: 'inherit',
        fontSize: 11,
        borderRadius: 999,
        whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
        border: '1px solid ' + (warn ? 'rgba(240,101,101,.55)' : open ? 'rgba(127,127,140,.5)' : 'rgba(127,127,140,.3)'),
        color: warn ? '#f06565' : total ? 'rgba(200,204,215,.9)' : 'rgba(200,204,215,.5)',
        background: warn ? 'rgba(240,101,101,.12)' : open ? 'rgba(127,127,140,.14)' : 'transparent',
        cursor: 'pointer',
        WebkitTapHighlightColor: 'transparent',
      },
    },
    (warn ? '⚠ AI ' : 'AI ') + fmtTokens(total) + (warn ? ' · 超上限' : ''),
  )
}

/** 标签图例：顶栏里的一小条，跟在搜索框右边（是「图例」开关打开时才渲染）。
 *  以前它自己占一整行，现在并进顶栏那一行——桌面省下一行高度，也跟搜索框凑成一组。 */
function LegendBar({ textColor }) {
  return h(
    'div',
    {
      'data-mm-legend': '1',
      style: {
        // 只占自己那么宽，被挤到时先自己变窄：顶栏右边那排按钮不能被顶出去
        flex: '0 1 auto',
        minWidth: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        overflow: 'hidden',
        fontSize: 11,
        // 跟着主题走（固定灰色在暖纸/白底主题上几乎看不见）
        color: textColor + 'b3',
        whiteSpace: 'nowrap',
      },
    },
    Object.entries(TAG_COLORS).map(([name, color]) =>
      h(
        'span',
        { key: name, style: { display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' } },
        h('span', { style: { width: 3, height: 11, borderRadius: 2, background: color } }),
        name,
      ),
    ),
  )
}