/** 画布：平移缩放、卡片拖拽、连线路由、框选、粘贴、右键菜单、搜索定位。 */
const React = require('react')
const h = React.createElement

import { cardRect, edgeGeometry, layoutPath, bounds, center, nearestAnchor } from './geo.js'
import { layoutCards, layoutStyleOf, edgeStyleOf, trunkModeOf, branchModeOf } from './layouts.js'
import { readable, nativeSurface, headingColors, themeFromPreset, mix, luminance, TAG_SINGLE, TAG_EXTRA } from './theme.js'
import { BRANCH_TYPES, DEFAULT_BRANCH_TYPE, arrowGlyph, branchDirOf, branchTypeOf, edgeChipText, isTrunkEdge, typeById } from './edges.js'
import CardView from './CardView.js'
import { Icon, ToolButton, Modal, Sheet } from './ui.js'
import { MODES, isDoubtCard, learningView, masteryStats, normalizeMode, deriveLayers } from './learn.js'
import { SYMBOL_GROUPS, searchSymbols, symbolSnippet } from './symbols.js'
import { matchFormula, previewTex } from './formulaForms.js'
import { renderMath, renderBody, ensureKatexCss } from './rich.js'
import { useEnv, inputNow } from './env/index.js'
import { addReleaseListener, applyPinch, createLongPress, distanceBetween, midpoint } from './touch/gesture.js'
import { isTouchLike } from './env/logic.js'

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

/** 左下「视图」那一行是展开还是收起（本机偏好，全局一份；不进导图文件）。 */
const VIEW_OPEN_KEY = 'dsh-mindmap:viewOpen'
/** 左下「路径」那一行同理：默认展开，收起过一次就记住。 */
const PATH_OPEN_KEY = 'dsh-mindmap:pathOpen'
/** 「出题」亮起时的配色：粉色＝「题解」标签 / 「解答」支线的颜色，一眼跟别的按钮分开。 */
const QUIZ_TONE = { border: '1px solid rgba(228,107,176,.55)', background: 'rgba(228,107,176,.14)' }

/** 学习路径指纹：同一串卡片 id 永远得到同一个 key，用来在 learn.json 里找回上次讲到第几站。 */
function pathKeyOf(ids) {
  const text = (ids || []).join('>')
  let hash = 5381
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  return 'p' + hash.toString(36) + '-' + (ids || []).length
}

/** 主干脉络：沿主干入边一路向上，返回 [最上面的祖先, …, 自己]。 */
function ancestryIds(cards, edges, cardId) {
  const known = new Set((cards || []).map((card) => card.id))
  const seq = []
  const seen = new Set()
  let cur = cardId
  while (cur && known.has(cur) && !seen.has(cur)) {
    seen.add(cur)
    seq.unshift(cur)
    const up = (edges || []).find((edge) => isTrunkEdge(edge) && edge.to === cur)
    cur = up ? up.from : null
  }
  return seq
}

/**
 * AI 学习模式的路径：
 * - 标题卡：「这个标题下面的一整棵主干」＝自己 + 先序遍历的所有后代；
 * - 正文卡：就是脉络链。
 * 抽到模块级是因为「能不能进这个模式」和「真的进去」必须用同一套算法，否则会出现
 * 按钮亮着、点进去却提示「没有可以讲的路径」。
 */
function learnPathIds(cards, edges, cardId) {
  const card = (cards || []).find((item) => item.id === cardId)
  if (!card) return []
  if ((card.level || 0) > 0) {
    const kids = new Map()
    for (const edge of edges || []) {
      if (!isTrunkEdge(edge)) continue
      if (!kids.has(edge.from)) kids.set(edge.from, [])
      kids.get(edge.from).push(edge.to)
    }
    const seq = []
    const seen = new Set()
    const walk = (id) => {
      if (!id || seen.has(id) || seq.length >= 80) return
      seen.add(id)
      seq.push(id)
      for (const kid of kids.get(id) || []) walk(kid)
    }
    walk(cardId)
    return seq
  }
  return ancestryIds(cards, edges, cardId)
}

export default function Canvas(props) {
  const {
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
    accent,
    onPickImage,
    onRequestSearch,
    onOpenAgent,
    onOpenDrawing,
    onExplain,
    explainBusy,
    onLearnGet,
    onLearnSet,
    onPrefetchExplain,
    onAuditStart,
    onAuditStop,
    onAuditStatus,
    onClearNote,
    onQuizStart,
    onQuizKeep,
    apiRef,
    // 右侧 AI 面板打开时它占掉的宽度（px）：画布上的贴右浮层（顶部三颗按钮 / 底部工具条）
    // 要往左让这么多，否则会被面板压住——AI 学习那排的「退出」以前就是这么点不到的。
    agentInset = 0,
  } = props

  // 环境结论：布局松紧看 compact，输入方式看 touch。两者**不能**互相代替（平板就是
  // 「桌面布局 + 手指输入」），所以下面凡是判断手势一律用 touch，判断密度一律用 compact。
  const env = useEnv()
  const compact = env.compact
  const touchFirst = env.touch

  const hostRef = React.useRef(null)
  // 视角属于「这台设备 + 这张图」，不进导图文件（存文件里换窗口大小就会错位）
  const viewKey = 'dsh-mindmap:view:' + doc.id
  const [view, setView] = React.useState(() => {
    try {
      const raw = window.localStorage.getItem(viewKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && Number.isFinite(parsed.zoom)) return { x: Number(parsed.x) || 0, y: Number(parsed.y) || 0, zoom: parsed.zoom }
      }
    } catch {
      /* localStorage 不可用就当没存过 */
    }
    return { x: 0, y: 0, zoom: 1 }
  })
  const viewState = React.useRef(view)
  viewState.current = view
  viewRef.current = view
  React.useEffect(() => {
    try {
      window.localStorage.setItem(viewKey, JSON.stringify(view))
    } catch {
      /* 忽略 */
    }
  }, [viewKey, view])
  /**
   * 空图引导（「跟 Agent 说个主题 / 导入材料 / 看快捷键」三颗按钮）只在**刚建好、还没动过**的图上出现：
   * 画布被拖过一次（含「排版」、自动排版、AI 建图后那次自动排版把画面带走）就收掉，之后这张图不再弹。
   * 和视角一样属于「这台设备 + 这张图」，存 localStorage，不进导图文件。
   */
  const guideKey = 'dsh-mindmap:guideDone:' + doc.id
  const [guideDone, setGuideDone] = React.useState(() => {
    try {
      return window.localStorage.getItem(guideKey) === '1'
    } catch {
      return false
    }
  })
  const guideDoneRef = React.useRef(guideDone)
  /** 画布动过（平移 / 缩放 / 排版）：收掉空图那三颗入口，并记住这张图已经开过工。 */
  const markCanvasMoved = React.useCallback(() => {
    if (guideDoneRef.current) return
    guideDoneRef.current = true
    setGuideDone(true)
    try {
      window.localStorage.setItem(guideKey, '1')
    } catch {
      /* localStorage 不可用就只记在这一次会话里 */
    }
  }, [guideKey])
  const [menu, setMenu] = React.useState(null)
  const [edgeMenu, setEdgeMenu] = React.useState(null)
  const [linking, setLinking] = React.useState(null)
  const [box, setBox] = React.useState(null)
  const [symbolOpen, setSymbolOpen] = React.useState(false)
  // 左下第二行「视图」：显示层级与自测就在这一行的右边（不是浮层）。
  // 默认**展开**——层级和自测是常用操作，不该每次都先点一下。
  // 收起来 / 展开过一次之后就记住（本机偏好，跟图无关，也不进导图文件）。
  const [viewOpen, setViewOpen] = React.useState(() => {
    try {
      const raw = window.localStorage.getItem(VIEW_OPEN_KEY)
      if (raw === '0') return false
      if (raw === '1') return true
    } catch {
      /* localStorage 不可用就按默认展开 */
    }
    return true
  })
  // 左下「路径 ▸」默认展开（和「视图」一致）；收起过一次就记住
  const [pathOpen, setPathOpen] = React.useState(() => {
    try {
      const raw = window.localStorage.getItem(PATH_OPEN_KEY)
      if (raw === '0') return false
      if (raw === '1') return true
    } catch {
      /* localStorage 不可用就按默认展开 */
    }
    return true
  })
  React.useEffect(() => {
    try {
      window.localStorage.setItem(PATH_OPEN_KEY, pathOpen ? '1' : '0')
    } catch {
      /* 忽略 */
    }
  }, [pathOpen])
  React.useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_OPEN_KEY, viewOpen ? '1' : '0')
    } catch {
      /* 忽略 */
    }
  }, [viewOpen])
  // 画布可视尺寸（屏幕像素）：连线标注要贴着「可见的那一段」摆，得知道视口多大
  const [hostSize, setHostSize] = React.useState({ w: 0, h: 0 })
  // 右侧 AI 面板打开时，贴右的浮层（顶部三颗按钮 / 底部工具条）要往左让多少。
  // 画布本身很窄时不能照让到底（工具条会挤成负宽度、按钮叠成一团）：让完至少留 ~270px。
  const hudInset = Math.max(0, Math.min(agentInset, (hostSize.w || 0) - 300))
  // —— P3 学习功能 ——
  const [learnMode, setLearnMode] = React.useState(() => normalizeMode(doc.settings && doc.settings.learnMode))
  const [selfTest, setSelfTest] = React.useState(false)
  const [revealed, setRevealed] = React.useState(() => new Set())
  // 讲解框的开合（纯本机显示状态，不进导图文件）
  const [noteOpen, setNoteOpen] = React.useState(() => new Set())
  const [pathOn, setPathOn] = React.useState(false)
  const [reviewOnly, setReviewOnly] = React.useState(false)
  // 路径两种：脉络（沿主干向上，一张卡一站，按卡片 id 记当前站）
  //           推导（沿推导支线逐层往下，一层一站，按层下标记当前层）
  const [pathMode, setPathMode] = React.useState('thread')
  // 当前站用卡片 id 当真相；脉络本身是「从最上面的祖先到所选卡片」的一份快照
  const [pathCurrent, setPathCurrent] = React.useState(null)
  const [pathSeq, setPathSeq] = React.useState(null)
  // 推导：每一层一组卡片 id；第 0 层是起点自己
  const [pathLayers, setPathLayers] = React.useState(null)
  const [pathLayerAt, setPathLayerAt] = React.useState(0)
  // 路径模式下「显示全部 / 显示路径」：true = 只显示路径上的卡片（关路径时复位）
  const [pathOnly, setPathOnly] = React.useState(false)
  // 只看路径时卡片会被「收拢」成临时布局；在这上面拖动的结果记在这里（不写文件，退出就还原）
  const [pathMoved, setPathMoved] = React.useState(null)
  // 每开一次新路径 +1：让「把视野带到当前站」的 effect 重跑（同一张卡连开两次也算）
  const [pathToken, setPathToken] = React.useState(0)
  // AI 学习模式：路径上的每一站自动请 AI 讲一段（讲解走右侧 AI 面板）
  const [learnPath, setLearnPath] = React.useState(false)
  // 进模式时强制「全文」，否则低档位下的站会看不见；退出时还原（不写进导图文件）
  const learnModeBefore = React.useRef(null)
  // 已经讲过的那一站：避免重渲染时反复请求
  const learnStation = React.useRef(null)
  // 已经预取过的下一站：同一张卡不重复预取
  const prefetched = React.useRef('')
  const [helpOpen, setHelpOpen] = React.useState(false)
  // 整图体检：只出问题清单，点「定位」跳到那张卡，绝不自动改图
  const [audit, setAudit] = React.useState(null)
  const [auditStopping, setAuditStopping] = React.useState(false)
  // 出题：一位「AI 出的那道题」的完整状态（题干 / 答案 / 图 / 收进导图）
  const [quiz, setQuiz] = React.useState(null)
  const [flash, setFlash] = React.useState(null)
  const flashTimer = React.useRef(null)
  // 图片「看大图」浮层：放在画布宿主层（卡片被 transform 缩放，fixed 在里面会跑偏）
  const [imgZoom, setImgZoom] = React.useState(null)
  const editorApi = React.useRef(null)
  const editStartRef = React.useRef(0)
  const spaceRef = React.useRef(false)
  const dragRef = React.useRef(null)
  // 有手势在进行（连线 / 拖卡 / 框选 / 平移）时把卡片右侧的「+」全部收起来：
  // 否则拖着线划过别的卡，那张卡也会亮出两个 +，很花
  const [dragActive, setDragActive] = React.useState(false)
  // 手势会话：长按计时器 / 捏合基线 / 当前按在屏幕上的指针（用来识别第二根手指）
  const longPressRef = React.useRef(null)
  const pinchRef = React.useRef(null)
  const pointersRef = React.useRef(new Map())
  // 双击状态的重置入口：捏合/多指进场时要把「上一次按下」忘掉
  const tapResetRef = React.useRef(() => {})
  // contextmenu 事件里读不到 pointerType，只能靠最近一次真实输入
  const touchFirstRef = React.useRef(false)
  touchFirstRef.current = touchFirst
  // 右键：按下不动 = 右键菜单，按住拖动 = 平移画布。拖过的那一次要吃掉系统菜单
  // （Windows 上 contextmenu 在 mouseup 之后才发，正好能被这里拦下）。
  const rightPanRef = React.useRef({ moved: false })
  const ctxSuppressRef = React.useRef(0)

  const baseTheme = themeFromPreset((doc.theme && doc.theme.preset) || 'black-grid')
  const theme = { ...baseTheme, ...(doc.theme || {}) }
  if (!theme.heading) theme.heading = baseTheme.heading
  const textColor = readable(theme.bg)
  const hudBg = (theme.panel || theme.bg) + 'eb'
  const hudBorder = '1px solid ' + textColor + '26'
  // 下拉浮层：底/字/明暗方案都跟着当前主题走，避免白底白字
  const themeMenu = nativeSurface(theme.panel || theme.bg)
  const edgeColor = textColor + '5c'
  // 支线种类色在浅底主题（暖纸 / 白底浅格）上要压深一点，否则线看不清
  const lightBg = luminance(theme.bg) > 0.45
  const branchColorOf = (type) => (type ? (lightBg ? mix(type.color, '#15171c', 0.28) : type.color) : textColor)
  const cardsById = React.useMemo(() => new Map((doc.cards || []).map((c) => [c.id, c])), [doc.cards])
  // 卡片「真实」矩形（文件里的 x/y）；rectOf 会在「只看路径」时换成收拢后的显示位置
  const realRectOf = React.useCallback((card) => cardRect(card, sizes.get(card.id)), [sizes])

  const focusRef = React.useRef(() => {})
  const ctx = React.useMemo(
    () => ({ mapId: doc.id, cardsById, accent, pushHistory, zoomImage: setImgZoom, zoom: view.zoom, onOpenCard: (id) => focusRef.current(id) }),
    [doc.id, cardsById, accent, pushHistory, view.zoom],
  )

  /* ------------------------------------------------------------ 学习视角 */

  const learning = React.useMemo(
    () => learningView(doc.cards || [], doc.edges || [], { mode: learnMode }),
    [doc.cards, doc.edges, learnMode],
  )
  const mastery = React.useMemo(() => masteryStats(doc.cards || []), [doc.cards])
  // 「有疑问」的正文卡（旧版 review 也归到这里）：复习只遮这些
  const doubtCards = React.useMemo(
    () => (doc.cards || []).filter((c) => !c.level && isDoubtCard(c) && learning.visible.has(c.id)),
    [doc.cards, learning.visible],
  )
  const doubtSet = React.useMemo(() => new Set(doubtCards.map((c) => c.id)), [doubtCards])
  const hiddenCount = Math.max(0, (doc.cards || []).length - learning.visible.size)
  // 脉络路径：从最上面的祖先到所选卡片的一份快照；关路径就清掉
  // AI 学习模式下不过滤可见性：路径是进入时算好的，中途切档位不该让站消失
  const pathIds = React.useMemo(
    () => (pathMode === 'derive' ? [] : (pathSeq || []).filter((id) => learnPath || learning.visible.has(id))),
    [pathMode, pathSeq, learning.visible, learnPath],
  )
  // 下标是派生值：当前站按卡片 id 记，序列收缩时自然落到最近的合法站
  const pathIndex = Math.max(0, pathIds.indexOf(pathCurrent))
  const pathCurId = pathIds[pathIndex] || null
  // AI 学习模式：每到一站（或点了「重讲」）就请 AI 讲一段。
  // 上一站还在生成时不发起下一站——等它回来这个 effect 会再跑一次，只讲最后落下的那一站。
  React.useEffect(() => {
    if (!learnPath || !pathCurId || explainBusy) return
    if (!onExplain || learnStation.current === pathCurId) return
    learnStation.current = pathCurId
    onExplain(pathCurId, { learn: true, path: pathIds, index: pathIndex })
  }, [learnPath, pathCurId, pathIds, pathIndex, explainBusy, onExplain])

  // 学习进度落盘：只在换站时写一条（「懂了/有疑问」是卡片自己的 state，不重复存）
  React.useEffect(() => {
    if (!learnPath || !pathCurId || !pathIds.length) return
    onLearnSet?.(pathKeyOf(pathIds), pathIds, pathIndex, pathCurId)
  }, [learnPath, pathCurId, pathIds, pathIndex, onLearnSet])

  // 预取下一站：当前站已经讲完、用户还在读的时候，后台先把下一站生成好
  React.useEffect(() => {
    if (!learnPath || explainBusy || !pathCurId) return
    const nextId = pathIds[pathIndex + 1]
    if (!nextId || prefetched.current === nextId) return
    prefetched.current = nextId
    onPrefetchExplain?.(nextId, { learn: true, path: pathIds, index: pathIndex + 1 })
  }, [learnPath, explainBusy, pathCurId, pathIds, pathIndex, onPrefetchExplain])
  // 推导路径：每层按当前可见性过滤；整层都被档位/折叠藏起来的那层直接跳过
  const deriveLayerViews = React.useMemo(() => {
    if (pathMode !== 'derive') return []
    return (pathLayers || [])
      .map((layer) => layer.filter((id) => learning.visible.has(id)))
      .filter((layer) => layer.length)
  }, [pathMode, pathLayers, learning.visible])
  const deriveLayerIndex = Math.min(pathLayerAt, Math.max(0, deriveLayerViews.length - 1))
  const deriveLayerCards = deriveLayerViews[deriveLayerIndex] || []
  const deriveLayerSet = React.useMemo(() => new Set(deriveLayerCards), [deriveLayerCards])
  // 「只看路径」的收拢布局：脉络排一纵列、推导一层一行；只是显示位置，不写回卡片。
  // 依赖只按「路径集合」变：编辑卡片时 sizes 会跟着打字变，若把它算进依赖，
  // 每敲一个字整列卡片就重排跳一下。用户临时拖动的结果叠在 pathMoved 上。
  const pathIdsKey = !pathOn || !pathOnly ? '' : pathMode === 'derive' ? deriveLayerViews.map((layer) => layer.join(',')).join('|') : pathIds.join('|')
  const pathBase = React.useMemo(() => {
    if (!pathIdsKey) return null
    const lanes = pathMode === 'derive' ? deriveLayerViews : [pathIds]
    const rects = new Map()
    for (const id of lanes.flat()) {
      const card = cardsById.get(id)
      if (card) rects.set(id, realRectOf(card))
    }
    if (!rects.size) return null
    return layoutPath(lanes, rects, { mode: pathMode === 'derive' ? 'rows' : 'column' })
    // 故意不把 sizes / realRectOf / cardsById 放进依赖（见上面那条注释）
  }, [pathIdsKey, pathMode, pathOn, pathOnly])
  const pathBaseRef = React.useRef(null)
  pathBaseRef.current = pathBase
  // 路径模式下默认「显示全部」；切到「显示路径」就只画路径上的卡（脉络=全部站，推导=所有层的并集）。
  // 关路径/新建卡片要自动回到「显示全部」，否则画布上会只剩几条卡、甚至一张都没有。
  const pathShownSet = React.useMemo(() => {
    if (!pathOn || !pathOnly) return null
    return new Set(pathMode === 'derive' ? deriveLayerViews.flat() : pathIds)
  }, [pathOn, pathOnly, pathMode, deriveLayerViews, pathIds])
  const shown = pathShownSet || learning.visible

  /**
   * 画布上所有几何都走 rectOf：只看路径时它给的是收拢后的显示位置（叠加临时拖动），
   * 其余时候就是卡片自己的 x/y。连线、命中、取景、拖动都跟着它走。
   */
  const rectOf = React.useCallback(
    (card) => {
      const base = pathBase && pathBase.get(card.id)
      if (!base) return cardRect(card, sizes.get(card.id))
      const pos = (pathMoved && pathMoved.get(card.id)) || base
      return cardRect({ ...card, x: pos.x, y: pos.y }, sizes.get(card.id))
    },
    [sizes, pathBase, pathMoved],
  )

  /**
   * 选中卡片的包围盒（世界坐标，多选才有）。它是「整块拖动」的抓手：
   * 框选完以后按在框里任意位置（哪怕落在空白上）都能把这一批一起挪。
   */
  const selectionBox = React.useMemo(() => {
    if (selection.size < 2) return null
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const id of selection) {
      const card = cardsById.get(id)
      if (!card || !shown.has(id)) continue
      const r = rectOf(card)
      if (r.x < x0) x0 = r.x
      if (r.y < y0) y0 = r.y
      if (r.x + r.w > x1) x1 = r.x + r.w
      if (r.y + r.h > y1) y1 = r.y + r.h
    }
    if (!Number.isFinite(x0) || x1 - x0 <= 0 || y1 - y0 <= 0) return null
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }, [selection, cardsById, shown, rectOf])

  const applyMode = (next) => {
    setLearnMode(next)
    // 不再强制回第 1 站：当前卡在新档位里还看得见就留在原处（看不见时 indexOf 自然落回 0）
    mutate((draft) => {
      draft.settings = { ...(draft.settings || {}), learnMode: next }
    })
  }
  const cycleMode = (step) => {
    const at = MODES.findIndex((m) => m.id === learnMode)
    const from = at < 0 ? 0 : at
    const next = (from + (step || 1) + MODES.length) % MODES.length
    applyMode(MODES[next].id)
  }
  const modeIndex = Math.max(0, MODES.findIndex((m) => m.id === learnMode))
  const modeLabel = (MODES[modeIndex] || MODES[MODES.length - 1]).label
  // 窄屏只留图标，而「高亮/不亮」只能分出「是不是全文」——四档得有个角标，
  // 否则一级/二级/三级在手机上长得一模一样（title 在触摸上不显示）。
  const modeIcon = h(
    'span',
    { style: { position: 'relative', display: 'inline-flex', alignItems: 'center' } },
    h(Icon, { name: 'eye', size: 18 }),
    h(
      'span',
      {
        style: {
          position: 'absolute',
          top: -6,
          right: -8,
          minWidth: 14,
          height: 14,
          padding: '0 3px',
          borderRadius: 7,
          boxSizing: 'border-box',
          background: '#7aa2ff',
          color: '#0d0d0f',
          fontSize: 9,
          lineHeight: '14px',
          fontWeight: 700,
          textAlign: 'center',
        },
      },
      modeLabel.slice(0, 1),
    ),
  )
  /** 轻提示：2.4 秒后自己消失。 */
  const flashMessage = (text) => {
    clearTimeout(flashTimer.current)
    setFlash(text)
    flashTimer.current = setTimeout(() => setFlash(null), 2400)
  }
  React.useEffect(() => () => clearTimeout(flashTimer.current), [])
  /* ------------------------------------------------------------ 自动排版 */

  // 开关存在导图里（`doc.settings.autoLayoutOn`，退出再进也记得）。
  //   关（默认）：「排版」只排这一次 —— 之后新建 / 删除 / 收起展开都不许动位置，
  //               手摆的就是手摆的。
  //   开：上面这些**结构性改动**做完就自动重排；新建、删除要等退出编辑模式再排，
  //       免得把正在打字的卡片从光标底下挪走。
  // 走 ref 而不是直接读 doc：下面几个 useCallback 依赖很少，直接读会读到旧闭包。
  const autoRef = React.useRef(false)
  autoRef.current = Boolean(doc.settings && doc.settings.autoLayoutOn) && !(pathOn && pathOnly)
  const autoSizesRef = React.useRef(sizes)
  autoSizesRef.current = sizes
  /** 按当前样式把 draft 里每张卡的坐标重排一遍（收起的分支不占位，由 layouts.js 负责）。 */
  const reflowDraft = (draft) => {
    const pos = layoutCards(layoutStyleOf(draft.settings), draft.cards, draft.edges || [], autoSizesRef.current)
    for (const card of draft.cards) {
      const p = pos.get(card.id)
      if (!p) continue
      card.x = Math.round(p.x)
      card.y = Math.round(p.y)
    }
  }
  /** 自动排版开着就顺手重排：给「操作一完成就能排」的动作（收起 / 展开 / 删除 / 复制）用。 */
  const reflowIfAuto = (draft) => {
    if (autoRef.current) reflowDraft(draft)
  }
  // 新建的卡等「退出编辑」再排（边打字边重排，卡片会从光标底下跑掉）；
  // 图片 / 绘图这类不进入编辑模式的新卡，等它量出真实尺寸再排。
  const pendingEditRef = React.useRef(null)
  const pendingMeasureRef = React.useRef(null)
  const centerRef = React.useRef(() => {})

  /**
   * 「排版别把画面甩出去」：先记住**画面正中那张卡**（还有它此刻的坐标），
   * 排完再按它的位移把视野平移回去——那张卡就还在原来的屏幕上，
   * 只改平移、**缩放一律不动**（以前排完会 fit 一次，缩放跟着跳）。
   * 返回 null = 视野里一张卡都没有（空图），那就不动视野。
   */
  const viewAnchorRef = React.useRef(() => null)
  viewAnchorRef.current = () => {
    const host = hostRef.current
    if (!host) return null
    const v = viewState.current
    const cx = (host.clientWidth || 900) / 2
    const cy = (host.clientHeight || 600) / 2
    let best = null
    let bestD = Infinity
    for (const card of doc.cards || []) {
      if (!shown.has(card.id)) continue
      const r = rectOf(card)
      // 卡片在屏幕上的矩形：画布用 transform 平移 + 缩放，这里按同一套换算
      const x0 = r.x * v.zoom + v.x
      const y0 = r.y * v.zoom + v.y
      const dx = Math.max(x0 - cx, 0, cx - (x0 + r.w * v.zoom))
      const dy = Math.max(y0 - cy, 0, cy - (y0 + r.h * v.zoom))
      const d = Math.hypot(dx, dy)
      if (d < bestD) {
        bestD = d
        best = { id: card.id, x: r.x, y: r.y }
      }
    }
    return best
  }
  /** 把锚点那张卡放回排版前的屏幕位置（只平移）。它被收起 / 删掉时就不动视野。 */
  const trackCard = React.useCallback((anchor) => {
    const host = hostRef.current
    if (!host || !anchor) return
    const card = (doc.cards || []).find((c) => c.id === anchor.id)
    // 收起会把那张卡藏起来：它现在停在「停车位」上，追过去等于把视野甩到图外，不如不动
    if (!card || !shown.has(card.id)) return
    // 走到这儿就是「排版把画面带走」：手动排版、自动排版、AI 建图后的那次自动排版。
    // 哪怕最后 dx/dy 是 0（排完正好没挪），也算画布动过一次 —— 空图引导该收了
    markCanvasMoved()
    const v = viewState.current
    const now = rectOf(card)
    const dx = (now.x - anchor.x) * v.zoom
    const dy = (now.y - anchor.y) * v.zoom
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
    setView({ x: v.x - dx, y: v.y - dy, zoom: v.zoom })
  }, [doc.cards, rectOf, shown])
  const trackRef = React.useRef(() => {})
  trackRef.current = trackCard

  /**
   * 自动排版开着时的一次结构性改动：记下锚点 → 改数据（里面顺手重排）→ 排完追回去。
   * 开关关着就没有重排，视野本来也不该动。
   */
  const mutateWithTracking = (fn, opts) => {
    const anchor = autoRef.current ? viewAnchorRef.current() : null
    mutate(fn, opts)
    if (anchor) setTimeout(() => trackRef.current(anchor), 80)
  }

  React.useEffect(() => {
    if (editingId) return
    const pending = pendingEditRef.current
    if (!pending) return
    pendingEditRef.current = null
    // 空卡在退出编辑时会被 commitEdit 收走：这张卡没了，也就没有「新建」这回事
    if (!autoRef.current || !cardsById.has(pending.id)) return
    // 自动重排不进撤销栈：Ctrl+Z 该退的是「新建了这张卡」本身，而不是先退一次坐标
    mutate((draft) => reflowDraft(draft), { history: false })
    // 等新坐标渲染完再居中（centerRef 每帧都指向最新的 centerCard）
    setTimeout(() => centerRef.current(pending.id), 80)
  }, [editingId])
  React.useEffect(() => {
    const id = pendingMeasureRef.current
    if (!id || !sizes.has(id)) return
    pendingMeasureRef.current = null
    if (!autoRef.current) return
    mutate((draft) => reflowDraft(draft), { history: false })
    setTimeout(() => centerRef.current(id), 80)
  }, [sizes])

  // 收起 / 展开：只改这一张卡的 collapsed —— 排不排版看自动开关，
  // 收起的那棵子树由 layouts.js 从排版树里摘掉，所以「收起就不留位置、
  // 展开又把位置要回来」是同一条规矩的两面。
  const toggleCollapse = (id) => {
    mutateWithTracking((draft) => {
      const card = draft.cards.find((c) => c.id === id)
      if (!card) return
      card.collapsed = !card.collapsed
      reflowIfAuto(draft)
    })
  }
  const revealCard = (id) => {
    setRevealed((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }
  const toggleNote = (id) => {
    setNoteOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const markCard = (id, state) => {
    mutate((draft) => {
      const card = draft.cards.find((c) => c.id === id)
      if (!card) return
      // 再点一次同一个评价 = 撤销；旧版的 review 视为「有疑问」
      const current = isDoubtCard(card) ? 'doubt' : card.state === 'mastered' ? 'mastered' : 'none'
      if (current === state) {
        card.state = 'none'
        card.review = null
        return
      }
      card.state = state
      // 不再写 SM-2 排期：掌握只有「有疑问 / 已掌握」两种标记
      card.review = null
    })
  }
  const goToPath = (id) => {
    if (id) setPathCurrent(id)
  }
  const stepPath = (delta) => {
    // 推导按「层」走：一层可能有好几张（同一层的多个推导分支一起亮）
    if (pathMode === 'derive') {
      if (!deriveLayerViews.length) return
      setPathLayerAt(clamp(deriveLayerIndex + delta, 0, deriveLayerViews.length - 1))
      return
    }
    if (!pathIds.length) return
    goToPath(pathIds[clamp(pathIndex + delta, 0, pathIds.length - 1)])
  }
  /**
   * 右键卡片 → 路径：
   * - 脉络：沿主干入边一路向上到最上面的祖先，得到 [最上面的祖先, …, 所选卡片]。
   * - 推导：沿「推导」支线按箭头方向逐层往下（同一层的多个分支算一层，一起展现）；
   *   这张卡没有向外的推导线时，逆着箭头回溯前置。
   */
  const startPath = (cardId, mode) => {
    if (!cardId) return
    // 从 AI 学习模式切到普通路径：先退出学习态（否则每一站还会继续自动讲解）
    exitLearnPath()
    // 新路径的收拢布局重新算，上一轮的临时拖动不要带过来
    setPathMoved(null)
    if (mode === 'derive') {
      const result = deriveLayers(doc.cards || [], doc.edges || [], cardId)
      if (!result || result.layers.length < 2) {
        flashMessage('这张卡没有推导支线')
        return
      }
      setPathMode('derive')
      setPathLayers(result.layers)
      setPathLayerAt(0)
      setPathSeq(null)
      setPathOn(true)
      setPathToken((n) => n + 1)
      flashMessage((result.direction === 'backward' ? '逆着推导箭头往回走：' : '推导：') + result.layers.length + ' 层')
      return
    }
    const seq = ancestryIds(doc.cards || [], doc.edges || [], cardId)
    if (!seq.length) return
    setPathMode('thread')
    setPathLayers(null)
    setPathSeq(seq)
    setPathCurrent(seq[0])
    setPathOn(true)
    setPathToken((n) => n + 1)
    flashMessage(seq.length > 1 ? '脉络：' + seq.length + ' 站' : '这张卡没有向上的主干连线')
  }
  /**
   * 右键卡片 → 路径 → AI 学习模式。
   * 路径的算法按卡片类型分：
   * - 标题卡：「这个标题下面的一整棵主干」（自己 + 先序遍历的所有后代），一节一节往下讲；
   * - 正文卡：就是「脉络」——从最上面的祖先一路到这张卡，按来路讲。
   * 进模式后每到一站就请 AI 面板自动讲一段，用户可以接着追问。
   */
  const startLearnPath = async (cardId) => {
    const card = (doc.cards || []).find((c) => c.id === cardId)
    if (!card) return
    const seq = learnPathIds(doc.cards || [], doc.edges || [], cardId)
    if (!seq.length) {
      flashMessage('这张卡没有可以讲的主干路径')
      return
    }
    // 上次讲到哪儿：路径完全一致才续，改过图就从头走
    let at = 0
    try {
      const saved = await onLearnGet?.(pathKeyOf(seq))
      if (
        saved &&
        Array.isArray(saved.ids) &&
        saved.ids.length === seq.length &&
        saved.ids.every((sid, i) => sid === seq[i])
      ) {
        at = Math.max(0, Math.min(seq.length - 1, Number(saved.index) || 0))
      }
    } catch {
      /* 读不到进度就从第一站开始 */
    }
    // 已经标了「已掌握」的站直接跳过（跳过不等于走完：最后一站永远停）
    const mastered = (cid) => String(((doc.cards || []).find((c) => c.id === cid) || {}).state || 'none') === 'mastered'
    while (at < seq.length - 1 && mastered(seq[at])) at += 1
    setPathMoved(null)
    setPathMode('thread')
    setPathLayers(null)
    setPathSeq(seq)
    setPathOn(true)
    setLearnPath(true)
    learnStation.current = null
    prefetched.current = ''
    // 站点可能是被档位藏起来的深层卡：进模式先切「全文」，退出时还原（只改本机状态，不写文件）
    if (learnMode !== 'full') {
      learnModeBefore.current = learnMode
      setLearnMode('full')
    }
    setPathCurrent(seq[at])
    setPathToken((n) => n + 1)
    flashMessage(
      at > 0
        ? 'AI 学习：从第 ' + (at + 1) + ' 站继续（共 ' + seq.length + ' 站）'
        : 'AI 学习：' + seq.length + ' 站，讲到哪张卡就自动讲',
    )
  }
  const exitLearnPath = () => {
    if (!learnPath) return
    setLearnPath(false)
    learnStation.current = null
    // 进模式时强制切了「全文」，退出还原成原来的档位
    if (learnModeBefore.current) {
      setLearnMode(learnModeBefore.current)
      learnModeBefore.current = null
    }
  }
  const closePath = () => {
    exitLearnPath()
    setPathOn(false)
    setPathSeq(null)
    setPathLayers(null)
    setPathMode('thread')
    setPathLayerAt(0)
    // 关路径必须回到「显示全部」，否则被路径裁掉的卡片会一直看不见
    setPathOnly(false)
    setPathMoved(null)
  }
  /**
   * 把「一层」卡片带进视野：整层取包围盒居中，只有塞不下才缩小（不主动放大，
   * 免得每走一步缩放都跳一下）。和 focusCard 一样不选中卡片。
   */
  const focusLayer = React.useCallback(
    (ids) => {
      const host = hostRef.current
      if (!host || !ids.length) return
      const rects = ids.map((id) => cardsById.get(id)).filter(Boolean).map((card) => rectOf(card))
      if (!rects.length) return
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -Infinity
      let y1 = -Infinity
      for (const r of rects) {
        x0 = Math.min(x0, r.x)
        y0 = Math.min(y0, r.y)
        x1 = Math.max(x1, r.x + r.w)
        y1 = Math.max(y1, r.y + r.h)
      }
      const wid = host.clientWidth || 900
      const hgt = host.clientHeight || 600
      const pad = 90
      const fitZoom = Math.min((wid - pad) / Math.max(1, x1 - x0), (hgt - pad) / Math.max(1, y1 - y0))
      const zoom = clamp(Math.min(viewState.current.zoom, fitZoom), 0.2, 2.6)
      setView({
        x: wid / 2 - ((x0 + x1) / 2) * zoom,
        y: hgt / 2 - ((y0 + y1) / 2) * zoom,
        zoom,
      })
      setSelection(new Set())
    },
    [cardsById, rectOf, setSelection],
  )
  // 层内容放进 ref：effect 只按「第几层 / 开没开」重跑，拖卡时 doc 每帧都变也不会把视野拽回去
  const deriveCardsRef = React.useRef([])
  deriveCardsRef.current = deriveLayerCards
  const focusLayerRef = React.useRef(focusLayer)
  focusLayerRef.current = focusLayer
  React.useEffect(() => {
    if (!pathOn) return
    if (pathMode === 'derive') {
      if (deriveCardsRef.current.length) focusLayerRef.current(deriveCardsRef.current)
      return
    }
    if (pathCurId) {
      // select: false —— 路径只负责把人带到这一站，不代替用户「点选」这张卡
      focusRef.current(pathCurId, { select: false })
    }
    // 依赖里不要放 pathIds / deriveLayerViews：拖卡每帧都 mutate，序列一换就会「每帧把视口拉回当前站」
  }, [pathOn, pathMode, pathCurId, deriveLayerIndex, pathToken])
  // 刚切到「只看路径」：把收拢后的整块带进视野（只缩不放），一步看到整条路径
  React.useEffect(() => {
    if (!pathOn || !pathOnly) return
    const base = pathBaseRef.current
    if (!base || !base.size) return
    focusLayerRef.current([...base.keys()])
  }, [pathOn, pathOnly, pathToken, pathMode])
  // 路径的键盘快捷键：[ / ] 上下一站（焦点在输入控件里时让给控件）
  React.useEffect(() => {
    if (!pathOn) return
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      // 编辑卡片的正文是 contenteditable：打 `[` 是在写内容，不是走站
      if (e.target && e.target.isContentEditable) return
      if (editingId) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === ']') {
        e.preventDefault()
        stepPath(1)
      } else if (e.key === '[') {
        e.preventDefault()
        stepPath(-1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pathOn, pathMode, pathIds, pathIndex, deriveLayerIndex, deriveLayerViews.length, editingId])


  /* ------------------------------------------------------------ 视口 */

  const toWorld = React.useCallback((clientX, clientY) => {
    const host = hostRef.current
    if (!host) return { x: 0, y: 0 }
    const rect = host.getBoundingClientRect()
    const v = viewState.current
    return { x: (clientX - rect.left - v.x) / v.zoom, y: (clientY - rect.top - v.y) / v.zoom }
  }, [])

  // 画布可视尺寸：连线标注落在「可见的那一段」上，窗口/分栏一变化就得重算
  React.useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    const report = () => {
      const w = host.clientWidth
      const hgt = host.clientHeight
      setHostSize((prev) => (prev.w === w && prev.h === hgt ? prev : { w, h: hgt }))
    }
    report()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(report)
    ro.observe(host)
    return () => ro.disconnect()
  }, [])

  /**
   * 暴露给编辑器（Editor）的两个能力：
   *   addFigure —— 「绘图 → 添加到画布」：编辑器把画好的 PNG 交进来，由画布决定落在哪。
   *     位置取当前视野正中央 —— 只有画布知道视口多大、现在平移到哪儿了。
   *     中心已经被卡片占住时，按一格的步长让开（最多半屏），别让新图卡直接压在人家的卡上。
   *   focusCard —— 顶栏的搜索框命中后要「把这站居中」，同样只有画布知道视口多大。
   */
  const placeRef = React.useRef(null)
  placeRef.current = { cardsById, rectOf }

  React.useEffect(() => {
    if (!apiRef) return undefined
    apiRef.current = {
      // 讲解框：AI 讲解「收进讲解」之后由 Editor 调它，直接把框打开，用户马上看到
      openNote: (id) => {
        if (!id) return
        setNoteOpen((prev) => {
          const next = new Set(prev)
          next.add(id)
          return next
        })
      },
      addFigure: (image, opts = {}) => {
        if (!image) return null
        const host = hostRef.current
        const rect = host ? host.getBoundingClientRect() : { width: 900, height: 600 }
        const v = viewState.current
        const cx = (rect.width / 2 - v.x) / v.zoom
        const cy = (rect.height / 2 - v.y) / v.zoom
        const w = 392
        const hgt = 318
        const spot = placeRef.current || { cardsById: new Map(), rectOf: null }
        const others = spot.rectOf ? [...spot.cardsById.values()].map((card) => spot.rectOf(card)) : []
        const clash = (px, py) =>
          others.some((r) => px < r.x + r.w + 16 && px + w + 16 > r.x && py < r.y + r.h + 16 && py + hgt + 16 > r.y)
        let x = Math.round(cx - w / 2)
        let y = Math.round(cy - hgt / 2)
        const step = 40
        const offsets = [
          [0, 0],
          [w + step, 0],
          [0, hgt + step],
          [w + step, hgt + step],
          [-w - step, 0],
          [0, -hgt - step],
          [-w - step, -hgt - step],
          [w + step, -hgt - step],
          [-w - step, hgt + step],
        ]
        for (const [dx, dy] of offsets) {
          if (!clash(x + dx, y + dy)) {
            x += dx
            y += dy
            break
          }
        }
        const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4)
        mutate((draft) => {
          draft.cards.push({
            id,
            level: 0,
            type: 'figure',
            x,
            y,
            w,
            h: hgt,
            autoSize: true,
            text: String(opts.title || '绘图').slice(0, 80),
            image,
            tags: [],
            state: 'none',
            collapsed: false,
            source: null,
            createdBy: 'user',
          })
        })
        setSelection(new Set([id]))
        setEditingId(null)
        // 绘图卡也是「新建」：还没被量过，等量完再重排 + 居中（自动排版开着时）
        if (autoRef.current) pendingMeasureRef.current = id
        return id
      },
      // 搜索框在顶栏（Editor 那一层），它只需要「把这张卡居中」这一个能力；
      // 走 focusRef 而不是直接引用 focusCard，省得把这个 effect 的依赖写宽
      focusCard: (cardId, opts) => focusRef.current(cardId, opts),
      // 宿主那边的写入（AI 改图）同步过来之后，Editor 用它在画布上飘一句「已同步」
      flash: (text) => flashMessage(String(text || '')),
      // 换完排版样式后整张图可能跑出视野：Editor 调它做一次整图适配
      fit: (opts) => {
        if (fitRef.current) fitRef.current(opts)
      },
      // 手动排版（顶栏「排版」/ 自动开关）前后：先 takeAnchor，排完 trackTo 把画面追回去。
      // 走 ref：这两个能力每帧都跟着 doc / 视野重算，直接引用会拿到旧闭包。
      takeAnchor: () => viewAnchorRef.current(),
      trackTo: (anchor) => trackRef.current(anchor),
    }
    return () => {
      apiRef.current = null
    }
  }, [apiRef, mutate, setSelection, setEditingId])

  const focusCard = React.useCallback((id, opts = {}) => {
    const card = (doc.cards || []).find((c) => c.id === id)
    if (!card) return
    const host = hostRef.current
    if (!host) return
    const rect = rectOf(card)
    const v = viewState.current
    const hgt = host.clientHeight || 600
    const wid = host.clientWidth || 900
    setView({ x: wid / 2 - (rect.x + rect.w / 2) * v.zoom, y: hgt / 2 - (rect.y + rect.h / 2) * v.zoom, zoom: v.zoom })
    // 学习路径只是「走到这一站」：不选中，否则触摸设备（含 pocket 外部接入）
    // 会因为「选中恰好一张卡」弹出和单击一样的操作条
    setSelection(opts.select === false ? new Set() : new Set([id]))
  }, [doc.cards, rectOf, setSelection])
  focusRef.current = focusCard

  /**
   * 把一张卡平移到画布正中，**缩放不变**（自动排版重排完，让刚建的那张卡立刻在眼前）。
   * 和 focusCard 的区别：不动选中（刚打完字的卡本来就选着，不该被清掉）。
   */
  const centerCard = React.useCallback((id) => {
    const card = (doc.cards || []).find((c) => c.id === id)
    const host = hostRef.current
    if (!card || !host) return
    // 自动排版把刚建的那张卡带到画面中间：画面挪了，空图引导也收掉
    markCanvasMoved()
    const rect = rectOf(card)
    const v = viewState.current
    const hgt = host.clientHeight || 600
    const wid = host.clientWidth || 900
    setView({ x: wid / 2 - (rect.x + rect.w / 2) * v.zoom, y: hgt / 2 - (rect.y + rect.h / 2) * v.zoom, zoom: v.zoom })
  }, [doc.cards, rectOf])
  centerRef.current = centerCard

  const fit = React.useCallback((opts = {}) => {
    const host = hostRef.current
    if (!host) return
    const node = host.querySelector('[data-card-id]')
    if (!node) return
    // 直接从渲染结果取尺寸：测量表可能还没补全（公式/字体晚一帧），按它算会把底部切掉
    let layer = node
    while (layer.parentElement && layer.parentElement !== host) layer = layer.parentElement
    const lr = layer.getBoundingClientRect()
    const hr = host.getBoundingClientRect()
    const v = viewState.current
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let root = null
    for (const el of host.querySelectorAll('[data-card-id]')) {
      const r = el.getBoundingClientRect()
      const x0 = (r.left - lr.left) / v.zoom
      const y0 = (r.top - lr.top) / v.zoom
      const x1 = x0 + r.width / v.zoom
      const y1 = y0 + r.height / v.zoom
      if (x0 < minX) minX = x0
      if (y0 < minY) minY = y0
      if (x1 > maxX) maxX = x1
      if (y1 > maxY) maxY = y1
      // 树根：最靠左的那张（同一列取最上），放大显示时以它为锚点
      if (!root || x0 < root.x - 1 || (Math.abs(x0 - root.x) <= 1 && y0 < root.y)) root = { x: x0, y: y0, h: y1 - y0 }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return
    const b = { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }
    // 适配把画面整个挪了一次 —— 和拖动一样算「画布动过」（空图引导该收了）。
    // 唯一例外是打开图时那次自动适配：它每次都跑，传 auto:true 不算人动过
    if (!opts.auto) markCanvasMoved()
    const pad = 80
    const natural = Math.min((hr.width - pad) / b.w, (hr.height - pad) / b.h)
    // minZoom：图太大时不要缩到看不清，宁可只露出左上角，从根开始看
    const minZoom = Number(opts.minZoom) || 0.2
    const z = clamp(natural, minZoom, 1)
    if (natural <= minZoom + 0.001) {
      const anchor = root || { x: b.x, y: b.y, h: b.h }
      setView({ x: 64 - anchor.x * z, y: hr.height / 2 - (anchor.y + anchor.h / 2) * z, zoom: z })
      return
    }
    setView({ x: (hr.width - b.w * z) / 2 - b.x * z, y: (hr.height - b.h * z) / 2 - b.y * z, zoom: z })
  }, [])

  // Agent 写完图后，服务端只有估算尺寸：等浏览器量完再按真实尺寸重排一次。
  // 排多大范围由服务端写下的 `settings.autoLayoutIds` 决定：
  //   有值 = AI 另开了一棵（几棵）新树 → 只排这几棵树，整块摆到已有内容右边 / 下面；
  //   没值 = 并进了现有体系 → 整张图重排。
  const fitRef = React.useRef(() => {})
  const autoLaidRef = React.useRef(false)
  // 一轮排完（autoLayout 被自己关掉）才允许下一轮。以前这个标记一置真就再也不复位，
  // 同一张图里第二次生成 / AI 再加图就不会自动排版了。
  React.useEffect(() => {
    if (!(doc.settings && doc.settings.autoLayout)) autoLaidRef.current = false
  }, [doc.settings])
  React.useEffect(() => {
    if (autoLaidRef.current) return
    if (!(doc.settings && doc.settings.autoLayout)) return
    const cards = doc.cards || []
    if (!cards.length) return
    const scopeIds = Array.isArray(doc.settings.autoLayoutIds) ? doc.settings.autoLayoutIds : []
    const scope = scopeIds.length ? new Set(scopeIds) : null
    // 只等「看得见的那些」量完：被收起藏起来的卡画布上根本没有节点，永远不会被量，
    // 等它们等于这张图从此再也排不了（以前是 sizes.size < cards.length，正好卡在这里）。
    // 只排新树时只等这棵树自己的卡——整张图几百张卡已经量过，再等一遍纯属拖时间。
    for (const card of cards) {
      if (scope && !scope.has(card.id)) continue
      if (learning.visible.has(card.id) && !sizes.has(card.id)) return
    }
    autoLaidRef.current = true
    // 整图重排前先记下画面正中那张卡：排完按它的位移把视野平移回去（缩放不动）
    const anchor = scope ? null : viewAnchorRef.current()
    const style = layoutStyleOf(doc.settings)
    const pos = layoutCards(style, cards, doc.edges || [], sizes, scope ? { onlyTreeOf: scope } : undefined)
    mutate((draft) => {
      for (const card of draft.cards) {
        const p = pos.get(card.id)
        if (!p) continue
        card.x = Math.round(p.x)
        card.y = Math.round(p.y)
        delete card.needsLayout
      }
      // 顺手把样式记下来（和「排版」按钮写的是同一个键）：下次重排 / 收起展开时按它算
      const next = { ...(draft.settings || {}), autoLayout: false, layoutStyle: style }
      delete next.autoLayoutIds
      draft.settings = next
    })
    if (!scope) {
      // 有卡可追就追（不缩放）；画布上原来一张卡都没有（AI 从零建图）时没有锚点，
      // 这时候才做一次整图适配，否则新图可能落在视野外，什么都看不见
      if (anchor) setTimeout(() => trackRef.current(anchor), 80)
      else setTimeout(() => fitRef.current && fitRef.current({ minZoom: 0.5 }), 60)
      return
    }
    // 新树按规则排在已有内容右边（`down` 样式在下面），很可能正好在视野外：
    // 一整棵都看不见时把它挪到画面中间（缩放不动），不用用户自己去满画布找。
    const host = hostRef.current
    if (!host) return
    const v = viewState.current
    const wid = host.clientWidth || 900
    const hgt = host.clientHeight || 600
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const card of cards) {
      const p = pos.get(card.id)
      if (!p) continue
      const s = sizes.get(card.id) || { w: Number(card.w) || 240, h: Number(card.h) || 60 }
      if (p.x < x0) x0 = p.x
      if (p.y < y0) y0 = p.y
      if (p.x + s.w > x1) x1 = p.x + s.w
      if (p.y + s.h > y1) y1 = p.y + s.h
    }
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) return
    const wl = -v.x / v.zoom
    const wt = -v.y / v.zoom
    if (x0 > wl + wid / v.zoom || y0 > wt + hgt / v.zoom || x1 < wl || y1 < wt) {
      // 新树比视口还大就顺手缩到装得下（最小 0.18），否则保持当前缩放只平移
      const z = Math.max(0.18, Math.min(v.zoom, (wid - 80) / Math.max(1, x1 - x0), (hgt - 80) / Math.max(1, y1 - y0)))
      // AI 建完新树把视野挪过去了：这也算画布动过（空图引导该收了）
      markCanvasMoved()
      setView({ x: wid / 2 - ((x0 + x1) / 2) * z, y: hgt / 2 - ((y0 + y1) / 2) * z, zoom: z })
    }
  }, [doc.settings, doc.cards, doc.edges, sizes, mutate, learning.visible])
  fitRef.current = fit
  // 自动适配：只在「文档没存过视图 + 用户还没手动动过」时做，
  // 跟着测量结果再对齐几次——KaTeX 和字体量大后会撑高卡片
  const autoViewRef = React.useRef(view.zoom === 1 && view.x === 0 && view.y === 0)
  const movedRef = React.useRef(false)
  /** 用户自己动了画布（平移 / 滚轮 / 捏合 / 缩放按钮）：停掉「打开图时那次自动适配」，也收掉空图引导。 */
  const markMoved = () => {
    movedRef.current = true
    markCanvasMoved()
  }
  React.useEffect(() => {
    if (!autoViewRef.current || movedRef.current) return
    if (!(doc.cards || []).length) return
    const timer = setTimeout(() => {
      // auto: 打开图时这次自动适配不算「人动过画布」，否则新图的空图引导一进来就被收掉了
      if (!movedRef.current) fit({ minZoom: 0.55, auto: true })
    }, 80)
    return () => clearTimeout(timer)
  }, [sizes, doc.cards, fit])

  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    // 画布里的浮层自己带滚动区（固定尺寸卡的编辑正文、符号库的符号网格、窄屏抽屉）：
    // 指针落在 `[data-mm-wheel]` 里时，滚轮归它们翻页，不缩放画布。
    // 不 preventDefault 浏览器就会照常滚那个 div；滚到底后继续滚也不缩放（不然拖到底那一下会突然放大）。
    const ownsWheel = (target) => Boolean(target && target.closest && target.closest('[data-mm-wheel]'))
    const onWheel = (e) => {
      if (ownsWheel(e.target)) return
      e.preventDefault()
      const rect = host.getBoundingClientRect()
      const px = e.clientX - rect.left
      const py = e.clientY - rect.top
      const v = viewState.current
      markMoved()
      const factor = Math.exp(-e.deltaY * 0.0016)
      const z = clamp(v.zoom * factor, 0.18, 2.6)
      setView({ x: px - (px - v.x) * (z / v.zoom), y: py - (py - v.y) * (z / v.zoom), zoom: z })
    }
    host.addEventListener('wheel', onWheel, { passive: false })
    return () => host.removeEventListener('wheel', onWheel)
  }, [])

  /* ------------------------------------------------------------ 多指与捏合 */
  // 手机上没有滚轮，缩放只能靠捏合。这里只做两件事：
  //   ① 数一下屏幕上有几根手指；② 第二根进场时，把正在进行的单指手势作废。
  // 为什么必须作废：单指逻辑（拖卡、框选、连线、长按）都假设「一根手指」，
  // 第二根来了还继续按旧的算，结果是卡片乱飞、框选乱画。
  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined

    const endPinch = () => {
      const session = pinchRef.current
      if (!session) return
      pinchRef.current = null
      try {
        session.cleanup()
      } catch {
        /* 忽略 */
      }
    }

    /** 把当前单指手势全部作废，并把手滑到一半的卡片放回原位。 */
    const cancelSingleFinger = () => {
      if (longPressRef.current) longPressRef.current.cancel()
      const drag = dragRef.current
      if (drag) {
        if (drag.temp) {
          // 只看路径时的拖动只是临时显示位置，没有写文件，丢掉就行
          setPathMoved(null)
        } else if (drag.moved && drag.origins && drag.origins.length) {
          mutate((draft) => {
            for (const origin of drag.origins) {
              const target = draft.cards.find((c) => c.id === origin.id)
              if (target) {
                target.x = origin.x
                target.y = origin.y
              }
            }
          }, { history: false })
        }
        dragRef.current = null
      }
      setDragActive(false)
      setBox(null)
      setLinking(null)
      // 捏合不是点击：别让「捏完松开」被算成双击的第一下
      tapResetRef.current()
    }

    const startPinch = () => {
      const ids = [...pointersRef.current.keys()].slice(0, 2)
      const a = pointersRef.current.get(ids[0])
      const b = pointersRef.current.get(ids[1])
      if (!a || !b) return
      const rect = host.getBoundingClientRect()
      const toLocal = (p) => ({ x: p.x - rect.left, y: p.y - rect.top })
      const baseView = { ...viewState.current }
      const baseDistance = distanceBetween(toLocal(a), toLocal(b))
      if (!(baseDistance > 0)) return
      markMoved()
      const session = { cleanup: () => {} }
      pinchRef.current = session

      const onMove = (event) => {
        const tracked = pointersRef.current.get(event.pointerId)
        if (tracked) {
          tracked.x = event.clientX
          tracked.y = event.clientY
        }
        const live = [...pointersRef.current.keys()].slice(0, 2)
        const p1 = pointersRef.current.get(live[0])
        const p2 = pointersRef.current.get(live[1])
        if (!p1 || !p2) return
        const local1 = toLocal(p1)
        const local2 = toLocal(p2)
        const at = midpoint(local1, local2)
        setView(
          applyPinch({
            baseView,
            baseDistance,
            distance: distanceBetween(local1, local2),
            cx: at.x,
            cy: at.y,
          }),
        )
      }
      const cleanup = () => window.removeEventListener('pointermove', onMove)
      session.cleanup = cleanup
      window.addEventListener('pointermove', onMove)
    }

    const onDown = (event) => {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      const count = pointersRef.current.size
      if (count < 2) return
      cancelSingleFinger()
      endPinch()
      startPinch()
    }
    const onUp = (event) => {
      if (!pointersRef.current.has(event.pointerId)) return
      pointersRef.current.delete(event.pointerId)
      const count = pointersRef.current.size
      endPinch()
      if (count >= 2) startPinch()
    }
    const onBlur = () => {
      pointersRef.current.clear()
      endPinch()
    }

    // 捕获阶段：业务代码里有 stopPropagation，冒泡阶段会漏掉
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('blur', onBlur)
      endPinch()
      pointersRef.current.clear()
    }
  }, [mutate, setView])

  /* ------------------------------------------------------------ 触摸下的右键 */
  // 手机上长按会尝试弹系统菜单（iOS 是文字选择气泡，Android 是系统 contextmenu）。
  // 我们的长按已经在 450ms 时把自家菜单开出来了，所以触摸场景要把系统的那个吃掉。
  // 鼠标右键：单击照旧交给 onContextMenu（卡片 / 空白各自的菜单），只有「按住右键拖动平移」
  // 的那一次要拦下 —— 否则一松手菜单就弹出来，正好盖住刚平移过去的地方。
  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    const onContextMenu = (event) => {
      if (touchFirstRef.current) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      // rightPanRef.moved 兜住「按下就发 contextmenu」的平台；ctxSuppressRef 兜住松手后才发的
      if (rightPanRef.current.moved || Date.now() - ctxSuppressRef.current < 600) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    host.addEventListener('contextmenu', onContextMenu, true)
    return () => host.removeEventListener('contextmenu', onContextMenu, true)
  }, [])

  /* ------------------------------------------------------------ 编辑操作 */

  const setCardText = React.useCallback(
    (id, text) => {
      mutate((draft) => {
        const card = draft.cards.find((c) => c.id === id)
        if (!card) return
        card.text = text
        const m = /^(#{1,6})\s+/.exec(String(text || '').split('\n')[0] || '')
        card.level = m ? m[1].length : 0
      }, { history: false })
    },
    [mutate],
  )

  const focusEditor = React.useCallback((id, opts = {}) => {
    requestAnimationFrame(() => {
      const el = document.querySelector('[data-card-id="' + id + '"] [data-mm-editor]')
      if (!el) return
      const sel = window.getSelection()
      // 从符号面板回来时保留原光标；新建卡才把光标放末尾
      const keepCaret = opts.keepCaret && sel && sel.rangeCount && el.contains(sel.anchorNode)
      el.focus({ preventScroll: true })
      if (keepCaret) return
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      sel.removeAllRanges()
      sel.addRange(range)
    })
  }, [])

  const startEdit = React.useCallback(
    (id) => {
      pushHistory()
      editStartRef.current = Date.now()
      setSelection(new Set([id]))
      setEditingId(id)
      focusEditor(id)
    },
    [pushHistory, setSelection, setEditingId, focusEditor],
  )

  const commitEdit = React.useCallback(
    (id) => {
      // 刚创建/刚进入编辑时的失焦多半是 pointerup 的默认聚焦造成的，不是用户想收工
      if (Date.now() - (editStartRef.current || 0) < 350) {
        focusEditor(id)
        return
      }
      const card = cardsById.get(id)
      if (card && !String(card.text || '').trim()) {
        mutate((draft) => {
          draft.cards = draft.cards.filter((c) => c.id !== id)
          draft.edges = draft.edges.filter((e) => e.from !== id && e.to !== id)
        })
        setSelection(new Set())
      }
      setEditingId(null)
    },
    [cardsById, mutate, setEditingId, setSelection, focusEditor],
  )

  const deleteCards = React.useCallback(
    (ids) => {
      if (!ids.length) return
      const kill = new Set(ids)
      mutateWithTracking((draft) => {
        draft.cards = draft.cards.filter((c) => !kill.has(c.id))
        draft.edges = draft.edges.filter((e) => !kill.has(e.from) && !kill.has(e.to))
        // 清掉指向已删卡的脏引用：学习路径与「解释卡 → 原卡」
        draft.paths = (draft.paths || [])
          .map((path) => ({ ...path, cardIds: (path.cardIds || []).filter((cid) => !kill.has(cid)) }))
          .filter((path) => (path.cardIds || []).length > 0)
        // 路径进度按卡片 id 存：删卡时一起清，别留下指向幽灵卡片的键
        if (draft.settings && draft.settings.pathDone) {
          for (const id of kill) delete draft.settings.pathDone[id]
        }
        for (const card of draft.cards) {
          if (card.explainOf && kill.has(card.explainOf)) card.explainOf = null
        }
        // 自动排版开着：删卡也是一次结构性改动，删完就把空档合上
        reflowIfAuto(draft)
      })
      setSelection(new Set())
      setEditingId(null)
    },
    [mutate, setSelection, setEditingId],
  )

  /**
   * 新建卡片。`opts.linkKind = 'branch'` 时，从父卡连过去的是一条支线（默认「关联」）。
   * @returns {{ id: string, edgeId: string|null }}
   */
  const createCard = React.useCallback(
    (point, fromId, text, opts = {}) => {
      const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4)
      const branchLink = fromId && opts.linkKind === 'branch'
      const edgeId = fromId ? 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4) : null
      mutate((draft) => {
        draft.cards.push({
          id,
          level: 0,
          type: 'card',
          x: Math.round(point.x),
          y: Math.round(point.y),
          w: 240,
          h: 44,
          autoSize: true,
          text: text || '',
          tags: [],
          state: 'none',
          collapsed: false,
          image: null,
          source: null,
          createdBy: 'user',
        })
        if (fromId) {
          const edge = { id: edgeId, from: fromId, to: id, kind: branchLink ? 'branch' : 'tree', label: null }
          if (branchLink) {
            // 支线默认「关联」（无箭头虚线），种类由刚建完自动弹出的连线菜单改
            edge.type = DEFAULT_BRANCH_TYPE
            edge.dir = 'fwd'
          }
          draft.edges.push(edge)
        }
      })
      setSelection(new Set([id]))
      editStartRef.current = Date.now()
      setEditingId(id)
      focusEditor(id)
      // 自动排版开着的话，等这张卡打完字（退出编辑）、量出真实尺寸再重排 + 居中。
      // 这里只登记，排不排由那个 effect 按当时的开关状态决定（这个回调可能拿着旧闭包）。
      pendingEditRef.current = { id }
      // 新卡不在「路径」快照里，路径只看模式下会当场消失；建卡时自动回到显示全部
      setPathOnly(false)
      return { id, edgeId }
    },
    [mutate, setSelection, setEditingId, focusEditor],
  )

  /**
   * 两张已有卡片之间连线（主干 / 支线）。
   * 去重按「同一对卡片 + 同一大类」：主干和支线可以并存（支线是额外的关系），
   * 但两条主干 / 两条支线不重复连。返回已存在的那条，方便支线直接进设置。
   */
  const linkCards = React.useCallback(
    (fromId, toId, kind) => {
      const branchLink = kind === 'branch'
      const edgeId = 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4)
      let result = null
      mutate((draft) => {
        const samePair = (draft.edges || []).filter((x) => (x.from === fromId && x.to === toId) || (x.from === toId && x.to === fromId))
        const dup = samePair.find((x) => (branchLink ? !isTrunkEdge(x) : isTrunkEdge(x)))
        if (dup) {
          result = { id: dup.id, created: false }
          return
        }
        const edge = { id: edgeId, from: fromId, to: toId, kind: branchLink ? 'branch' : 'tree', label: null }
        if (branchLink) {
          edge.type = DEFAULT_BRANCH_TYPE
          edge.dir = 'fwd'
        }
        draft.edges.push(edge)
        result = { id: edgeId, created: true }
      })
      return result
    },
    [mutate],
  )

  /** 改一条连线的字段：种类 / 朝向。改回主干时把支线专用字段清干净。 */
  const patchEdge = React.useCallback(
    (id, patch) => {
      mutate((draft) => {
        const e = (draft.edges || []).find((x) => x.id === id)
        if (!e) return
        Object.assign(e, patch)
        if (e.kind === 'tree') {
          delete e.type
          delete e.dir
        }
      })
    },
    [mutate],
  )

  /* ------------------------------------------------------------ 键盘 */

  /** 从某张卡派生出新卡：child = 右侧子卡，sibling = 下方同级卡（共用同一个父卡）。 */
  const addRelative = React.useCallback(
    (id, kind) => {
      const card = cardsById.get(id)
      if (!card) return
      const r = rectOf(card)
      if (kind === 'child') {
        createCard({ x: r.x + r.w + 120, y: r.y }, id)
        return
      }
      const up = (doc.edges || []).find((e) => isTrunkEdge(e) && e.to === id)
      createCard({ x: r.x, y: r.y + r.h + 56 }, up ? up.from : null)
    },
    [cardsById, doc.edges, rectOf, createCard],
  )

  React.useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.code === 'Space') {
        spaceRef.current = true
        e.preventDefault()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        props.onUndo(e.shiftKey)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        if (onRequestSearch) onRequestSearch()
        return
      }
      // 只选中一张卡时：Enter 改字、Tab 长子卡、Shift+Enter 长同级
      const only = selection.size === 1 && !e.ctrlKey && !e.metaKey && !e.altKey ? [...selection][0] : null
      if (only && e.key === 'Tab') {
        e.preventDefault()
        addRelative(only, 'child')
        return
      }
      if (only && e.key === 'Enter') {
        e.preventDefault()
        if (e.shiftKey) addRelative(only, 'sibling')
        else startEdit(only)
        return
      }
      if (e.key === 'Escape') {
        // 「视图」那一行是常驻工具条（默认展开），不是浮层：Esc 不碰它，
        // 否则第一次按 Esc 只会把工具条收起来，用户想取消选中却像按了没反应
        // 符号面板开着时，Esc 只关面板，别顺手把编辑也收了
        if (symbolOpen) {
          setSymbolOpen(false)
          if (editingId) focusEditor(editingId, { keepCaret: true })
          return
        }
        // 路径条开着时，Esc 只退出路径，别顺手把选中也清了
        if (pathOn && !editingId) {
          closePath()
          return
        }
        setSelection(new Set())
        setEditingId(null)
        setMenu(null)
        setEdgeMenu(null)
        setHelpOpen(false)
      }
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault()
        setHelpOpen(true)
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selection.size) {
          e.preventDefault()
          deleteCards([...selection])
        }
      }
    }
    const onUp = (e) => {
      if (e.code === 'Space') spaceRef.current = false
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onUp)
    }
  }, [selection, props.onUndo, setSelection, setEditingId, addRelative, startEdit, deleteCards, symbolOpen, editingId, focusEditor, pathOn])


  /* ------------------------------------------------------------ 拖拽 */

  /**
   * 整块拖动：把 ids 里这些卡**当时**的坐标记下来，指针一移就一起挪。
   * 三条入口共用这一份：拖一张卡（选中的那批一起走）、框选后按在选区里拖、触摸按住拖。
   *
   * @param {Object} opts.onTap 按下没拖动就松手时回调（框选后「点一下选区外面」用来取消选中）
   */
  const startCardMove = (e, ids, opts = {}) => {
    if (!ids.length) return
    const start = toWorld(e.clientX, e.clientY)
    // 只看路径的收拢视图里：拖动只挪「显示位置」（pathMoved），不写文件
    const tempLayout = Boolean(pathBase)
    const origins = ids.map((cid) => {
      const c = cardsById.get(cid)
      const base = tempLayout && pathBase.get(cid)
      const moved = tempLayout && pathMoved && pathMoved.get(cid)
      const pos = moved || base
      if (pos) return { id: cid, x: pos.x, y: pos.y }
      return { id: cid, x: Number(c && c.x) || 0, y: Number(c && c.y) || 0 }
    })
    dragRef.current = { ids, start, origins, moved: false, pushed: false, temp: tempLayout }
    const move = (ev) => {
      const drag = dragRef.current
      if (!drag) return
      const p = toWorld(ev.clientX, ev.clientY)
      const dx = p.x - drag.start.x
      const dy = p.y - drag.start.y
      if (!drag.moved && Math.abs(dx) * viewState.current.zoom < 3 && Math.abs(dy) * viewState.current.zoom < 3) return
      if (!drag.pushed) {
        drag.pushed = true
        // 真拖起来了：所有卡片的「+」先收起来，别跟着鼠标一路闪
        setDragActive(true)
        if (!tempLayout) pushHistory()
      }
      drag.moved = true
      if (tempLayout) {
        setPathMoved((prev) => {
          const next = new Map(prev || [])
          for (const o of drag.origins) next.set(o.id, { x: Math.round(o.x + dx), y: Math.round(o.y + dy) })
          return next
        })
        return
      }
      mutate((draft) => {
        for (const o of drag.origins) {
          const target = draft.cards.find((c) => c.id === o.id)
          if (target) {
            target.x = Math.round(o.x + dx)
            target.y = Math.round(o.y + dy)
          }
        }
      }, { history: false })
    }
    const onMove = (ev) => {
      if (longPressRef.current) longPressRef.current.move(ev.clientX, ev.clientY)
      move(ev)
    }
    // 触摸：按住不动 = 这张卡的菜单（代替鼠标右键）。动了就自然取消。
    if (isTouchPointer(e)) {
      const longPress = createLongPress({
        onFire: ({ x, y }) => {
          window.removeEventListener('pointermove', onMove)
          dragRef.current = null
          menuAt(x, y)
        },
      })
      longPressRef.current = longPress
      longPress.start(e.clientX, e.clientY)
    }
    window.addEventListener('pointermove', onMove)
    // pointerup / pointercancel / lostpointercapture 都收：手机上手势一被打断就只发 cancel
    addReleaseListener(() => {
      window.removeEventListener('pointermove', onMove)
      if (longPressRef.current) {
        longPressRef.current.cancel()
        longPressRef.current = null
      }
      const moved = Boolean(dragRef.current && dragRef.current.moved)
      dragRef.current = null
      setDragActive(false)
      if (!moved && opts.onTap) opts.onTap()
    })
  }

  const beginDrag = (e, id) => {
    const card = cardsById.get(id)
    if (!card) return
    // 多指时不动卡片：第二根手指进来是为了捏合，不是为了让卡片跟着飞
    if (e.isPrimary === false) return
    let nextSelection = new Set(selection)
    if (e.shiftKey) {
      if (nextSelection.has(id)) nextSelection.delete(id)
      else nextSelection.add(id)
    } else if (!nextSelection.has(id)) {
      nextSelection = new Set([id])
    }
    setSelection(nextSelection)
    // 选中的那批一起走（框选出来的多张也一样，不用一张张挪）
    startCardMove(e, [...nextSelection].filter((x) => cardsById.has(x)))
  }

  /**
   * 从卡片右缘的「+ 主干 / + 支线」拖出一条线：
   * - 松手在另一张卡上 → 建对应类型的连线；支线建完就在松手处弹出「连线右键菜单」，
   *   默认是「关联」，点哪种就换成哪种（不用再开一个弹窗）
   * - 松手在空白处 → 建一张新卡并连线，直接进卡片编辑（这次不弹菜单，免得盖住正在打的字）
   */
  const beginLink = (e, fromId, kind) => {
    if (e.isPrimary === false) return
    const linkKind = kind === 'branch' ? 'branch' : 'tree'
    const start = toWorld(e.clientX, e.clientY)
    // blank 先按「不算空白」处理：还没移动时指针还在起点手柄上，不该立刻提示新建卡片
    setLinking({ fromId, from: start, to: start, kind: linkKind, targetId: null, blank: false })
    const move = (ev) => {
      const p = toWorld(ev.clientX, ev.clientY)
      // 指针压在哪张卡上 = 松手就能连过去；只给这张卡画「可松手」的圈。
      // 压不到任何卡（空白）= 松手会新建一张卡，给个提示。
      const hit = hitTest(p)
      const targetId = hit && hit.id !== fromId ? hit.id : null
      setLinking((cur) => (cur ? { ...cur, to: p, targetId, blank: !hit } : cur))
    }
    window.addEventListener('pointermove', move)
    addReleaseListener((ev, cancelled) => {
      window.removeEventListener('pointermove', move)
      setLinking(null)
      if (cancelled || !ev) return
      const p = toWorld(ev.clientX, ev.clientY)
      const hit = hitTest(p)
      if (hit && hit.id !== fromId) {
        const made = linkCards(fromId, hit.id, linkKind)
        // 支线：就在松手的地方弹右键菜单，种类默认「关联」（已存在的那条也顺手能改）
        if (made && linkKind === 'branch') setEdgeMenu({ x: ev.clientX, y: ev.clientY, id: made.id, auto: true })
        return
      }
      if (!hit) {
        const from = cardsById.get(fromId)
        const size = from ? rectOf(from) : { w: 240, h: 44 }
        createCard({ x: p.x, y: p.y - size.h / 2 }, fromId, undefined, { linkKind })
      }
    })
  }

  const hitTest = (point) => {
    for (let i = (doc.cards || []).length - 1; i >= 0; i--) {
      const c = doc.cards[i]
      // 看不见的卡不参与命中：否则会连到/双击到一张隐形卡
      if (!shown.has(c.id)) continue
      const r = rectOf(c)
      if (point.x >= r.x - 4 && point.x <= r.x + r.w + 4 && point.y >= r.y - 4 && point.y <= r.y + r.h + 4) return c
    }
    return null
  }

  /* ------------------------------------------------------------ 背景交互 */

  // 原生 dblclick 不可靠：卡片里的公式一重渲染，按下时的目标节点就没了，click/dblclick 直接丢失。
  // 这里自己按「两次按下 + 时间/位移接近 + 命中同一张卡」判定。
  const tapRef = React.useRef({ t: 0, x: 0, y: 0, id: null })
  tapResetRef.current = () => {
    tapRef.current = { t: 0, x: 0, y: 0, id: null }
  }
  const detectDoubleTap = (e) => {
    if (e.button !== 0) return false
    const target = e.target
    if (target.closest && target.closest('button, input, select, textarea, [data-mm-symbols], [data-mm-editor], [data-mm-mask], [data-mm-sheet], [data-mm-bar]')) return false
    const now = Date.now()
    const last = tapRef.current
    const p = toWorld(e.clientX, e.clientY)
    const card = hitTest(p)
    const id = card ? card.id : null
    const near = Math.abs(e.clientX - last.x) < 6 && Math.abs(e.clientY - last.y) < 6
    // 550ms：跟系统双击阈值一致，别比用户手速还严格
    // 只对卡片生效：双击空白不再新建卡片（空白双击 = 框选/点了空白，见 §onBackgroundDown）
    if (id && last.id === id && now - last.t < 550 && near) {
      tapRef.current = { t: 0, x: 0, y: 0, id: null }
      startEdit(id)
      return true
    }
    tapRef.current = { t: now, x: e.clientX, y: e.clientY, id }
    return false
  }

  /** 长按 / 右键的统一入口：命中卡片就给卡片菜单，否则给画布菜单。 */
  const menuAt = (clientX, clientY) => {
    const p = toWorld(clientX, clientY)
    const card = hitTest(p)
    if (card) setSelection(new Set([card.id]))
    setMenu({ x: clientX, y: clientY, id: card ? card.id : null, canvas: p })
    return card
  }

  /**
   * 触摸按下：手指/笔算触摸，鼠标要看「这台机器最近一次用的是不是触摸」。
   *
   * 关键：这里**同步**读 store，不用 useEnv().input —— 后者要等 React 下一次渲染
   * 才更新，于是「手机上第一次长按」会按鼠标处理、什么都不弹。
   */
  const isTouchPointer = (e) => {
    const type = (e && e.pointerType) || (e && e.nativeEvent && e.nativeEvent.pointerType)
    if (type === 'touch' || type === 'pen') return true
    if (type === 'mouse') return false
    return isTouchLike(inputNow())
  }

  const onBackgroundDown = (e) => {
    // 第二根手指不归单指逻辑管（捏合在「多指与捏合」那个 effect 里）
    if (e.isPrimary === false) return

    const touch = isTouchPointer(e)

    // 右键：按住拖动 = 平移画布；按下不动就松手 = 右键菜单（交给 onContextMenu，不动它）。
    // 阈值跟空格/Alt 那一套一样是 6px：手抖几像素不该把右键菜单吃掉。
    if (e.button === 2 && !touch) {
      rightPanRef.current = { moved: false }
      ctxSuppressRef.current = 0
      const start = { x: e.clientX, y: e.clientY }
      const base = { ...viewState.current }
      let cancelled = false
      const move = (ev) => {
        if (cancelled) return
        if (!rightPanRef.current.moved && Math.abs(ev.clientX - start.x) < 6 && Math.abs(ev.clientY - start.y) < 6) return
        if (!rightPanRef.current.moved) {
          rightPanRef.current.moved = true
          markMoved()
          // 平移也是手势：卡片滑过指针时别让「+」一路闪
          setDragActive(true)
          setMenu(null)
          setEdgeMenu(null)
        }
        setView({ x: base.x + (ev.clientX - start.x), y: base.y + (ev.clientY - start.y), zoom: base.zoom })
      }
      window.addEventListener('pointermove', move)
      addReleaseListener(() => {
        cancelled = true
        window.removeEventListener('pointermove', move)
        setDragActive(false)
        // 拖过就吃掉松手后的系统菜单；没拖过 = 单击右键，照常弹卡片/空白菜单
        if (rightPanRef.current.moved) ctxSuppressRef.current = Date.now()
      })
      return
    }

    if (e.button === 1) {
      // 中键不再参与平移（用户要求删掉）。只挡掉浏览器自己的中键自动滚动光标
      e.preventDefault()
      return
    }
    if (e.button !== 0) return

    if (detectDoubleTap(e)) return

    const target = e.target
    const onBlank = target === e.currentTarget || Boolean(target.dataset && target.dataset.canvasBackground)

    // 鼠标平移只有「空格 + 拖动」「Alt + 拖动」和「按住右键拖」；触摸只要按在空白上
    // （单指拖动是手机上唯一天然的平移手势）
    const panMode = spaceRef.current || e.altKey || (touch && onBlank)
    if (panMode) {
      e.preventDefault()
      movedRef.current = true
      const start = { x: e.clientX, y: e.clientY }
      const base = { ...viewState.current }
      let moved = false
      let cancelled = false
      let openedMenu = false
      const detachRef = { current: () => {} }

      const move = (ev) => {
        if (cancelled) return
        if (!moved && Math.abs(ev.clientX - start.x) < 6 && Math.abs(ev.clientY - start.y) < 6) return
        if (!moved) {
          setDragActive(true)
          // 真的拖动了才收空图引导：按下没动（点空白 / 长按菜单）不算
          markCanvasMoved()
        }
        moved = true
        setView({ x: base.x + (ev.clientX - start.x), y: base.y + (ev.clientY - start.y), zoom: base.zoom })
      }

      // 触摸：按住不动 450ms = 画布菜单（动了就自然取消，不会误触）
      if (touch && onBlank) {
        const longPress = createLongPress({
          onFire: ({ x, y }) => {
            cancelled = true
            openedMenu = true
            window.removeEventListener('pointermove', move)
            detachRef.current()
            menuAt(x, y)
          },
        })
        longPressRef.current = longPress
        longPress.start(e.clientX, e.clientY)
      }

      const onMove = (ev) => {
        if (longPressRef.current) longPressRef.current.move(ev.clientX, ev.clientY)
        move(ev)
      }
      window.addEventListener('pointermove', onMove)
      const detach = addReleaseListener(() => {
        cancelled = true
        window.removeEventListener('pointermove', onMove)
        setDragActive(false)
        if (longPressRef.current) {
          longPressRef.current.cancel()
          longPressRef.current = null
        }
        // 触摸：按下再抬起且没动 = 点空白，关菜单/退出编辑/取消选中
        if (touch && !moved && !openedMenu) {
          setMenu(null)
          setEdgeMenu(null)
          if (editingId) setEditingId(null)
          setSelection(new Set())
        }
      })
      detachRef.current = detach
      return
    }

    if (!onBlank) return
    setMenu(null)
    setEdgeMenu(null)
    if (editingId) setEditingId(null)
    if (e.button !== 0) return
    // 框选过一批卡之后：按在「选区包围框」里就是整块拖动（不用非得点中某一张卡）。
    // 框外 / 按住 Shift 仍旧走框选，两种手势不打架。
    if (selectionBox && !e.shiftKey) {
      const pad = 6 / (viewState.current.zoom || 1)
      const at = toWorld(e.clientX, e.clientY)
      const inBox =
        at.x >= selectionBox.x - pad &&
        at.x <= selectionBox.x + selectionBox.w + pad &&
        at.y >= selectionBox.y - pad &&
        at.y <= selectionBox.y + selectionBox.h + pad
      if (inBox) {
        startCardMove(
          e,
          [...selection].filter((id) => cardsById.has(id) && shown.has(id)),
          // 只是点一下、没拖动 = 还是原来「点空白」的意思：取消选中
          { onTap: () => setSelection(new Set()) },
        )
        return
      }
    }
    // 左键空白 = 框选（触摸已在上面走平移分支，不会到这里）
    const startW = toWorld(e.clientX, e.clientY)
    setBox({ x0: startW.x, y0: startW.y, x1: startW.x, y1: startW.y })
    if (!e.shiftKey) setSelection(new Set())
    const move = (ev) => {
      const p = toWorld(ev.clientX, ev.clientY)
      setBox({ x0: startW.x, y0: startW.y, x1: p.x, y1: p.y })
    }
    const onMove = (ev) => move(ev)
    window.addEventListener('pointermove', onMove)
    // 手机上框选是鼠标专属；但仍然用统一的收尾器，避免 pointercancel 留下僵尸框
    addReleaseListener((ev, cancelled) => {
      window.removeEventListener('pointermove', onMove)
      setBox(null)
      if (cancelled || !ev) return
      const p = toWorld(ev.clientX, ev.clientY)
      const x0 = Math.min(startW.x, p.x)
      const x1 = Math.max(startW.x, p.x)
      const y0 = Math.min(startW.y, p.y)
      const y1 = Math.max(startW.y, p.y)
      if (x1 - x0 < 4 && y1 - y0 < 4) return
      const picked = new Set(e.shiftKey ? selection : [])
      for (const c of doc.cards || []) {
        // 看不见的卡（层级/折叠/只看路径藏起来的）不参与框选，否则会「选中然后删掉」隐形卡
        if (!shown.has(c.id)) continue
        const r = rectOf(c)
        if (r.x + r.w > x0 && r.x < x1 && r.y + r.h > y0 && r.y < y1) picked.add(c.id)
      }
      setSelection(picked)
    })
  }

  /* ------------------------------------------------------------ 粘贴 */

  React.useEffect(() => {
    const onPaste = (e) => {
      const host = hostRef.current
      if (!host) return
      const active = document.activeElement
      if (active && host.contains(active) && active.tagName === 'TEXTAREA') return
      const items = e.clipboardData?.items || []
      let handled = false
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            handled = true
            uploadImage(file, null)
          }
        }
      }
      if (!handled) {
        const text = e.clipboardData?.getData('text/plain') || ''
        if (text.trim()) {
          handled = true
          const p = lastPointer.current
          const world = p || { x: 80, y: 80 }
          createCard({ x: world.x, y: world.y }, null, text.trim())
        }
      }
      if (handled) e.preventDefault()
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [createCard, doc.id])

  const lastPointer = React.useRef(null)
  const onPointerMoveHost = (e) => {
    lastPointer.current = toWorld(e.clientX, e.clientY)
  }

  const uploadImage = (file, cardId, at) => {
    const reader = new FileReader()
    reader.onload = async () => {
      const dataUrl = String(reader.result || '')
      const base64 = dataUrl.split(',')[1] || ''
      try {
        const res = await fetch('/dsh-mindmap/api/asset', {
          method: 'POST',
          headers: { 'x-mindmap': '1', 'content-type': 'application/json' },
          body: JSON.stringify({ id: doc.id, name: file.name || 'paste.png', data: base64 }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || '上传失败')
        const point = at || lastPointer.current || { x: 120, y: 120 }
        const id = cardId ? null : 'c' + Date.now().toString(36)
        mutate((draft) => {
          if (cardId) {
            const card = draft.cards.find((c) => c.id === cardId)
            if (!card) return
            // 已经有主图的卡（图解卡，或图注被改长后退回正文卡的）：换掉那张图；
            // 否则插到正文末尾
            if (card.image) card.image = data.path
            else card.text = (card.text ? card.text + '\n' : '') + '![](' + data.path + ')'
            return
          }
          draft.cards.push({
            id,
            level: 0,
            type: 'figure',
            x: Math.round(point.x),
            y: Math.round(point.y),
            w: 320,
            h: 240,
            autoSize: true,
            text: '粘贴的图片',
            image: data.path,
            tags: [],
            state: 'none',
            createdBy: 'user',
          })
        })
        // 新图卡刚建出来还没量过（默认 320×240，图一加载就变），等量完再重排 + 居中
        if (id && autoRef.current) pendingMeasureRef.current = id
      } catch (error) {
        window.alert(String(error.message || error))
      }
    }
    reader.readAsDataURL(file)
  }

  /**
   * 画布右键「粘贴」：把剪贴板里的文本 / 图片直接落成新卡（文本 → 正文卡，图片 → 图解卡）。
   *
   * 为什么走 `navigator.clipboard.read()`：菜单项点击算用户手势，浏览器允许读；
   * 但老浏览器 / 权限被拒时 read() 会抛，所以再退一条 readText() 只读文字。
   * 有图片就只建图卡（从网页上拷图时剪贴板里常同时带一段 html 文本，别建两张卡）。
   */
  const pasteClipboard = async (at) => {
    const point = at || lastPointer.current || { x: 120, y: 120 }
    let text = ''
    let blocked = false
    const files = []
    try {
      if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
        const items = await navigator.clipboard.read()
        for (const item of items || []) {
          const types = (item && item.types) || []
          const imgType = types.find((t) => String(t).startsWith('image/'))
          if (imgType) {
            const blob = await item.getType(imgType)
            const ext = String(imgType).split('/')[1] || 'png'
            files.push(new File([blob], 'paste.' + ext, { type: imgType }))
            continue
          }
          if (!text && types.indexOf('text/plain') >= 0) {
            text = await (await item.getType('text/plain')).text()
          }
        }
      } else {
        blocked = true
      }
    } catch {
      // 权限被拒 / 环境不支持：下面还有 readText 这条只读文字的退路
      blocked = true
    }
    if (!files.length && !String(text || '').trim() && navigator.clipboard && navigator.clipboard.readText) {
      try {
        text = await navigator.clipboard.readText()
        blocked = false
      } catch {
        text = ''
        blocked = true
      }
    }
    if (files.length) {
      // 多张图错开一点落，不要叠成一张
      files.forEach((file, i) => uploadImage(file, null, { x: Math.round(point.x + i * 28), y: Math.round(point.y + i * 28) }))
      return
    }
    const clean = String(text || '').trim()
    if (!clean) {
      // 区分「剪贴板本来就空」和「浏览器不给读」：后者得告诉人按 Ctrl+V
      flashMessage(blocked ? '读不到剪贴板（浏览器没给权限）· 直接按 Ctrl+V 也行' : '剪贴板里没有文字或图片')
      return
    }
    createCard({ x: point.x, y: point.y }, null, clean)
  }

  /* ------------------------------------------------------------ 右键菜单 */

  const openMenu = (e, id) => {
    if (!selection.has(id)) setSelection(new Set([id]))
    setMenu({ x: e.clientX, y: e.clientY, id })
  }

  /** 复制一张卡（右键菜单和触摸操作条共用）。 */
  const duplicateCard = (id) => {
    const card = cardsById.get(id)
    if (!card) return
    const nid = 'c' + Date.now().toString(36)
    mutate((draft) => {
      draft.cards.push({ ...JSON.parse(JSON.stringify(card)), id: nid, x: card.x + 24, y: card.y + 24 })
      // 复制出来的卡还没被量过：等它量完再排（和图片 / 绘图那条一样走 pendingMeasure）
      if (autoRef.current) pendingMeasureRef.current = nid
    })
    setSelection(new Set([nid]))
    // 复制出来的卡不在路径快照里，只看路径时会当场消失：跟新建一样退回「显示全部」
    setPathOnly(false)
  }

  /**
   * 复制一批卡（多选操作条 / 右键菜单共用）：卡片本身 + 它们之间的连线一起复制，整体偏移 32。
   * 只复制内部连线，指向选区外的连线不复制（不然会出现「复制出来的卡连着旧卡」）。
   */
  const duplicateCards = (ids) => {
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => cardsById.has(id)))]
    if (!wanted.length) return
    const stamp = Date.now().toString(36)
    const idMap = new Map(wanted.map((id, index) => [id, 'c' + stamp + index.toString(36) + Math.random().toString(36).slice(2, 4)]))
    let lastId = ''
    mutate((draft) => {
      for (const oldId of wanted) {
        const card = cardsById.get(oldId)
        if (!card) continue
        const nid = idMap.get(oldId)
        lastId = nid
        draft.cards.push({ ...JSON.parse(JSON.stringify(card)), id: nid, x: Math.round(Number(card.x) + 32), y: Math.round(Number(card.y) + 32) })
      }
      const edges = Array.isArray(draft.edges) ? draft.edges : []
      for (const edge of [...edges]) {
        if (!idMap.has(edge.from) || !idMap.has(edge.to)) continue
        edges.push({
          ...JSON.parse(JSON.stringify(edge)),
          id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          from: idMap.get(edge.from),
          to: idMap.get(edge.to),
        })
      }
      // 复制出来的卡还没被量过：等最后一张量完再排（和单张复制同一条路）
      if (autoRef.current && lastId) pendingMeasureRef.current = lastId
    })
    setSelection(new Set(idMap.values()))
    // 复制出来的卡不在路径快照里，只看路径时会当场消失：跟新建一样退回「显示全部」
    setPathOnly(false)
  }

  /** 整图体检：发起 → 轮询 → 出清单（只读，点「定位」才跳到卡） */
  const runAudit = async () => {
    if (audit && audit.phase !== 'done' && audit.phase !== 'error') return
    setAudit({ phase: 'starting', findings: [], progress: 0, total: 0, error: '' })
    try {
      const start = await onAuditStart?.()
      setAudit({
        phase: 'running',
        findings: [],
        progress: 0,
        total: Number(start?.total) || 0,
        skipped: Number(start?.skipped) || 0,
        hasMaterials: Boolean(start?.hasMaterials),
        error: '',
      })
    } catch (error) {
      setAudit({ phase: 'error', findings: [], error: String(error?.message || error) })
    }
  }
  /** 体检中途停止：宿主会 abort 掉正在跑的那次请求，已经查出来的结果留着。 */
  const stopAudit = async () => {
    if (!onAuditStop || auditStopping) return
    setAuditStopping(true)
    try {
      await onAuditStop()
    } catch (error) {
      flashMessage('停止失败：' + String(error?.message || error))
    } finally {
      setAuditStopping(false)
    }
  }
  React.useEffect(() => {
    if (!audit || audit.phase !== 'running') return
    let alive = true
    const tick = async () => {
      const run = await onAuditStatus?.()
      if (!alive || !run) return
      setAudit((prev) => ({
        ...(prev || {}),
        phase: run.finished ? (run.phase === 'error' ? 'error' : 'done') : 'running',
        progress: Number(run.progress) || 0,
        total: Number(run.total) || 0,
        findings: Array.isArray(run.findings) ? run.findings : [],
        skipped: Number(run.skipped) || 0,
        hasMaterials: Boolean(run.hasMaterials),
        stopped: Boolean(run.stopped),
        error: run.error || '',
      }))
    }
    tick()
    const timer = setInterval(tick, 1500)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [audit?.phase, onAuditStatus])

  const applyMenu = (action, value) => {
    const id = menu?.id
    setMenu(null)
    // 空白处右键：跟选中卡无关的几个动作
    if (action === 'new') {
      const p = toWorld(menu.x, menu.y)
      createCard({ x: p.x - 40, y: p.y - 16 })
      return
    }
    if (action === 'audit') {
      runAudit()
      return
    }
    if (action === 'paste') {
      // 落在右键的那一点（粘完就在鼠标旁边，不用再找）
      const p = menu.canvas || { x: 120, y: 120 }
      pasteClipboard({ x: p.x, y: p.y })
      return
    }
    if (action === 'expandAll' || action === 'collapseAll') {
      mutateWithTracking((draft) => {
        if (action === 'expandAll') {
          for (const c of draft.cards) if (c.collapsed) c.collapsed = false
        } else {
          for (const c of draft.cards) c.collapsed = (learning.kids.get(c.id) || []).length > 0
        }
        reflowIfAuto(draft)
      })
      return
    }
    if (action === 'fit') {
      fit()
      return
    }
    if (!id) return
    if (action === 'collapse') toggleCollapse(id)
    if (action === 'child') addRelative(id, 'child')
    if (action === 'sibling') addRelative(id, 'sibling')
    if (action === 'delete') {
      // 多选时右键菜单删的是「选中的这一批」，不是只剩右键点中的那张
      const ids = selection.size > 1 ? [...selection].filter((x) => cardsById.has(x)) : [id]
      deleteCards(ids)
    }
    if (action === 'duplicate') {
      duplicateCards(selection.size > 1 ? [...selection] : [id])
    }
    if (action === 'level') {
      mutate((draft) => {
        const card = draft.cards.find((c) => c.id === id)
        if (!card) return
        const text = String(card.text || '')
        const first = text.split('\n')[0] || ''
        const rest = text.split('\n').slice(1).join('\n')
        const stripped = first.replace(/^#{1,6}\s+/, '')
        const num = Math.max(0, Math.min(3, Math.trunc(Number(value)) || 0))
        card.text = (num ? '#'.repeat(num) + ' ' + stripped : stripped) + (rest ? '\n' + rest : '')
        card.level = num
        // 层级就是标题级别：1/2/3 = 一/二/三级标题，0 = 正文（第 4 层）。
        // 改级别即改层级、即改可见性——这是设计本身（旧的 card.depth 字段已删，见 2026-12-11 工作日志）。
      })
    }
    if (action === 'explain') {
      if (onExplain) onExplain(id)
    }
    if (action === 'path') {
      startPath(id, value)
    }
    if (action === 'learn') {
      startLearnPath(id)
    }
    if (action === 'align') {
      // 只看路径时卡片显示的是收拢后的临时坐标：对齐会把临时坐标当真写进文件，直接挡住
      if (pathBase) {
        flashMessage('只看路径时不对齐，先切回「显示全部」')
        return
      }
      const ids = [...selection].filter((x) => cardsById.has(x))
      if (ids.length < 2) return
      const items = ids.map((cid) => ({ id: cid, r: rectOf(cardsById.get(cid)) }))
      mutate((draft) => {
        const patch = (cid, next) => {
          const card = draft.cards.find((c) => c.id === cid)
          if (card) Object.assign(card, next)
        }
        if (value === 'left') {
          const min = Math.min(...items.map((x) => x.r.x))
          items.forEach(({ id: cid }) => patch(cid, { x: Math.round(min) }))
        }
        if (value === 'top') {
          const min = Math.min(...items.map((x) => x.r.y))
          items.forEach(({ id: cid }) => patch(cid, { y: Math.round(min) }))
        }
        if (value === 'hcenter') {
          const c = items.reduce((s, x) => s + x.r.x + x.r.w / 2, 0) / items.length
          items.forEach(({ id: cid, r }) => patch(cid, { x: Math.round(c - r.w / 2) }))
        }
        if (value === 'vcenter') {
          const c = items.reduce((s, x) => s + x.r.y + x.r.h / 2, 0) / items.length
          items.forEach(({ id: cid, r }) => patch(cid, { y: Math.round(c - r.h / 2) }))
        }
        if (value === 'hdist') {
          const sorted = [...items].sort((a, b) => a.r.x - b.r.x)
          const left = sorted[0].r.x
          const right = sorted[sorted.length - 1].r.x + sorted[sorted.length - 1].r.w
          const totalW = sorted.reduce((s, x) => s + x.r.w, 0)
          const gap = (right - left - totalW) / (sorted.length - 1)
          let cursor = left
          for (const item of sorted) {
            patch(item.id, { x: Math.round(cursor) })
            cursor += item.r.w + gap
          }
        }
        if (value === 'vdist') {
          const sorted = [...items].sort((a, b) => a.r.y - b.r.y)
          const top = sorted[0].r.y
          const bottom = sorted[sorted.length - 1].r.y + sorted[sorted.length - 1].r.h
          const totalH = sorted.reduce((s, x) => s + x.r.h, 0)
          const gap = (bottom - top - totalH) / (sorted.length - 1)
          let cursor = top
          for (const item of sorted) {
            patch(item.id, { y: Math.round(cursor) })
            cursor += item.r.h + gap
          }
        }
      })
    }
  }

  /* ------------------------------------------------------------ 渲染 */

  const edges = (doc.edges || []).filter((e) => cardsById.has(e.from) && cardsById.has(e.to) && shown.has(e.from) && shown.has(e.to))
  const rects = new Map((doc.cards || []).map((c) => [c.id, rectOf(c)]))
  // 连线走线跟着「排版样式 + 连线样式」走：曲线家族全弧线、折线家族全横平竖直
  const edgeStyle = edgeStyleOf(doc.settings)
  const trunkMode = trunkModeOf(layoutStyleOf(doc.settings), edgeStyle)
  const branchMode = branchModeOf(edgeStyle)
  const edgeViews = edges.map((e) => {
    const a = rects.get(e.from)
    const b = rects.get(e.to)
    const all = [...rects.values()]
    const trunk = isTrunkEdge(e)
    const type = trunk ? null : branchTypeOf(e)
    const dir = branchDirOf(e)
    // 单箭头改了朝向：几何上把两端对调，箭头永远压在被指的那张卡上
    const flip = Boolean(type && type.arrow === 'single' && dir === 'back')
    const g = edgeGeometry(flip ? b : a, flip ? a : b, trunk ? trunkMode : branchMode, all)
    return { edge: e, trunk, type, dir, stroke: trunk ? edgeColor : branchColorOf(type), ...g }
  })

  /**
   * 连线标注：支线一律标种类（+ 自定义标签），主干有标签才标。
   * 落点取「路径等距采样点里、落在画布可见范围内」那一段的中点 —— 拖到哪儿都能看见标注；
   * 整条线都不在视野里就退回几何中点（那时标注本来也看不见）。
   */
  const labelViews = edgeViews
    .filter((ev) => !ev.trunk || ev.edge.label)
    .map((ev) => {
      const zoom = view.zoom
      let at = { x: ev.lx, y: ev.ly }
      const pts = ev.pts || []
      if (hostSize.w > 0 && hostSize.h > 0 && pts.length > 1) {
        const hit = (p, padX, padY) => {
          const x = p.x * zoom + view.x
          const y = p.y * zoom + view.y
          return x >= padX && x <= hostSize.w - padX && y >= padY && y <= hostSize.h - padY
        }
        // 先按「标注自己占的地方」留边，取可见那一段的中点
        const inside = pts.filter((p) => hit(p, 40, 16))
        if (inside.length) {
          at = inside[Math.floor((inside.length - 1) / 2)]
        } else {
          // 线只从边角擦过：退一步挑「离画布中心最近」的可见采样点，尽量别被裁掉
          let best = null
          let bestD = Infinity
          const cx = hostSize.w / 2
          const cy = hostSize.h / 2
          for (const p of pts) {
            if (!hit(p, 6, 6)) continue
            const dx = p.x * zoom + view.x - cx
            const dy = p.y * zoom + view.y - cy
            const d = dx * dx + dy * dy
            if (d < bestD) {
              bestD = d
              best = p
            }
          }
          if (best) at = best
        }
      }
      return {
        key: ev.edge.id,
        text: ev.trunk ? String(ev.edge.label || '') : edgeChipText(ev.edge),
        color: ev.trunk ? accent : ev.stroke,
        x: at.x * view.zoom + view.x,
        y: at.y * view.zoom + view.y,
      }
    })

  // 拉线时的颜色：主干用主题色、支线用默认种类的颜色（预览线和高亮圈都用它）
  const linkTone = linking && linking.kind === 'branch' ? branchColorOf(typeById(DEFAULT_BRANCH_TYPE)) : accent
  const linkPreview = linking
    ? (() => {
        const from = rects.get(linking.fromId)
        if (!from) return null
        const a = nearestAnchor(from, linking.to)
        return {
          x1: a.x,
          y1: a.y,
          x2: linking.to.x,
          y2: linking.to.y,
          color: linkTone,
        }
      })()
    : null

  const gridStyle = {
    backgroundColor: theme.bg,
    backgroundImage: `linear-gradient(${theme.grid} 1px, transparent 1px), linear-gradient(90deg, ${theme.grid} 1px, transparent 1px)`,
    backgroundSize: `${(theme.gridSize || 32) * view.zoom}px ${(theme.gridSize || 32) * view.zoom}px`,
    backgroundPosition: `${view.x}px ${view.y}px`,
    backgroundRepeat: 'repeat',
  }

  /* ------------------------------------------------------------ HUD 分块 */
  // 窄屏下这些按钮必须能塞进一行：只留图标（title 在触摸上没有用，所以图标要认得出来），
  // 整条横向可滚。桌面维持带文字的原样。

  // 符号面板是浮在两行工具条**上面**的，跟第二行展开的层级 / 自测不重叠，所以不用互相关
  const openSymbolPanel = () => setSymbolOpen((v) => !v)
  const closeSymbolPanel = () => {
    setSymbolOpen(false)
    if (editingId) focusEditor(editingId, { keepCaret: true })
  }
  const pickSymbol = (text) => {
    if (editingId && editorApi.current && editorApi.current.insert) {
      const node = editorApi.current.insert(text)
      // 带参数的模板（积分上下限 / 求和起止 / 对数底数 / 化合价…）插完顺手把「可修改的值」弹出来；
      // 认不出形状的（α、→、≠ 这种）不弹，免得连着插几个符号每次都要关窗
      if (node && editorApi.current.editFormula) editorApi.current.editFormula(node)
      return
    }
    const node = hostRef.current
    if (!node) return
    const box = node.getBoundingClientRect()
    const at = toWorld(box.left + node.clientWidth / 2, box.top + node.clientHeight / 2)
    const created = createCard({ x: at.x - 90, y: at.y - 20 }, null, text)
    // 新卡会直接进编辑态：等编辑面挂上，把带参数符号的「可修改的值」弹出来。
    // 只等 3 帧——用户要是已经在这张卡里打别的字，就别再抢他的焦点了。
    if (created && created.id) {
      let tries = 0
      const tick = () => {
        const atom = document.querySelector('[data-card-id="' + created.id + '"] [data-mm-editor] .mm-math')
        const api = editorApi.current
        if (atom && api && api.editFormula) {
          api.editFormula(atom)
          return
        }
        if (tries++ < 3) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }
  }

  const judged = mastery.mastered + mastery.review + mastery.doubt
  /**
   * 自测 / 复习合并成一个分段控件：
   * 左段遮全部正文卡，右段只遮「有疑问」（旧 review 也算）——同一套打分交互，只是范围不同。
   */
  const startSelfTest = (onlyDoubt) => {
    const active = selfTest && reviewOnly === onlyDoubt
    const next = !active
    setSelfTest(next)
    setReviewOnly(next ? onlyDoubt : false)
    setRevealed(new Set())
    if (next && learnMode !== 'full') {
      applyMode('full')
      flashMessage(onlyDoubt ? '已切到全文：只遮有疑问的卡' : '已切到全文：自测只遮正文卡')
    }
  }
  // 复习中把最后一张「有疑问」改成已掌握：没有可遮的卡了，自动收工
  React.useEffect(() => {
    if (!selfTest || !reviewOnly) return
    if (doubtCards.length > 0) return
    setReviewOnly(false)
    setSelfTest(false)
    setRevealed(new Set())
    flashMessage('没有「有疑问」的卡了')
  }, [selfTest, reviewOnly, doubtCards.length])
  /**
   * 只遮「有疑问」的卡。
   * 这个按钮**一直显示**（计数为 0 也显示），但一张都没有时只给一句提示，
   * 不要真的开一遍自测——否则上面那个 effect 会立刻把它关掉，按钮闪一下。
   */
  const startDoubtTest = () => {
    if (!doubtCards.length) {
      flashMessage('还没有标「有疑问」的卡')
      return
    }
    startSelfTest(true)
  }
  const selfTestControl = (iconOnly) => {
    const activeAll = selfTest && !reviewOnly
    const activeDoubt = selfTest && reviewOnly
    const btn = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      height: iconOnly ? 38 : 30,
      padding: '0 10px',
      border: 'none',
      background: 'transparent',
      color: 'inherit',
      fontSize: 12.5,
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      WebkitTapHighlightColor: 'transparent',
    }
    return h(
      'div',
      {
        key: 'selftest',
        style: {
          flex: '0 0 auto',
          display: 'inline-flex',
          alignItems: 'stretch',
          borderRadius: 8,
          border: '1px solid ' + (selfTest ? 'rgba(122,162,255,.6)' : 'rgba(127,127,140,.26)'),
          background: selfTest ? 'rgba(122,162,255,.16)' : 'transparent',
          overflow: 'hidden',
        },
      },
      h(
        'button',
        {
          type: 'button',
          title: '遮挡自测：盖住正文，先回忆再打分',
          'data-mm-selftest': '1',
          onClick: () => startSelfTest(false),
          style: { ...btn, background: activeAll ? 'rgba(122,162,255,.3)' : 'transparent' },
        },
        h(Icon, { name: 'check', size: iconOnly ? 18 : 15 }),
        iconOnly
          ? null
          : h('span', null, activeAll ? '自测中 ' + judged + '/' + mastery.total : '自测'),
      ),
      // 计数为 0 也照常显示（用户要求这个按钮常在）：点了没卡就只提示，不进自测
      h(
        'button',
        {
          type: 'button',
          title: '只遮挡标了「有疑问」的卡',
          'data-mm-review': '1',
          onClick: startDoubtTest,
          style: { ...btn, borderLeft: '1px solid rgba(127,127,140,.25)', background: activeDoubt ? 'rgba(122,162,255,.3)' : 'transparent' },
        },
        h(Icon, { name: 'eye', size: iconOnly ? 18 : 15 }),
        iconOnly
          ? h('span', { style: { fontSize: 11 } }, String(doubtCards.length))
          : h('span', null, '疑问 ' + doubtCards.length),
      ),
    )
  }

  // 左下「路径 ▸」：和「视图」同一种按钮、同样就地往右展开。
  // 展开出三项（脉络 / 推导 / AI 学习）；没选中卡片时三项变暗且不可点。
  const selectedId = React.useMemo(() => {
    for (const id of selection || []) return id
    return null
  }, [selection])
  // 三种路径这一张卡到底能不能走：用的是**和真正进入模式同一套算法**，
  // 免得出现「按钮亮着、点进去弹一句没有可走的路径」。
  const pathReady = React.useMemo(() => {
    const none = { thread: false, derive: false, learn: false }
    if (!selectedId) return none
    const cards = doc.cards || []
    const edges = doc.edges || []
    if (!cards.some((card) => card.id === selectedId)) return none
    const derive = deriveLayers(cards, edges, selectedId)
    return {
      // 脉络：没有向上的主干父卡就只有一个站，等于没什么可走
      thread: ancestryIds(cards, edges, selectedId).length > 1,
      // 推导：至少两层（一层＝只有起点自己，等于没有推导线）
      derive: Boolean(derive && Array.isArray(derive.layers) && derive.layers.length > 1),
      // AI 学习：标题卡要有后代、正文卡要有来路，总站数 > 1 才有讲的意义
      learn: learnPathIds(cards, edges, selectedId).length > 1,
    }
  }, [selectedId, doc.cards, doc.edges])
  const anyPathReady = pathReady.thread || pathReady.derive || pathReady.learn

  /* ---------------------------------------------------------------- 出题 */
  /**
   * 「出题」只对带「公式」或「概念」标签的卡片亮起（标签是单选，所以是「或」不是「且」）。
   * 题目由宿主一次性生成（正常难度），需要画图时 AI 自己画 SVG，落成 assets 里的图，
   * 客户端按 /asset?id=&path= 取图——和材料图库同一套取图方式。
   */
  const quizCard = selection && selection.size === 1 ? cardsById.get([...selection][0]) : null
  const quizTags = quizCard && Array.isArray(quizCard.tags) ? quizCard.tags : []
  const quizReady = quizTags.includes('公式') || quizTags.includes('概念')
  const quizTitle = !quizCard
    ? '出题：先选中一张带「公式」或「概念」标签的卡'
    : !quizReady
      ? '出题：这张卡没有「公式」或「概念」标签'
      : '出题：拿这张卡和它主干 / 支线相连的知识出一道题（正常难度，需要时 AI 会自己画图）'
  const quizFigureUrl = (data) =>
    data && data.figure && data.figure.rel
      ? '/dsh-mindmap/api/asset?id=' + encodeURIComponent(doc.id) + '&path=' + encodeURIComponent(data.figure.rel)
      : ''
  // 每次出题 / 关窗 +1：关掉浮层后，晚回来的那次请求不能再把窗弹开
  const quizToken = React.useRef(0)
  const closeQuiz = () => {
    quizToken.current += 1
    setQuiz(null)
  }
  const requestQuiz = (cardId) => {
    const target = cardId || (quizCard && quizCard.id)
    if (!target || !onQuizStart) return
    const token = quizToken.current + 1
    quizToken.current = token
    setQuiz({ phase: 'loading', cardId: target, showAnswer: false })
    Promise.resolve()
      .then(() => onQuizStart(target))
      .then((data) => {
        if (quizToken.current !== token) return
        setQuiz({ phase: 'done', cardId: target, showAnswer: false, ...(data || {}) })
      })
      .catch((error) => {
        if (quizToken.current !== token) return
        setQuiz({ phase: 'error', cardId: target, error: String(error?.message || error) })
      })
  }
  const toggleQuizAnswer = () => setQuiz((q) => (q ? { ...q, showAnswer: !q.showAnswer } : q))
  const saveQuizToMap = () => {
    if (!quiz || quiz.phase !== 'done' || quiz.keeping || !onQuizKeep) return
    const token = quizToken.current
    setQuiz((q) => ({ ...q, keeping: true, keepError: '' }))
    Promise.resolve()
      .then(() => onQuizKeep({ cardId: quiz.cardId, question: quiz.question, answer: quiz.answer, figure: quiz.figure }))
      .then((res) => {
        if (quizToken.current !== token) return
        setQuiz(null)
        const newId = res && res.ids && res.ids[0]
        flashMessage('已收进导图：题目卡 + 答案卡（一条「解答」支线）')
        if (newId) {
          setSelection(new Set([newId]))
          focusCard(newId)
        }
      })
      .catch((error) => {
        if (quizToken.current !== token) return
        setQuiz((q) => ({ ...q, keeping: false, keepError: String(error?.message || error) }))
      })
  }

  /** 窄屏底条那一排（只留图标、横向可滚）：符号 / 层级（带档位角标）/ 自测。 */
  const toolButtons = (iconOnly) => [
    h(ToolButton, {
      key: 'symbol',
      icon: 'sigma',
      label: iconOnly ? undefined : '符号',
      title: '符号库（编辑时插到光标处）',
      active: symbolOpen,
      'data-mm-keep-edit': '1',
      onClick: openSymbolPanel,
    }),
    h(ToolButton, {
      key: 'quiz',
      icon: 'quiz',
      label: iconOnly ? undefined : '出题',
      title: quizTitle,
      disabled: !quizReady,
      'data-mm-quiz': quizReady ? '1' : '0',
      onClick: () => requestQuiz(),
      style: quizReady ? QUIZ_TONE : undefined,
    }),
    h(ToolButton, {
      key: 'mode',
      icon: iconOnly ? modeIcon : 'eye',
      label: iconOnly ? undefined : modeLabel,
      title: '显示层级：' + modeLabel + '（点击下一档，Shift+点击退回）',
      'data-mm-tier': String(modeIndex + 1),
      'data-mm-tier-label': modeLabel,
      active: learnMode !== 'full',
      onClick: (e) => cycleMode(e && e.shiftKey ? -1 : 1),
    }),
    selfTestControl(iconOnly),
  ]

  /** 「视图」后面的三角：**一直朝右**——展开也不翻转（用户明确不要这个变化）。 */
  const viewCaret = () =>
    h('span', {
      style: {
        flex: '0 0 auto',
        width: 0,
        height: 0,
        borderStyle: 'solid',
        borderWidth: '4px 0 4px 6px',
        borderColor: 'transparent transparent transparent currentColor',
      },
    })

  /**
   * 视图浮层里的一组：组内是互斥的分段控件（一次只有一项亮）。
   * 两组用不同的描边色分开——层级是中性蓝，自测是琥珀，扫一眼就知道不是一回事。
   */
  const viewTone = {
    tier: { border: 'rgba(127,127,140,.28)', bg: 'transparent', activeBg: 'rgba(122,162,255,.22)', ring: 'rgba(122,162,255,.55)' },
    learn: { border: 'rgba(240,180,41,.42)', bg: 'rgba(240,180,41,.06)', activeBg: 'rgba(240,180,41,.2)', ring: 'rgba(240,180,41,.6)' },
  }
  const viewSegItem = (tone, opts) =>
    h(
      'button',
      {
        key: opts.key,
        type: 'button',
        title: opts.title || opts.label,
        disabled: Boolean(opts.disabled),
        onClick: opts.disabled ? undefined : opts.onClick,
        ...(opts.attrs || {}),
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          // 28 + 上下各 1px 描边 = 30，跟「视图」按钮一样高
          height: 28,
          padding: '0 9px',
          border: 'none',
          // 分段之间的细线；组内第一项不画
          borderLeft: opts.first ? 'none' : '1px solid ' + tone.border,
          background: opts.active ? tone.activeBg : 'transparent',
          // 没选中卡片时整项压暗且不可点（仍然占位，布局不跳）
          color: textColor,
          opacity: opts.disabled ? 0.38 : 1,
          fontSize: 12,
          fontWeight: opts.active ? 600 : 400,
          cursor: opts.disabled ? 'default' : 'pointer',
          whiteSpace: 'nowrap',
          boxShadow: opts.active ? 'inset 0 0 0 1px ' + tone.ring : 'none',
          WebkitTapHighlightColor: 'transparent',
        },
      },
      opts.label,
      opts.right ? h('span', { style: { fontSize: 11, opacity: 0.66, fontVariantNumeric: 'tabular-nums' } }, opts.right) : null,
    )
  const viewSegment = (key, tone, items) =>
    h(
      'div',
      {
        key,
        style: {
          display: 'flex',
          alignItems: 'stretch',
          flex: '0 0 auto',
          borderRadius: 8,
          border: '1px solid ' + tone.border,
          background: tone.bg,
          overflow: 'hidden',
        },
      },
      items,
    )

  // 「路径」那一段：和「视图」同一个按钮规格，往右就地展开三项
  const pathPickTone = { border: 'rgba(240,180,41,.42)', bg: 'rgba(240,180,41,.06)', activeBg: 'rgba(240,180,41,.2)', ring: 'rgba(240,180,41,.6)' }
  const pathGroups = pathOpen
    ? viewSegment('paths', pathPickTone, [
        viewSegItem(pathPickTone, {
          key: 'thread',
          first: true,
          label: '脉络',
          title: !selectedId
            ? '先在画布上点选一张卡片'
            : pathReady.thread
              ? '沿主干向上走到这张卡'
              : '这张卡没有向上的主干连线',
          disabled: !pathReady.thread,
          attrs: { 'data-mm-pathpick': 'thread' },
          onClick: () => {
            startPath(selectedId, 'thread')
          },
        }),
        viewSegItem(pathPickTone, {
          key: 'derive',
          label: '推导',
          title: !selectedId
            ? '先在画布上点选一张卡片'
            : pathReady.derive
              ? '沿推导支线逐层往下'
              : '这张卡没有推导支线',
          disabled: !pathReady.derive,
          attrs: { 'data-mm-pathpick': 'derive' },
          onClick: () => {
            startPath(selectedId, 'derive')
          },
        }),
        viewSegItem(pathPickTone, {
          key: 'learn',
          label: 'AI 学习',
          title: !selectedId
            ? '先在画布上点选一张卡片'
            : pathReady.learn
              ? '从这一站开始逐站自动讲解'
              : '这一块没有可以连着讲的卡（标题卡要有下级，正文卡要有来路）',
          disabled: !pathReady.learn,
          attrs: { 'data-mm-pathpick': 'learn' },
          onClick: () => {
            startLearnPath(selectedId)
          },
        }),
      ])
    : null

  /**
   * 选档位：四档互斥（点已生效的那个不做任何事，免得白白写一次文件）。
   * 和自测也互斥：自测只遮正文卡，切到看不见正文的档位就把自测收掉，别留个「自测中 0/N」。
   */
  const pickMode = (id) => {
    if (learnMode === id) return
    if (selfTest) {
      setSelfTest(false)
      setReviewOnly(false)
      setRevealed(new Set())
      if (id !== 'full') flashMessage('已退出自测：一/二/三级看不到正文卡')
    }
    applyMode(id)
  }

  // 两段控件跟「视图」在**同一行**、紧贴它右边：展开时这一行往右长，收起时只剩「视图 ▸」。
  const viewGroups = viewOpen
    ? [
        // 第一组：四档显示层级（互斥）
        viewSegment(
          'tiers',
          viewTone.tier,
          MODES.map((m, i) =>
            viewSegItem(viewTone.tier, {
              key: 'mode:' + m.id,
              first: i === 0,
              label: m.label,
              title: '显示层级：' + m.label + '（' + m.hint + '）',
              active: learnMode === m.id,
              attrs: { 'data-mm-mode': m.id },
              onClick: () => pickMode(m.id),
            }),
          ),
        ),
        // 第二组：自测（琥珀色那一段，跟层级分开）
        viewSegment('learn', viewTone.learn, [
          viewSegItem(viewTone.learn, {
            key: 'selftest',
            first: true,
            label: '自测',
            right: selfTest ? judged + '/' + mastery.total : null,
            title: '遮挡自测：盖住正文，先回忆再打分',
            active: selfTest && !reviewOnly,
            attrs: { 'data-mm-selftest': '1' },
            onClick: () => startSelfTest(false),
          }),
          // 计数为 0 也照常显示（用户要求这个按钮常在）
          viewSegItem(viewTone.learn, {
            key: 'review',
            label: '疑问 ' + doubtCards.length,
            title: '只遮挡标了「有疑问」的卡',
            active: selfTest && reviewOnly,
            attrs: { 'data-mm-review': '1' },
            onClick: startDoubtTest,
          }),
        ]),
      ]
    : null

  /**
   * 桌面左下两行：第一行「符号」，第二行「视图 ▸」+ 展开后的两段按钮（同一行）。
   */
  const viewTools = h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 } },
    // 第一行：「符号」和「出题」并排（出题只对带公式 / 概念标签的卡亮起）
    h(
      'div',
      { key: 'symbol-row', style: { display: 'flex', alignItems: 'center', gap: 6 } },
      h(ToolButton, {
        key: 'symbol',
        icon: 'sigma',
        label: '符号',
        title: '符号库（编辑时插到光标处）',
        active: symbolOpen,
        'data-mm-keep-edit': '1',
        onClick: openSymbolPanel,
      }),
      h(ToolButton, {
        key: 'quiz',
        icon: 'quiz',
        label: '出题',
        title: quizTitle,
        disabled: !quizReady,
        'data-mm-quiz': quizReady ? '1' : '0',
        onClick: () => requestQuiz(),
        style: quizReady ? QUIZ_TONE : undefined,
      }),
    ),
    // 路径：夹在「符号」和「视图」中间；和「视图」同一个按钮规格，往右就地展开
    h(
      'div',
      { key: 'path-row', style: { display: 'flex', alignItems: 'center', gap: 6 } },
      h(
        'button',
        {
          key: 'path',
          type: 'button',
          'data-mm-path-toggle': pathOpen ? 'open' : 'closed',
          'data-mm-path-ready': anyPathReady ? '1' : '0',
          title: pathOpen
            ? '路径：脉络 / 推导 / AI 学习（点一下收起）'
            : '路径：先选中一张卡，再选脉络 / 推导 / AI 学习',
          onClick: () => setPathOpen((v) => !v),
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            height: 30,
            // 和「符号」「视图」等宽，三行的左右边都对齐
            minWidth: 68,
            padding: '0 9px 0 10px',
            borderRadius: 8,
            border: '1px solid ' + (pathOn ? 'rgba(240,180,41,.75)' : anyPathReady ? 'rgba(240,180,41,.45)' : 'rgba(127,127,140,.26)'),
            // 选中卡且至少有一种路径可走 → 按钮亮起来（和「视图」生效时的蓝底同一种写法）
            background: pathOn ? 'rgba(240,180,41,.18)' : anyPathReady ? 'rgba(240,180,41,.08)' : 'transparent',
            color: 'inherit',
            fontSize: 12.5,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            WebkitTapHighlightColor: 'transparent',
          },
        },
        h('span', null, '路径'),
        viewCaret(),
      ),
      pathGroups,
    ),
    h(
      'div',
      { key: 'view-row', style: { display: 'flex', alignItems: 'center', gap: 6 } },
      h(
        'button',
        {
          key: 'view',
          type: 'button',
          'data-mm-view': viewOpen ? 'open' : 'closed',
          title: '视图：显示层级（一级 / 二级 / 三级 / 全文）与自测（默认展开，点一下收起）',
          onClick: () => setViewOpen((v) => !v),
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            height: 30,
            // 跟上面那行「符号」等宽，两行的左边和右边都对齐
            minWidth: 68,
            padding: '0 9px 0 10px',
            borderRadius: 8,
            border: '1px solid ' + (learnMode !== 'full' || selfTest ? 'rgba(122,162,255,.6)' : 'rgba(127,127,140,.26)'),
            background: learnMode !== 'full' || selfTest ? 'rgba(122,162,255,.16)' : 'transparent',
            color: 'inherit',
            fontSize: 12.5,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            WebkitTapHighlightColor: 'transparent',
          },
        },
        h('span', null, '视图'),
        viewCaret(),
      ),
      viewGroups,
    ),
  )


  const zoomIn = () => {
    markMoved()
    setView((v) => ({ ...v, zoom: clamp(v.zoom * 1.18, 0.18, 2.6) }))
  }
  const zoomOut = () => {
    markMoved()
    setView((v) => ({ ...v, zoom: clamp(v.zoom * 0.85, 0.18, 2.6) }))
  }
  const resetZoom = () => {
    const node = hostRef.current
    markMoved()
    setView((v) => {
      if (!node) return { ...v, zoom: 1 }
      const cx = node.clientWidth / 2
      const cy = node.clientHeight / 2
      const k = 1 / v.zoom
      return { x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k, zoom: 1 }
    })
  }

  const zoomButtons = (compactZoom) => [
    h(ToolButton, { key: 'out', icon: 'zoomOut', title: '缩小', onClick: zoomOut, label: undefined }),
    compactZoom
      ? null
      : h(
          'button',
          {
            key: 'pct',
            type: 'button',
            title: '回到 100%',
            onClick: resetZoom,
            style: {
              minWidth: 44,
              border: 'none',
              background: 'none',
              padding: 0,
              cursor: 'pointer',
              textAlign: 'center',
              fontSize: 11.5,
              color: textColor,
              alignSelf: 'center',
              fontVariantNumeric: 'tabular-nums',
            },
          },
          Math.round(view.zoom * 100) + '%',
        ),
    h(ToolButton, { key: 'in', icon: 'zoomIn', title: '放大', onClick: zoomIn, label: undefined }),
    h(ToolButton, { key: 'fit', icon: 'fit', title: '适应视图', onClick: fit, label: undefined }),
    h(ToolButton, { key: 'help', icon: 'help', title: touchFirst ? '手势与操作' : '快捷键与操作', onClick: () => setHelpOpen(true), label: undefined }),
  ]

  // 符号面板：桌面是浮在左下角的小窗；窄屏必须变成底部抽屉，404px 根本塞不进来
  const symbolPalette = symbolOpen
    ? h(SymbolPalette, { compact, onClose: closeSymbolPanel, onPick: pickSymbol })
    : null

  // 路径条：入口在卡片右键菜单。脉络 = 一张卡一站；推导 = 一层一站（同一层多个分支一起亮）
  const pathBarReady = pathOn && (pathMode === 'derive' ? deriveLayerViews.length > 0 : pathIds.length > 0)
  // 掌握状态不在这条里改：用卡片下方那两颗「已掌握 / 有疑问」（同一个 card.state）。
  // 2026-12-13 用户要求把条上的「懂了 / 有疑问」删掉——它和卡片按钮重复，
  // 而且 AI 学习时这条要短到能整条露出来（右侧还开着 Agent 面板）。
  // 推导用青色（和推导支线同色），脉络维持琥珀色；AI 学习模式用蓝色，和讲解气泡同色系
  const pathTone = learnPath ? '#7aa2ff' : pathMode === 'derive' ? branchColorOf(typeById('derive')) : '#f0b429'
  // 桌面路径条的按钮统一缩小一号：它夹在左下工具和右下缩放中间，地方只有两三百像素，
  // 32px 高的按钮一多就折行。2026-12-13 用户要求「就置底、别换行、尺寸小一点」。
  const smallPathBtn = { height: 24, padding: '0 6px', fontSize: 11, gap: 4, borderRadius: 7 }
  const renderPathBar = (flat) => {
    const pb = flat ? undefined : smallPathBtn
    return pathBarReady
      ? h(
          'div',
          {
            'data-mm-pathbar': '1',
            style: {
              maxWidth: '100%',
              // 居中靠 auto margin（不用 justifyContent:center）——放不下时 auto margin 归零，
              // 内容从左往右排、能滚到底；justify-content:center 溢出会把左右两头都裁掉。
              margin: flat ? 0 : '0 auto',
              display: 'flex',
              alignItems: 'center',
              // 窄屏跟下面那排工具左对齐（同一个左内边距），桌面在两组之间居中
              justifyContent: flat ? 'flex-start' : 'center',
              // 桌面永远一行到底；窄屏那条底栏还留 wrap（390px 真的放不下）
              flexWrap: flat ? 'wrap' : 'nowrap',
              // 极端窄时横向滚，不折行（滚动条藏起来，别把条撑高）
              overflowX: flat ? undefined : 'auto',
              scrollbarWidth: flat ? undefined : 'none',
              msOverflowStyle: flat ? undefined : 'none',
              rowGap: 6,
              gap: flat ? 6 : 4,
              padding: flat ? 0 : '2px 6px',
              background: flat ? 'transparent' : hudBg,
              border: flat ? 'none' : '1px solid ' + pathTone + '66',
              borderRadius: flat ? 0 : 9,
              color: textColor,
              fontSize: 11.5,
              boxShadow: flat ? 'none' : '0 10px 30px rgba(0,0,0,.45)',
              pointerEvents: 'auto',
            },
          },
          h('span', { style: { color: pathTone, whiteSpace: 'nowrap' } }, learnPath ? 'AI 学习' : pathMode === 'derive' ? '推导' : '脉络'),
          learnPath
            ? h(
                'span',
                { style: { opacity: 0.72, whiteSpace: 'nowrap' } },
                explainBusy ? '讲解中' : '已讲',
              )
            : null,
          pathMode === 'derive'
            ? h(
                'span',
                { style: { opacity: 0.72, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } },
                '第 ' + (deriveLayerIndex + 1) + '/' + deriveLayerViews.length + ' 层',
              )
            : null,
          // 路径模式下两种看法合成一个切换按钮：按钮上写「点它会切到哪儿」
          h(ToolButton, {
            key: 'scope',
            'data-mm-path-scope': pathOnly ? 'path' : 'all',
            icon: pathOnly ? 'eye' : 'route',
            label: pathOnly ? '全图' : '路径',
            title: pathOnly ? '当前只看路径，点这里显示所有卡片' : '点这里只显示这条路径上的卡片',
            style: pb,
            onClick: () => {
              setPathMoved(null)
              setPathOnly((v) => !v)
            },
          }),
          h(ToolButton, {
            icon: 'arrowLeft',
            title: pathMode === 'derive' ? '上一层（[）' : '上一站（[）',
            style: pb,
            onClick: () => stepPath(-1),
            disabled: pathMode === 'derive' ? deriveLayerIndex <= 0 : pathIndex <= 0,
          }),
          h(
            'span',
            {
              style: {
                flex: '0 0 auto',
                minWidth: flat ? 44 : 32,
                padding: flat ? '0 6px' : '0 2px',
                textAlign: 'center',
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums',
                fontSize: flat ? undefined : 11,
              },
            },
            pathMode === 'derive' ? deriveLayerCards.length + ' 张' : (pathIndex + 1) + '/' + pathIds.length,
          ),
          h(ToolButton, {
            icon: 'arrowRight',
            title: pathMode === 'derive' ? '下一层（]）' : '下一站（]）',
            style: pb,
            onClick: () => stepPath(1),
            disabled: pathMode === 'derive' ? deriveLayerIndex >= deriveLayerViews.length - 1 : pathIndex >= pathIds.length - 1,
          }),
          learnPath
            ? h(ToolButton, {
                key: 'retell',
                label: '重讲',
                title: '让 AI 把这一站重讲一遍',
                style: pb,
                onClick: () => {
                  if (!pathCurId || !onExplain) return
                  learnStation.current = null
                  prefetched.current = ''
                  // fresh：绕开预取缓存，真的重新讲一遍
                  onExplain(pathCurId, { learn: true, path: pathIds, index: pathIndex, fresh: true })
                },
              })
            : null,
          h(ToolButton, { title: '关闭路径（Esc）', label: learnPath ? '退出' : '关闭', style: pb, onClick: closePath }),
        )
      : null
  }

  // 兜底：路径没了（或路径上的卡全被藏起来）时，「只看路径」必须自己退出，
  // 否则画布一片空白、连切回「显示全部」的条都没有
  React.useEffect(() => {
    if (pathOnly && !pathBarReady) {
      setPathOnly(false)
      setPathMoved(null)
    }
  }, [pathOnly, pathBarReady])

  /* ---------------------------------------------------------------- 整图体检 */
  const AUDIT_TIP = {
    mismatch: '与材料不符',
    contradiction: '前后矛盾',
    relation: '关系连错',
    missing: '缺前置',
    duplicate: '重复',
    structure: '结构',
    unsure: '拿不准',
  }
  const renderAudit = () => {
    const list = Array.isArray(audit.findings) ? audit.findings : []
    const unsure = list.filter((f) => f.kind === 'unsure')
    const known = list.length - unsure.length
    const running = audit.phase === 'starting' || audit.phase === 'running'
    const head = running
      ? '正在检查 ' + (audit.progress || 0) + '/' + (audit.total || '?') + ' 块…（只找问题，不改图）'
      : audit.stopped
        ? '已停止：查了 ' + (audit.progress || 0) + '/' + (audit.total || '?') + ' 块' + (list.length ? '，已查出 ' + list.length + ' 处' : '')
        : audit.phase === 'error'
          ? '体检失败：' + (audit.error || '未知错误')
          : list.length
            ? '查出 ' + list.length + ' 处可疑：' + known + ' 条有依据，' + unsure.length + ' 条拿不准'
            : '没查出问题。'
    const chip = (text, unsureStyle) =>
      h(
        'span',
        {
          style: {
            fontSize: 11,
            padding: '1px 6px',
            borderRadius: 5,
            whiteSpace: 'nowrap',
            background: unsureStyle ? 'rgba(127,127,140,.18)' : 'rgba(240,168,60,.16)',
            color: unsureStyle ? 'inherit' : '#f0a83c',
          },
        },
        text,
      )
    return h(
      Modal,
      { title: 'AI 体检', onClose: () => setAudit(null), width: 620 },
      h(
        'div',
        { style: { display: 'grid', gap: 10, fontSize: 12.5, color: '#cfd3dd' } },
        h(
          'div',
          { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('div', { style: { opacity: 0.8, flex: '1 1 auto' } }, head),
          running
            ? h(ToolButton, {
                key: 'stop',
                label: auditStopping ? '停止中…' : '停止',
                title: '停掉体检：已经查出来的结果会留着',
                disabled: auditStopping,
                onClick: stopAudit,
              })
            : null,
        ),
        audit.phase !== 'starting' && audit.phase !== 'running' && !audit.hasMaterials
          ? h(
              'div',
              { style: { opacity: 0.6, fontSize: 11.5, lineHeight: 1.6 } },
              '这张图没有导入材料，所以只查「图内部讲不讲得通」（自相矛盾 / 关系连错 / 缺前置 / 重复 / 结构），不判断知识对错。',
            )
          : null,
        audit.skipped
          ? h('div', { style: { opacity: 0.6, fontSize: 11.5 } }, '块数超过上限，最后 ' + audit.skipped + ' 块这次没查。')
          : null,
        list.length
          ? h(
              'div',
              { style: { display: 'grid', gap: 8, maxHeight: 400, overflow: 'auto', paddingRight: 4 } },
              ...list.map((f) =>
                h(
                  'div',
                  { key: f.id, style: { border: '1px solid rgba(127,127,140,.24)', borderRadius: 8, padding: '8px 10px' } },
                  h(
                    'div',
                    { style: { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' } },
                    chip(AUDIT_TIP[f.kind] || '问题', f.kind === 'unsure'),
                    h(
                      'button',
                      {
                        type: 'button',
                        onClick: () => {
                          focusCard(f.cardId)
                          setSelection(new Set([f.cardId]))
                          setAudit(null)
                        },
                        style: {
                          marginLeft: 'auto',
                          padding: '2px 8px',
                          borderRadius: 6,
                          border: '1px solid rgba(127,127,140,.3)',
                          background: 'transparent',
                          color: 'inherit',
                          fontSize: 11.5,
                          cursor: 'pointer',
                        },
                      },
                      '定位',
                    ),
                  ),
                  h('div', { style: { marginTop: 6, lineHeight: 1.65 } }, f.message),
                  f.evidence ? h('div', { style: { marginTop: 4, opacity: 0.6, fontSize: 11.5 } }, '依据：' + f.evidence) : null,
                ),
              ),
            )
          : null,
      ),
    )
  }

  /* ---------------------------------------------------------------- 出题 */
  /** 出题浮层：题目 → （AI 画的图）→ 显示答案 → 收进导图（一对题解卡）。 */
  const renderQuiz = () => {
    // 题目和答案里都有公式：这里用的 renderBody 和卡片同一套，字体 CSS 得先注进去
    ensureKatexCss()
    const data = quiz || {}
    const card = data.cardId ? cardsById.get(data.cardId) : null
    const head = card ? String(card.text || '').replace(/^#{1,6}\s*/, '').split('\n')[0].slice(0, 22) : ''
    const figUrl = quizFigureUrl(data)
    const btn = (key, label, onClick, opts = {}) =>
      h(
        'button',
        {
          key,
          type: 'button',
          onClick,
          disabled: Boolean(opts.disabled),
          style: {
            padding: '6px 12px',
            borderRadius: 8,
            border: '1px solid ' + (opts.primary ? 'rgba(228,107,176,.55)' : 'rgba(127,127,140,.32)'),
            background: opts.primary ? 'rgba(228,107,176,.16)' : 'transparent',
            color: opts.disabled ? 'rgba(232,233,238,.45)' : 'inherit',
            fontSize: 12.5,
            cursor: opts.disabled ? 'not-allowed' : 'pointer',
            whiteSpace: 'nowrap',
          },
        },
        label,
      )

    const body = []
    if (data.phase === 'loading') {
      body.push(
        h(
          'div',
          { key: 'load', style: { display: 'grid', gap: 6, padding: '10px 0' } },
          h('div', null, 'AI 正在读这张卡和它周围的知识，出一道题…'),
          h('div', { style: { opacity: 0.6, fontSize: 11.5 } }, '正常难度；需要几何图 / 函数图像 / 电路 / 受力图时，它会自己画。'),
        ),
      )
    } else if (data.phase === 'error') {
      body.push(h('div', { key: 'err', style: { color: '#f06565', lineHeight: 1.7 } }, data.error || '出题失败'))
    } else if (data.phase === 'done') {
      body.push(
        h(
          'div',
          { key: 'q', style: { display: 'grid', gap: 8 } },
          h('div', { style: { fontSize: 11.5, opacity: 0.55, letterSpacing: 0.4 } }, '题目'),
          h(
            'div',
            { style: { background: 'rgba(127,127,140,.1)', borderRadius: 10, padding: '12px 14px', fontSize: 13.5 }, 'data-mm-quiz-question': '1' },
            renderBody(data.question || '', ctx, { fontSize: 13.5 }),
          ),
          figUrl
            ? h('img', {
                key: 'fig',
                src: figUrl,
                alt: (data.figure && data.figure.caption) || '题目图',
                'data-mm-quiz-figure': '1',
                style: { maxWidth: '100%', borderRadius: 8, background: '#fff', alignSelf: 'center' },
              })
            : null,
          data.figure && data.figure.caption && figUrl
            ? h('div', { key: 'cap', style: { fontSize: 11.5, opacity: 0.6, textAlign: 'center' } }, data.figure.caption)
            : null,
        ),
        data.showAnswer
          ? h(
              'div',
              { key: 'a', style: { display: 'grid', gap: 6, marginTop: 4 } },
              h('div', { style: { fontSize: 11.5, opacity: 0.55, letterSpacing: 0.4 } }, '答案'),
              h(
                'div',
                { style: { borderLeft: '2px solid rgba(228,107,176,.55)', paddingLeft: 12, fontSize: 13.5 }, 'data-mm-quiz-answer': '1' },
                renderBody(data.answer || '（没有答案）', ctx, { fontSize: 13.5 }),
              ),
            )
          : h(
              'div',
              { key: 'reveal', style: { marginTop: 4 } },
              btn('reveal', '显示答案', toggleQuizAnswer),
            ),
        data.keepError ? h('div', { key: 'keep-err', style: { color: '#f06565', fontSize: 11.5 } }, '收进导图失败：' + data.keepError) : null,
      )
    }

    return h(
      Modal,
      {
        title: head ? '出题 · ' + head : '出题',
        onClose: closeQuiz,
        width: 640,
        footer: h(
          React.Fragment,
          null,
          data.phase === 'done'
            ? btn('keep', data.keeping ? '写入中…' : '收进导图', saveQuizToMap, { primary: true, disabled: Boolean(data.keeping) })
            : null,
          data.phase !== 'loading' ? btn('again', '再出一题', () => requestQuiz(data.cardId)) : null,
          btn('close', '关闭', closeQuiz),
        ),
      },
      h(
        'div',
        { style: { display: 'grid', gap: 10, fontSize: 12.5, color: '#cfd3dd', maxHeight: '62vh', overflow: 'auto' } },
        ...body,
      ),
    )
  }

  return h(
    'div',
    {
      ref: hostRef,
      tabIndex: 0,
      // 供自动化验收读取当前缩放/环境（触摸手势没法靠肉眼判断）
      'data-mm-zoom-pct': String(Math.round(view.zoom * 100)),
      'data-mm-layout': env.layout,
      'data-mm-input': env.input,
      'data-mm-menu': menu ? (menu.id || 'canvas') : '',
      onPointerDown: onBackgroundDown,
      onPointerMove: onPointerMoveHost,
      onContextMenu: (e) => {
        // 卡片和连线自己会 stopPropagation；能冒泡到这里的就是空白处。
        // 以前要求 e.target === e.currentTarget，点在网格/图层上就没反应，等于空白右键失灵。
        if (e.target.closest && e.target.closest('button, input, select, textarea')) return
        e.preventDefault()
        const p = toWorld(e.clientX, e.clientY)
        setMenu({ x: e.clientX, y: e.clientY, id: null, canvas: p })
      },
      style: {
        position: 'relative',
        flex: '1 1 auto',
        minHeight: 0,
        overflow: 'hidden',
        outline: 'none',
        cursor: spaceRef.current ? 'grab' : 'default',
        // 触摸的关键一条：画布自己接管所有手势。不写这个，手指一拖浏览器就当页面滚动，
        // 直接发 pointercancel 把拖拽掐掉（手机上的典型表现：卡片拖不动）。
        touchAction: 'none',
        // 长按别弹系统文字选择/放大镜，也别闪灰块
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        WebkitTapHighlightColor: 'transparent',
        overscrollBehavior: 'none',
        ...gridStyle,
      },
    },
    h(
      'div',
      {
        'data-canvas-background': '1',
        style: {
          position: 'absolute',
          inset: 0,
          zIndex: 0,
        },
      },
    ),
    // 看大图：挂在宿主层（不在缩放层里），盖满画布、点一下关掉
    imgZoom
      ? h(
          'div',
          {
            'data-mm-zoom': '1',
            onPointerDown: (e) => {
              e.stopPropagation()
              // 别让这一下把焦点从卡片编辑面挪走：否则关掉大图就顺手退出了编辑
              e.preventDefault()
              setImgZoom(null)
            },
            onDoubleClick: (e) => e.stopPropagation(),
            style: {
              position: 'absolute',
              inset: 0,
              zIndex: 80,
              background: 'rgba(0,0,0,.84)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'zoom-out',
            },
          },
          h('img', {
            src: imgZoom,
            draggable: false,
            style: { maxWidth: '92%', maxHeight: '92%', borderRadius: 10, boxShadow: '0 20px 60px rgba(0,0,0,.6)' },
          }),
        )
      : null,
    h(
      'div',
      {
        style: {
          position: 'absolute',
          left: 0,
          top: 0,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
          transformOrigin: '0 0',
          willChange: 'transform',
        },
      },
      h(
        'svg',
        { style: { position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'visible', pointerEvents: 'none', zIndex: 1 } },
        // 支线箭头：每种种类一份 marker（颜色跟种类走，浅底主题压深过）
        h(
          'defs',
          null,
          BRANCH_TYPES.map((t) =>
            h(
              'marker',
              {
                key: t.id,
                id: 'mm-arrow-' + t.id,
                viewBox: '0 0 10 10',
                refX: 9,
                refY: 5,
                markerWidth: 6,
                markerHeight: 6,
                markerUnits: 'strokeWidth',
                orient: 'auto-start-reverse',
              },
              h('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: branchColorOf(t) }),
            ),
          ),
        ),
        edgeViews.map((ev) =>
          h('path', {
            key: ev.edge.id,
            d: ev.d,
            fill: 'none',
            stroke: ev.stroke,
            strokeWidth: 1.6,
            strokeDasharray: (ev.type && ev.type.dash) || undefined,
            strokeLinecap: 'round',
            markerEnd: ev.type && ev.type.arrow !== 'none' ? 'url(#mm-arrow-' + ev.type.id + ')' : undefined,
            markerStart: ev.type && ev.type.arrow === 'double' ? 'url(#mm-arrow-' + ev.type.id + ')' : undefined,
          }),
        ),
        linkPreview
          ? h('line', {
              x1: linkPreview.x1,
              y1: linkPreview.y1,
              x2: linkPreview.x2,
              y2: linkPreview.y2,
              stroke: linkPreview.color,
              strokeWidth: 1.6,
              strokeDasharray: '5 4',
            })
          : null,
      ),
      // 连线命中层（右键改种类 / 切换朝向 / 删除）
      h(
        'svg',
        { style: { position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'visible', zIndex: 2 } },
        edgeViews.map((ev) =>
          h('path', {
            key: ev.edge.id + 'hit',
            d: ev.d,
            fill: 'none',
            stroke: 'transparent',
            strokeWidth: 14,
            style: { pointerEvents: 'stroke', cursor: 'context-menu' },
            onContextMenu: (e) => {
              e.preventDefault()
              e.stopPropagation()
              setEdgeMenu({ x: e.clientX, y: e.clientY, id: ev.edge.id })
            },
          }),
        ),
      ),
      (doc.cards || []).filter((card) => shown.has(card.id)).map((card) => {
        // 「只看路径」的收拢布局：显示位置从 pathBase / pathMoved 来，卡片本身不动
        const pbase = pathBase && pathBase.get(card.id)
        const ppos = pbase ? (pathMoved && pathMoved.get(card.id)) || pbase : null
        const displayCard = ppos ? { ...card, x: ppos.x, y: ppos.y } : card
        // 悬停那三组按钮的紧凑判定（按量出来的实际尺寸，跟缩放无关——按钮和卡片一起缩）：
        // 卡片矮 / 一般窄 → 标签列收成小圆点、手柄去掉小字；卡片特别窄 → 掌握标记收成图标
        const meas = rectOf(card)
        const tight = meas.h < 56 || meas.w < 140
        const narrow = meas.w < 130
        return h(CardView, {
          key: card.id,
          card: displayCard,
          doc,
          theme,
          accent,
          ctx,
          tight,
          narrow,
          selected: selection.has(card.id),
          masked: selfTest && !card.level && (reviewOnly ? doubtSet.has(card.id) : true) && !revealed.has(card.id) && !editingId,
          onReveal: revealCard,
          // 脉络亮当前站一张；推导亮整层（同一层的多个推导分支一起高亮）
          pathActive: pathOn && (pathMode === 'derive' ? deriveLayerSet.has(card.id) : pathCurId === card.id),
          // 正在拉线 / 拖卡 / 框选 / 平移时，卡片右侧那两个「+」全部收起来（否则划过谁谁亮）
          linkHandles: !linking && !box && !dragActive,
          // 拉线时指针压住的卡：画个「可松手」的圈（颜色跟预览线一致）
          dropTarget: Boolean(linking && linking.targetId === card.id),
          dropTone: linkTone,
          hasChildren: (learning.kids.get(card.id) || []).length > 0,
          kidsCount: (learning.kids.get(card.id) || []).length,
          collapsed: Boolean(card.collapsed),
          collapsedCount: learning.collapseCount.get(card.id) || 0,
          mastery: card.state || 'none',
          // 卡片下方那两颗「已掌握 / 有疑问」：状态、自测里「已揭开」的卡常显、点一下写回、
          // 以及下方是否还挂着「还有 N 条深入内容」（按钮要往下让）
          markState: isDoubtCard(card) ? 'doubt' : card.state === 'mastered' ? 'mastered' : 'none',
          markAlways: Boolean(selfTest && revealed.has(card.id)),
          onMark: markCard,
          deepBadge: Boolean(!selfTest && !pathOnly && !card.collapsed && learning.detailCount.has(card.id)),
          onToggleCollapse: toggleCollapse,
          // 讲解框：AI 讲解保留下来挂在卡片下方（衍生内容，不改正文）；开合状态只是本机显示状态
          noteOpen: noteOpen.has(card.id),
          onToggleNote: toggleNote,
          // 右键菜单打开时让开整组手柄
          chromeOff: Boolean(menu || edgeMenu),
          // 卡片底边快出画布下沿时，下方那排「✓ / ? / 讲解」翻到卡片上方
          railFlip: Boolean(hostSize.h && view.y + (displayCard.y + meas.h) * view.zoom + 44 > hostSize.h - 6),
          onClearNote: (id) => {
            setNoteOpen((prev) => {
              const next = new Set(prev)
              next.delete(id)
              return next
            })
            onClearNote?.(id)
          },
          editing: editingId === card.id,
          // 收拢视图里位置是临时算的，改大小会锚错边，先不给手柄
          resizable: !pathBase,
          editorApi,
          onStartEdit: startEdit,
          onChangeText: setCardText,
          onCommit: commitEdit,
          onPointerDownCard: beginDrag,
          onPointerDownLink: beginLink,
          onMeasure,
          // 卡片左边缘在屏幕上的 x：编辑态标签按钮默认挂在卡片左边，贴左边界时翻到右边
          screenLeft: Math.round(view.x + displayCard.x * view.zoom),
          onContextMenu: openMenu,
          onToggleAuto: (id) => {
            mutate((draft) => {
              const c = draft.cards.find((x) => x.id === id)
              if (!c) return
              c.autoSize = c.autoSize === false
              if (c.autoSize === false) {
                const r = rects.get(id)
                c.w = Math.round(r?.w || c.w || 240)
                c.h = Math.round(r?.h || c.h || 48)
              }
            })
          },
          onPickImage,
          // 左侧的标签按钮：点一下加、再点一下取消（一次一步，可以 Ctrl+Z）。
          // 「概念 / 公式 / 推导 / 例子 / 题解」单选——加新的会顶掉同组旧的；「易错」独立，不碰别人。
          onToggleTag: (id, tag) => {
            mutate((draft) => {
              const c = draft.cards.find((x) => x.id === id)
              if (!c) return
              const list = Array.isArray(c.tags) ? [...c.tags] : []
              const at = list.indexOf(tag)
              if (at >= 0) list.splice(at, 1)
              else {
                if (TAG_SINGLE.includes(tag)) {
                  for (const other of TAG_SINGLE) {
                    if (other === tag) continue
                    const i = list.indexOf(other)
                    if (i >= 0) list.splice(i, 1)
                  }
                }
                list.push(tag)
              }
              c.tags = list
            })
          },
          onRemoveImage: (id) => {
            mutate((draft) => {
              const c = draft.cards.find((x) => x.id === id)
              if (!c) return
              c.image = null
              c.source = null
              c.type = 'card'
            })
          },
          // 单独缩放卡片里的某张图（key = 资源路径，size = [w,h] / null 复位）
          onImgSize: (id, key, size, opts) => {
            const prev = opts && Array.isArray(opts.prev) ? opts.prev : null
            mutate((draft) => {
              const c = draft.cards.find((x) => x.id === id)
              if (!c) return
              const sizes2 = { ...(c.imgSizes || {}) }
              if (!size) delete sizes2[key]
              else sizes2[key] = [Math.round(size[0]), Math.round(size[1])]
              if (Object.keys(sizes2).length) c.imgSizes = sizes2
              else delete c.imgSizes
              // 固定尺寸卡：整块内容是按卡片缩的，图变大就必须让盒子一起长，
              // 否则 fit 会把它缩回去、拖了像没反应
              if (c.autoSize === false && size && prev) {
                const dw = Math.round(size[0]) - Math.round(prev[0])
                const dh = Math.round(size[1]) - Math.round(prev[1])
                if (Number.isFinite(dw) && Number.isFinite(dh)) {
                  c.w = Math.max(80, Math.round(c.w || 240) + dw)
                  c.h = Math.max(28, Math.round(c.h || 48) + dh)
                }
              }
            }, { history: false })
          },
          onResizeStart: (e, id, dir) => {
            const card = cardsById.get(id)
            if (!card) return
            const r = rectOf(card)
            const start = toWorld(e.clientX, e.clientY)
            pushHistory()
            const move = (ev) => {
              const p = toWorld(ev.clientX, ev.clientY)
              let w = r.w
              let hgt = r.h
              if (dir.includes('e')) w = r.w + (p.x - start.x)
              if (dir.includes('s')) hgt = r.h + (p.y - start.y)
              if (dir.includes('w')) w = r.w - (p.x - start.x)
              if (dir.includes('n')) hgt = r.h - (p.y - start.y)
              // Shift + 拖角 = 等比缩放：按变化更大的那条边算，另一边跟着比例走
              if (ev.shiftKey && dir.length === 2) {
                const ratio = r.w / Math.max(1, r.h)
                if (Math.abs(w - r.w) >= Math.abs(hgt - r.h)) hgt = w / ratio
                else w = hgt * ratio
              }
              w = Math.max(80, w)
              hgt = Math.max(28, hgt)
              mutate((draft) => {
                const c = draft.cards.find((x) => x.id === id)
                if (!c) return
                c.autoSize = false
                c.w = Math.round(w)
                c.h = Math.round(hgt)
                if (dir.includes('w')) c.x = Math.round(r.x + (r.w - w))
                if (dir.includes('n')) c.y = Math.round(r.y + (r.h - hgt))
              }, { history: false })
            }
            const up = () => {
              window.removeEventListener('pointermove', move)
            }
            window.addEventListener('pointermove', move)
            // 手机上手势被打断只发 pointercancel，必须一起收，否则手柄会「粘住」
            addReleaseListener(() => {
              up()
            })

          },        })
      }),
      // 「还有 N 条深入内容」：切深一档就能看到（只看路径时切了也看不到，索性不冒出来）
      !selfTest && !pathOnly
        ? [...learning.detailCount.entries()].map(([id, count]) => {
            const card = cardsById.get(id)
            // 已经手动收起的卡不用再提示：尾巴上的「▸ N」已经说清楚了
            if (!card || card.collapsed || !shown.has(id)) return null
            const r = rectOf(card)
            const hasKids = (learning.kids.get(id) || []).length > 0
            const at = MODES.findIndex((m) => m.id === learnMode)
            const next = MODES[Math.min(MODES.length - 1, at + 1)]
            return h(
              'button',
              {
                key: 'deep' + id,
                type: 'button',
                title: next.hint,
                onPointerDown: (e) => e.stopPropagation(),
                onClick: (e) => {
                  e.stopPropagation()
                  applyMode(next.id)
                },
                style: {
                  position: 'absolute',
                  left: r.x,
                  // 正文卡下面挂着「✓ / ? / 讲解」那一排（悬停才出），提示要让开它；
                  // 标题卡没有那一排，贴着底边即可
                  top: r.y + r.h + (card.level ? 6 : 28),
                  padding: '2px 8px',
                  borderRadius: 999,
                  border: '1px dashed rgba(127,127,140,.55)',
                  background: 'rgba(13,13,15,.9)',
                  color: 'rgba(190,196,210,.92)',
                  fontSize: 10.5,
                  cursor: 'pointer',
                  zIndex: 9,
                  whiteSpace: 'nowrap',
                },
              },
              '还有 ' + count + ' 条深入内容',
            )
          })
        : null,
      // 掌握标记（已掌握 / 有疑问）已经挪进 CardView 里渲染：它们是卡片自己的子节点，
      // 鼠标从卡片挪到按钮上不算「离开」，才能做到「悬停立刻出现 / 离开立刻消失」还点得中。
    ),
    // 连线标注层：屏幕空间（不跟画布缩放），文字始终一样大；位置每帧按视口算。
    // pointerEvents:none —— 右键要点到的是下面那层连线命中路径 / 卡片。
    labelViews.length
      ? h(
          'div',
          { 'data-mm-edge-labels': '1', style: { position: 'absolute', inset: 0, zIndex: 4, pointerEvents: 'none', overflow: 'hidden' } },
          labelViews.map((lv) =>
            h(
              'div',
              {
                key: lv.key,
                'data-mm-edge-label': lv.key,
                style: {
                  position: 'absolute',
                  left: lv.x,
                  top: lv.y,
                  transform: 'translate(-50%, -50%)',
                  padding: '1px 6px',
                  borderRadius: 999,
                  border: '1px solid ' + lv.color + '88',
                  background: (theme.panel || theme.bg) + 'f2',
                  color: lv.color,
                  fontSize: 10.5,
                  lineHeight: '15px',
                  whiteSpace: 'nowrap',
                  fontWeight: 500,
                  boxShadow: '0 1px 6px rgba(0,0,0,.28)',
                },
              },
              lv.text,
            ),
          ),
        )
      : null,
    // 拉线时指针在空白处：提示「松手会新建一张卡」（屏幕空间，跟着指针走）
    linking && linking.blank
      ? (() => {
          const x = linking.to.x * view.zoom + view.x
          const y = linking.to.y * view.zoom + view.y
          const maxX = hostSize.w ? Math.max(12, hostSize.w - 132) : 99999
          const maxY = hostSize.h ? Math.max(12, hostSize.h - 40) : 99999
          return h(
            'div',
            {
              'data-mm-link-hint': '1',
              style: {
                position: 'absolute',
                left: clamp(x + 16, 12, maxX),
                top: clamp(y + 14, 12, maxY),
                zIndex: 5,
                padding: '4px 9px',
                borderRadius: 999,
                border: '1.5px dashed ' + linkTone,
                background: (theme.panel || theme.bg) + 'e6',
                color: linkTone,
                fontSize: 11.5,
                lineHeight: '16px',
                whiteSpace: 'nowrap',
                pointerEvents: 'none',
                boxShadow: '0 2px 10px rgba(0,0,0,.3)',
              },
            },
            '松手新建卡片',
          )
        })()
      : null,
    box
      ? (() => {
          const p1 = { x: Math.min(box.x0, box.x1), y: Math.min(box.y0, box.y1) }
          const p2 = { x: Math.max(box.x0, box.x1), y: Math.max(box.y0, box.y1) }
          const sx = p1.x * view.zoom + view.x
          const sy = p1.y * view.zoom + view.y
          return h('div', {
            style: {
              position: 'absolute',
              left: sx,
              top: sy,
              width: (p2.x - p1.x) * view.zoom,
              height: (p2.y - p1.y) * view.zoom,
              border: '1px solid ' + accent,
              background: accent + '16',
              pointerEvents: 'none',
              zIndex: 20,
            },
          })
        })()
      : null,
    // 多选包围框：一圈虚线。它不只是提示——按在框里任意位置（含空白）都能整块拖动，
    // 框选一批卡之后不用再去「精准点中某一张」才能挪。
    selectionBox && !box
      ? (() => {
          const pad = 6
          return h('div', {
            'data-mm-selbox': '1',
            style: {
              position: 'absolute',
              left: selectionBox.x * view.zoom + view.x - pad,
              top: selectionBox.y * view.zoom + view.y - pad,
              width: selectionBox.w * view.zoom + pad * 2,
              height: selectionBox.h * view.zoom + pad * 2,
              border: '1px dashed ' + accent + '8c',
              borderRadius: 10,
              pointerEvents: 'none',
              zIndex: 19,
            },
          })
        })()
      : null,
    // 多选操作条：框选 / Ctrl 点选 2 张以上时浮在选区上方，直接给「复制 / 删除」
    selectionBox && !box && selection.size >= 2
      ? (() => {
          const zoom = view.zoom
          const sx = selectionBox.x * zoom + view.x
          const sy = selectionBox.y * zoom + view.y
          const sw = selectionBox.w * zoom
          const sh = selectionBox.h * zoom
          const barWidth = touchFirst ? 250 : 226
          const barHeight = touchFirst ? 42 : 36
          const hostW = hostSize.w || 0
          const hostH = hostSize.h || 0
          const centerX = hostW > 0 ? Math.min(Math.max(sx + sw / 2, barWidth / 2 + 10), hostW - barWidth / 2 - 10) : sx + sw / 2
          // 优先放选区上方；上方放不下就放下方；两边都出屏幕时夹在视口里
          const above = sy - 10 - barHeight >= 8
          let top = above ? sy - 10 - barHeight : sy + sh + 10
          if (hostH > 0) top = Math.min(Math.max(8, top), Math.max(8, hostH - barHeight - 8))
          const action = (label, icon, onClick, danger) =>
            h(
              'button',
              {
                key: label,
                type: 'button',
                'data-mm-selaction': label,
                onPointerDown: (e) => e.stopPropagation(),
                onClick: (e) => {
                  e.stopPropagation()
                  onClick()
                },
                style: {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  height: touchFirst ? 32 : 26,
                  padding: '0 10px',
                  borderRadius: 7,
                  border: '1px solid ' + (danger ? 'rgba(240,101,101,.34)' : 'rgba(127,127,140,.3)'),
                  background: danger ? 'rgba(240,101,101,.08)' : 'transparent',
                  color: danger ? '#ff9d9d' : '#e8e9ee',
                  fontSize: touchFirst ? 12.5 : 11.5,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                },
              },
              icon ? h(Icon, { name: icon, size: touchFirst ? 14 : 12 }) : null,
              label,
            )
          return h(
            'div',
            {
              'data-mm-selbar': '1',
              onPointerDown: (e) => e.stopPropagation(),
              style: {
                position: 'absolute',
                left: centerX,
                top,
                transform: 'translate(-50%, 0)',
                zIndex: 26,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 7px',
                borderRadius: 10,
                border: '1px solid rgba(127,127,140,.28)',
                background: 'rgba(22,23,28,.96)',
                boxShadow: '0 12px 28px rgba(0,0,0,.45)',
                backdropFilter: 'blur(6px)',
                whiteSpace: 'nowrap',
              },
            },
            h('span', { style: { fontSize: 11, color: '#8b90a0', padding: '0 2px' } }, '已选 ' + selection.size + ' 张'),
            action('复制', 'copy', () => duplicateCards([...selection])),
            action('删除', 'trash', () => deleteCards([...selection]), true),
          )
        })()
      : null,
    // 左上：搜索框已经挪进顶栏、贴着画布名字（见 Editor.js 的 MapSearch）。
    // 这里只留 `Ctrl/⌘+F` 那个入口：焦点由 Editor 按 id 去抓，画布不用知道框在哪儿。
    // 右上：绘图板 / 与这张图的 Agent 对话 / 材料
    h(
      'div',
      { style: { position: 'absolute', right: (compact ? 10 : 14) + hudInset, top: compact ? 10 : 14, zIndex: 25, display: 'flex', gap: 6 } },
      h(ToolButton, {
        icon: 'draw',
        label: compact ? undefined : '绘图',
        title: '绘图板：画图后放进画布 / 存成模版 / 存成草稿',
        onClick: () => onOpenDrawing && onOpenDrawing(),
        style: { borderColor: 'rgba(122,162,255,.5)', background: 'rgba(122,162,255,.1)' },
      }),
      h(ToolButton, {
        icon: 'spark',
        label: compact ? undefined : 'AI 对话',
        title: '跟这张图的 Agent 说话',
        onClick: () => onOpenAgent('chat'),
      }),
      h(ToolButton, {
        icon: 'plus',
        label: compact ? undefined : '材料',
        title: '导入材料并让 Agent 画图',
        onClick: () => onOpenAgent('material'),
      }),
    ),
    // 学习/视图工具 + 缩放。
    // 窄屏：合成一条贴底的横条（左边工具横向滚、右边缩放固定），避免两个浮块在 390px 上打架；
    // 桌面：维持左下 + 右下两组浮动。
    compact
      ? h(
          'div',
          {
            key: 'bottom-bar',
            'data-mm-bar': '1',
            style: {
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 25,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'stretch',
              padding: '7px 8px',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 7px)',
              background: hudBg,
              borderTop: hudBorder,
              backdropFilter: 'none',
            },
          },
          // 路径条并进底条当第一行：同一块底、同样的左右内边距，跟符号/缩放是一条线
          pathBarReady
            ? h('div', { style: { paddingBottom: 7, marginBottom: 7, borderBottom: hudBorder } }, renderPathBar(true))
            : null,
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
            h(
              'div',
              {
                style: {
                  flex: '1 1 auto',
                  minWidth: 0,
                  display: 'flex',
                  gap: 6,
                  overflowX: 'auto',
                  overflowY: 'hidden',
                  WebkitOverflowScrolling: 'touch',
                  scrollbarWidth: 'none',
                },
              },
              toolButtons(true),
            ),
            h('div', { style: { flex: '0 0 auto', display: 'flex', gap: 2, alignItems: 'center', borderLeft: hudBorder, paddingLeft: 6 } }, zoomButtons(true)),
          ),
        )
      : h(
          'div',
          {
            key: 'bottom-hud',
            style: {
              position: 'absolute',
              left: 14,
              // 右侧让开 AI 面板：面板是不透明抽屉，压在画布上面；不让的话
              // 路径条最右那颗「退出」正好在它下面
              right: 14 + hudInset,
              bottom: 14,
              zIndex: 25,
              // 2026-12-13：路径条仍然夹在左右两组中间、贴着底（不另起一行），
              // 靠上面那套小一号的按钮把宽度压到一行内。
              display: 'flex',
              alignItems: 'flex-end',
              gap: 12,
              // 整块只用来排版：空白处的指针事件放给画布，只有按钮自己接
              pointerEvents: 'none',
            },
          },
          h(
            'div',
            { style: { flex: '0 0 auto', display: 'flex', alignItems: 'flex-end', pointerEvents: 'auto' } },
            viewTools,
          ),
          pathBarReady
            ? h(
                'div',
                { style: { flex: '1 1 0', minWidth: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none' } },
                renderPathBar(false),
              )
            : null,
          h(
            'div',
            {
              style: {
                flex: '0 0 auto',
                marginLeft: pathBarReady ? 0 : 'auto',
                display: 'flex',
                gap: 4,
                background: hudBg,
                border: hudBorder,
                borderRadius: 9,
                padding: 3,
                pointerEvents: 'auto',
              },
            },
            zoomButtons(false),
          ),
        ),
    symbolPalette,
    menu ? h(ContextMenu, { menu, onClose: () => setMenu(null), onPick: applyMenu, card: menu.id ? cardsById.get(menu.id) : null, count: selection.size, hasKids: menu.id ? (learning.kids.get(menu.id) || []).length > 0 : false, collapsed: Boolean(menu.id && cardsById.get(menu.id)?.collapsed), colors: { bg: '#16171c', text: '#e8e9ee' }, compact, touch: touchFirst }) : null,
    // 触摸专用操作条：键盘的替身（Tab/Enter/Delete 在手机上没有）
    selection.size === 1 && touchFirst && !editingId
      ? h(TouchActionBar, {
          card: cardsById.get([...selection][0]),
          onEdit: () => startEdit([...selection][0]),
          onChild: () => addRelative([...selection][0], 'child'),
          onSibling: () => addRelative([...selection][0], 'sibling'),
          onDuplicate: () => duplicateCard([...selection][0]),
          onMore: (event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            const id = [...selection][0]
            setMenu({ x: rect.left, y: rect.top, id, canvas: null })
          },
          onDelete: () => deleteCards([...selection]),
          accent,
        })
      : null,
    edgeMenu
      ? h(EdgeMenu, {
          at: edgeMenu,
          edge: (doc.edges || []).find((x) => x.id === edgeMenu.id) || null,
          onClose: () => setEdgeMenu(null),
          onDelete: () => {
            mutate((draft) => {
              draft.edges = draft.edges.filter((e) => e.id !== edgeMenu.id)
            })
            setEdgeMenu(null)
          },
          onSetType: (type) => {
            patchEdge(edgeMenu.id, { kind: 'branch', type })
            if (edgeMenu.auto) setEdgeMenu(null)
          },
          // 一个「切换朝向」就够：单箭头在发起 → 目标和目标 → 发起之间来回翻
          onFlipDir: () => {
            const e = (doc.edges || []).find((x) => x.id === edgeMenu.id)
            patchEdge(edgeMenu.id, { dir: branchDirOf(e) === 'fwd' ? 'back' : 'fwd' })
            if (edgeMenu.auto) setEdgeMenu(null)
          },
          onToTrunk: () => {
            patchEdge(edgeMenu.id, { kind: 'tree' })
            setEdgeMenu(null)
          },
        })
      : null,
    // 学习路径控制条已并进底条（窄屏）或 bottom-hud 行（桌面），这里不再单独浮一层
    // 整图体检结果：只列问题，点「定位」跳到那张卡
    audit ? renderAudit() : null,
    // 出题浮层：题目 / 图 / 答案，可收进导图
    quiz ? renderQuiz() : null,
    // 快捷键面板
    helpOpen
      ? h(
          Modal,
          { title: touchFirst ? '手势与操作' : '快捷键与操作', onClose: () => setHelpOpen(false) },
          h(
            'div',
            { style: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', fontSize: 12.5, color: '#cfd3dd' } },
            // 注意别多包一层数组：之前写成 `...[ [ 整个列表 ] ].map(...)`，每一行都被当成两格，
            // 面板里只剩两行（verify-ux 的「帮助面板写了 Tab / Enter」就是这么挂的）
            ...(touchFirst
              ? [
                  ['单指拖空白', '平移画布'],
                  ['双指捏合', '缩放（以两指中点为中心）'],
                  ['点一下卡片', '选中'],
                  ['双击卡片', '编辑文字'],
                  ['长按卡片', '菜单：AI 解释 / 标题卡级别 / 子卡'],
                  ['点空白', '关闭菜单、取消选中'],
                  ['点卡片右侧 +', '拖出主干或支线（+下面写着「主干 / 支线」）'],
                  ['新建支线后', '在松手处弹出连线菜单，种类默认「关联」，点一种就改'],
                  ['编辑卡片时点左侧标签按钮', '加 / 取消标签（卡片左缘一条色条）'],
                  ['编辑卡片时点右下角按钮', '自适应 / 固定、插图'],
                  ['底部工具栏', '左边「符号」+「出题」/「视图」（默认展开：层级 / 自测），右边缩放'],
                  ['选中带「公式」或「概念」的卡 → 左下「出题」', 'AI 拿这张卡和主干 / 支线相连的知识出一道正常难度的题，需要画图时它自己画；可「收进导图」变成一对题解卡'],
                  ['长按卡片 → 路径 → 脉络 / 推导', '沿主干向上走；推导则沿推导支线逐层往下'],
                ]
              : [
                  ['双击卡片', '编辑文字'],
                  ['Enter', '编辑选中的卡片'],
                  ['Tab', '从选中卡长出子卡'],
                  ['Shift+Enter', '从选中卡长出同级卡'],
                  ['右键拖动', '平移画布（单击右键还是弹菜单）'],
                  ['空格 + 拖动', '平移画布'],
                  ['卡片右侧 +', '上「主干」下「支线」，拖出对应的连线 / 子卡'],
                  ['新建支线后', '在松手处弹出连线菜单，默认「关联」，点一种就改'],
                  ['拖角 / Shift+拖角', '自由缩放 / 等比缩放'],
                  ['编辑卡片时拖图右下小点', '单独缩放卡片里的图片；Shift 自由，双击复位'],
                  ['编辑卡片时点公式', '弹出可修改的格子（上下限 / 底数 / 化合价…），Enter 应用；右键公式直接改写法'],
                  ['符号面板里正面染蓝的符号', '蓝的那几格就是可修改的值（蓝 □ = 还能补），点一下先让你填，再填 Enter 应用'],
                  ['编辑卡片时点图右上角 ⤢', '看大图（浮层，点一下关掉）'],
                  ['鼠标停在卡片上（或编辑时）', '左侧点标签：概念 / 公式 / 推导 / 例子 / 题解 选一个，易错可以叠加'],
                  ['选中带「公式」或「概念」的卡 → 左下「出题」', 'AI 拿这张卡和主干 / 支线相连的知识出一道正常难度的题，需要画图时它自己画；可「收进导图」变成一对题解卡'],
                  ['编辑卡片时点右下角按钮', '自适应 / 固定、插图（标题卡没有插图）'],
                  ['空白拖动', '框选多张'],
                  ['框选后按住框里任意处拖动', '整块移动选中的卡片（不用点中某一张）'],
                  ['滚轮', '缩放（Ctrl+滚轮同效）'],
                  ['Ctrl/⌘ + Z', '撤销；加 Shift 重做'],
                  ['Ctrl/⌘ + F', '搜索卡片'],
                  ['鼠标停在正文卡上', '卡片下方出「已掌握 / 有疑问」，不用先进自测'],
                  ['[ / ]', '学习路径：上一站 / 下一站'],
                  ['右键卡片 → 路径 → 脉络 / 推导', '沿主干向上走到这张卡；推导沿推导支线按层往下走'],
                  ['Esc', '退出编辑 / 关掉路径条 / 取消选中'],
                  ['Ctrl/⌘ + V 或 右键空白 → 粘贴', '剪贴板里的文字 / 图片直接变成新卡'],
                  ['Delete / Backspace', '删除选中'],
                  ['右键卡片', 'AI 解释 / 标题卡级别 / 收起 / 子卡'],
                  ['右键空白', '新建卡片 / 粘贴 / 全部展开 / 适应画布'],
                  ['右键连线', '支线：改种类 / 切换朝向 / 删除；主干：改为支线 / 删除'],
                  ['?', '打开这个面板'],
                ]).map(([key, desc]) =>
              h(React.Fragment, { key },
                h('span', { style: { fontWeight: 600, color: '#7aa2ff' } }, key),
                h('span', { style: { color: '#9aa0ad' } }, desc),
              ),
            ),
          ),
        )
      : null,
    // 空图引导：画布动过一次（拖动 / 缩放 / 排版 / 自动排版）就收掉，不再盖在图上
    (doc.cards || []).length <= 1 && !editingId && !guideDone
      ? h(
          'div',
          {
            onPointerDown: (e) => e.stopPropagation(),
            style: {
              position: 'absolute',
              left: '50%',
              top: '58%',
              transform: 'translate(-50%, 0)',
              zIndex: 20,
              display: 'grid',
              gap: 8,
              justifyItems: 'center',
              pointerEvents: 'none',
            },
          },
          h('div', { style: { fontSize: 12, color: textColor + '99', opacity: 0.9 } }, '这张图还只有一张标题卡'),
          h(
            'div',
            { style: { display: 'flex', gap: 8, pointerEvents: 'auto' } },
            h(ToolButton, {
              icon: 'spark',
              label: '跟 Agent 说个主题',
              title: '它会直接往这张图里建结构',
              onClick: () => onOpenAgent('chat'),
            }),
            h(ToolButton, {
              icon: 'plus',
              label: '导入材料',
              title: 'md / Word / PPT / PDF / 图片（视频暂不支持）',
              onClick: () => onOpenAgent('material'),
            }),
            h(ToolButton, {
              icon: 'help',
              label: '看快捷键',
              onClick: () => setHelpOpen(true),
            }),
          ),
        )
      : null,
    // 轻提示：切了视图这类「做完了但画布上看不出差别」的操作，给一句就走
    flash
      ? h(
          'div',
          {
            'data-mm-flash': '1',
            style: {
              position: 'absolute',
              left: '50%',
              bottom: 62,
              transform: 'translateX(-50%)',
              zIndex: 30,
              padding: '6px 14px',
              borderRadius: 999,
              background: hudBg,
              border: hudBorder,
              color: textColor,
              fontSize: 12,
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
              boxShadow: '0 8px 24px rgba(0,0,0,.45)',
            },
          },
          flash,
        )
      : null,
  )
}

const SYMBOL_BASE_FONT = 16

/**
 * 符号按钮正面直接画符号本身（KaTeX），名字只放在自绘 tooltip 里。
 *
 * 缩放规则（2026-12-12）：以前「单字符 14px、复杂 10.5px」，∫ 的上下限、化学式远看全是糊的。
 * 现在一律按**格子**定量：量出符号的自然尺寸，缩放到「高 ≈ 格子的 62%」，太宽的按宽度收，
 * 小的放大最多 1.7 倍（别把 · 放大成球）。这样 α、∫、\frac{a}{b}、\ce{SO4^2-} 摆在一起轻重一致。
 */
function SymbolGlyph({ latex }) {
  const html = React.useMemo(() => renderMath(latex, false), [latex])
  const ref = React.useRef(null)
  React.useLayoutEffect(() => {
    const span = ref.current
    if (!span) return
    const katex = span.querySelector('.katex')
    const host = span.parentElement
    if (!katex || !host) return
    const boxW = Math.max(20, host.clientWidth - 8)
    const boxH = Math.max(20, host.clientHeight - 8)
    const w = katex.offsetWidth || 1
    const h = katex.offsetHeight || 1
    const scale = Math.max(0.45, Math.min(1.7, Math.min((boxH * 0.62) / h, boxW / w)))
    katex.style.transformOrigin = 'center center'
    katex.style.transform = 'scale(' + scale.toFixed(3) + ')'
  }, [latex])
  if (!html) return h('span', { style: { fontSize: SYMBOL_BASE_FONT } }, latex)
  return h('span', {
    ref,
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: SYMBOL_BASE_FONT,
      pointerEvents: 'none',
    },
    dangerouslySetInnerHTML: { __html: html },
  })
}

const SYMBOL_RECENT_KEY = 'dsh-mindmap:symbolRecent'
const SYMBOL_RECENT_MAX = 18

/** 最近点过的符号（本机 localStorage；读不出来就当没有，不影响面板）。 */
function readRecentSymbols() {
  try {
    const list = JSON.parse(window.localStorage.getItem(SYMBOL_RECENT_KEY) || '[]')
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, SYMBOL_RECENT_MAX) : []
  } catch (error) {
    return []
  }
}

/** 记一次点击，返回新的「最近」列表（最新的在最前，重复的挪到最前而不是占两格）。 */
function rememberSymbol(latex) {
  const list = [latex, ...readRecentSymbols().filter((x) => x !== latex)].slice(0, SYMBOL_RECENT_MAX)
  try {
    window.localStorage.setItem(SYMBOL_RECENT_KEY, JSON.stringify(list))
  } catch (error) {
    /* 存不下就算了 */
  }
  return list
}

function SymbolPalette({ onPick, onClose, compact }) {
  const [recent, setRecent] = React.useState(readRecentSymbols)
  // 有「最近」就默认开它：日常是反复插那十几个符号，不用每次先找组
  const [groupId, setGroupId] = React.useState(() => (readRecentSymbols().length ? 'recent' : SYMBOL_GROUPS[0].id))
  const [query, setQuery] = React.useState('')

  React.useEffect(() => {
    // 点「符号」按钮自己不算点外面：否则 pointerdown 先把它关掉、click 又打开，永远关不掉
    const close = (e) => {
      if (e && e.target && e.target.closest && e.target.closest('[data-mm-keep-edit]')) return
      onClose()
    }
    const timer = setTimeout(() => window.addEventListener('pointerdown', close), 0)
    // 捕获阶段先吃掉 Esc：否则画布的 Esc 会顺手把编辑收了
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // 「最近」是虚拟分组：只存 latex，读回来时按当前符号库还原（库里删掉的符号自动消失）
  const allItems = React.useMemo(() => SYMBOL_GROUPS.reduce((acc, g) => acc.concat(g.items), []), [])
  const groups = React.useMemo(() => {
    const byLatex = new Map(allItems.map((item) => [item.latex, item]))
    const items = recent.map((latex) => byLatex.get(latex)).filter(Boolean)
    return items.length ? [{ id: 'recent', name: '最近', items }].concat(SYMBOL_GROUPS) : SYMBOL_GROUPS
  }, [recent, allItems])
  const group = groups.find((g) => g.id === groupId) || groups[0]
  const hits = React.useMemo(() => searchSymbols(query), [query])
  const items = query.trim() ? hits.map((x) => x.item) : group.items

  // 自家 tooltip：原生的 title 会把 `$…$` 原文（用户眼里的 markdown 字样）摆出来，
  // 而且正好压在鼠标指针下面看不清。这里只显示中文名 + 能填哪几格，位置贴在按钮上方。
  const panelRef = React.useRef(null)
  const tipTimer = React.useRef(null)
  const [tip, setTip] = React.useState(null)
  const hideTip = React.useCallback(() => {
    clearTimeout(tipTimer.current)
    setTip(null)
  }, [])
  const showTip = React.useCallback((el, item, hint) => {
    clearTimeout(tipTimer.current)
    if (!el) return
    // 触屏点一下就直接插入了，弹 tip 只会挡着
    tipTimer.current = setTimeout(() => {
      const panel = panelRef.current
      if (!panel) return
      const r = el.getBoundingClientRect()
      const p = panel.getBoundingClientRect()
      const half = 132
      const x = Math.max(Math.min(r.left - p.left + r.width / 2, Math.max(half, p.width - half)), half)
      setTip({ x, y: r.top - p.top - 8, name: item.name, hint: hint || '' })
    }, 150)
  }, [])
  React.useEffect(() => () => clearTimeout(tipTimer.current), [])

  const cell = (item, key, size = 32) => {
    // 能填参数的符号：按钮正面把「能改的几格」染蓝（空的画成蓝 □），照 MathType / Word 公式
    // 的「模板 + 占位符」来，但不换掉已有内容——`\frac{a}{b}` 和 `\frac{d}{dx}` 才不会长成一个样。
    const form = matchFormula(item.latex)
    const hint = form ? '点一下可填：' + form.form.fields.map((f) => f.label).join(' / ') : ''
    return h(
      'button',
      {
        key,
        type: 'button',
        'data-symbol': item.latex,
        'data-name': item.name,
        'data-editable': form ? '1' : undefined,
        onPointerDown: (e) => e.preventDefault(),
        onPointerEnter: (e) => {
          if (e.pointerType === 'touch') return
          showTip(e.currentTarget, item, hint)
        },
        onPointerLeave: hideTip,
        onClick: () => {
          hideTip()
          // 一次只关一次的话，连续插多个符号得反复开面板；这里保持打开
          setRecent(rememberSymbol(item.latex))
          onPick(symbolSnippet(item))
        },
        style: {
          gridColumn: item.wide ? 'span 2' : undefined,
          position: 'relative',
          height: size,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '0 2px',
          borderRadius: 6,
          border: '1px solid rgba(127,127,140,.22)',
          background: 'rgba(127,127,140,.08)',
          color: '#e8e9ee',
          cursor: 'pointer',
          overflow: 'hidden',
        },
      },
      h(SymbolGlyph, { latex: form ? previewTex(item.latex) : item.latex }),
    )
  }

  const cols = compact ? 6 : 9
  // 格子放大到 44：复杂符号（上下限、分式、化学式）才有地方展开；缩放由 SymbolGlyph 按格子统一算
  const cellSize = compact ? 48 : 44

  const body = [
    h(
      'div',
      { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 } },
      h('input', {
        value: query,
        onChange: (e) => {
          hideTip()
          setQuery(e.target.value)
        },
        placeholder: '搜符号',
        style: {
          flex: '1 1 auto',
          minWidth: 0,
          height: compact ? 34 : 26,
          border: '1px solid rgba(127,127,140,.28)',
          borderRadius: 7,
          background: 'rgba(0,0,0,.25)',
          color: '#e8e9ee',
          // 手机上 <16px 的输入框会让 iOS Safari 自动放大整页，之后不会自己缩回去
          fontSize: compact ? 16 : 12,
          padding: '0 8px',
          outline: 'none',
        },
      }),
      query.trim() ? h('span', { style: { fontSize: 10.5, color: '#8b90a0', flex: '0 0 auto' } }, items.length + ' 条') : null,
    ),
    query.trim()
      ? null
      : h(
          'div',
          { key: 'groups', style: { display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 7 } },
          groups.map((g) =>
            h(
              'button',
              {
                key: g.id,
                type: 'button',
                onPointerDown: (e) => e.preventDefault(),
                onClick: () => {
                  hideTip()
                  setGroupId(g.id)
                },
                style: {
                  height: compact ? 30 : 24,
                  padding: '0 8px',
                  borderRadius: 999,
                  cursor: 'pointer',
                  fontSize: 11.5,
                  border: '1px solid ' + (g.id === group.id ? 'rgba(122,162,255,.6)' : 'rgba(127,127,140,.25)'),
                  background: g.id === group.id ? 'rgba(122,162,255,.18)' : 'transparent',
                  color: g.id === group.id ? '#cfe0ff' : '#b9bfcd',
                },
              },
              g.name,
            ),
          ),
          // 图例：正面染蓝的那几格点开能改（蓝 □ 表示「这里还能补」）
          h(
            'span',
            {
              key: 'pen-legend',
              style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: '#8b90a0', marginLeft: 2 },
            },
            h('span', { style: { color: '#8fb4ff', fontSize: 12, lineHeight: 1 } }, 'a'),
            '蓝色 = 可填',
          ),
        ),
    h(
      'div',
      {
        key: 'grid',
        onScroll: hideTip,
        style: { display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gridAutoFlow: 'dense', gap: 3, maxHeight: compact ? '46vh' : 320, overflow: 'auto' },
      },
      items.length ? items.map((item, i) => cell(item, (item.name || '') + i, cellSize)) : h('div', { style: { gridColumn: '1 / -1', padding: '18px 4px', fontSize: 12, color: '#8b90a0' } }, '没找到'),
    ),
  ]

  // tooltip 挂在面板根节点上（不进网格的滚动区，否则会被裁掉），由按钮的 pointerenter 定位；
  // `pointerEvents: none` 保证它既不挡点击、也不会自己触发 pointerleave。
  const tipNode = tip
    ? h(
        'div',
        {
          key: 'tip',
          'data-mm-symbol-tip': '1',
          style: {
            position: 'absolute',
            left: tip.x,
            top: tip.y,
            transform: 'translate(-50%, -100%)',
            width: 'max-content',
            maxWidth: 240,
            padding: '5px 9px',
            borderRadius: 8,
            background: 'rgba(13,13,15,.96)',
            border: '1px solid rgba(127,127,140,.35)',
            boxShadow: '0 10px 26px rgba(0,0,0,.5)',
            pointerEvents: 'none',
            zIndex: 60,
          },
        },
        h('div', { style: { fontSize: 11.5, fontWeight: 600, color: '#e8e9ee' } }, tip.name),
        tip.hint ? h('div', { style: { fontSize: 10.5, color: '#9aa0ad', marginTop: 2 } }, tip.hint) : null,
      )
    : null

  if (compact) {
    // 窄屏：底部抽屉。404px 的浮窗在 390px 屏幕上必然溢出。
    // 外面这层 `data-mm-symbols` 不能少：编辑面失焦时要靠它认出「点的是符号面板，不是收工」
    // （见 CardEditor 的 onBlur），否则一边编辑一边插符号会被直接踢出编辑。
    return h(
      Sheet,
      { title: '符号库', onClose },
      h('div', { 'data-mm-symbols': '1', 'data-mm-wheel': '1', style: { display: 'grid', gap: 4, alignContent: 'start' } }, body),
    )
  }

  return h(
    'div',
    {
      'data-mm-symbols': '1',
      // 面板里滚轮归自己（符号网格往下翻），别让画布缩放
      'data-mm-wheel': '1',
      ref: panelRef,
      onPointerDown: (e) => e.stopPropagation(),
      onPointerLeave: hideTip,
      style: {
        position: 'absolute',
        left: 14,
        // 两行工具条（符号 / 视图）+ 缝：浮层要整个盖在它们上面
        bottom: 84,
        width: 404,
        maxWidth: 'calc(100vw - 24px)',
        background: '#16171c',
        border: '1px solid rgba(127,127,140,.3)',
        borderRadius: 12,
        padding: 8,
        boxShadow: '0 16px 40px rgba(0,0,0,.55)',
        zIndex: 40,
      },
    },
    tipNode ? body.concat(tipNode) : body,
  )
}

/**
 * 卡片类型：右键里只留「标题卡 / 正文卡」两项，级别放进「标题卡」的悬浮子菜单。
 * 级别仍然只给 1–3 级（跟以前右键的四个选项一一对应，只是换了入口）。
 */
const TITLE_LEVELS = [
  [1, '一级标题'],
  [2, '二级标题'],
  [3, '三级标题'],
]

function ContextMenu({ menu, onClose, onPick, card, count, hasKids, collapsed, compact, touch }) {
  const boxRef = React.useRef(null)
  const [pos, setPos] = React.useState({ x: menu.x, y: menu.y })
  // 级联子菜单：鼠标移到「标题卡」/「路径」上，在旁边弹出对应的一组
  const titleRef = React.useRef(null)
  const pathRef = React.useRef(null)
  const subRef = React.useRef(null)
  const [sub, setSub] = React.useState(null)
  const [subPos, setSubPos] = React.useState(null)
  const [levelOpen, setLevelOpen] = React.useState(false)
  const [pathOpen, setPathOpen] = React.useState(false)
  const subTimer = React.useRef(null)
  // 菜单贴着屏幕右下角时会被裁掉：量完真实尺寸后往里收（窄屏抽屉不需要）
  React.useLayoutEffect(() => {
    if (compact) return
    const el = boxRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const pad = 8
    const x = Math.max(pad, Math.min(menu.x, window.innerWidth - r.width - pad))
    const y = Math.max(pad, Math.min(menu.y, window.innerHeight - r.height - pad))
    setPos({ x, y })
  }, [menu.x, menu.y, count, card && card.id, compact])
  // 子菜单要量完自己的真实尺寸再决定「往右还是往左、会不会冲出下边」，
  // 否则贴着屏幕右缘/底边时会被裁掉一半（用户明确要求「不要显示不全」）。
  React.useLayoutEffect(() => {
    if (!sub) {
      setSubPos(null)
      return
    }
    const el = subRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const pad = 8
    let left = sub.rect.right + 4
    if (left + r.width > window.innerWidth - pad) left = sub.rect.left - 4 - r.width
    if (left < pad) left = pad
    let top = sub.rect.top - 5
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - pad - r.height)
    setSubPos({ left, top })
  }, [sub])
  React.useEffect(() => () => clearTimeout(subTimer.current), [])
  React.useEffect(() => {
    const close = () => onClose()
    window.addEventListener('pointerdown', close)
    // 滚轮缩放 / 页面上滚动时菜单留在原地很突兀，直接收起
    window.addEventListener('wheel', close, { passive: true })
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('wheel', close)
      window.removeEventListener('resize', close)
    }
  }, [onClose])

  const openSub = (kind, el) => {
    clearTimeout(subTimer.current)
    if (!el) return
    setSub({ kind, rect: el.getBoundingClientRect() })
  }
  const keepSub = () => clearTimeout(subTimer.current)
  /** 鼠标从主菜单挪到子菜单中间有空隙：留一点时间再收，来回划不闪。 */
  const closeSubSoon = () => {
    clearTimeout(subTimer.current)
    subTimer.current = setTimeout(() => setSub(null), 160)
  }

  const item = (label, onClick, opts = {}) =>
    h(
      'div',
      {
        key: opts.key || label,
        ref: opts.innerRef,
        onClick: (e) => {
          e.stopPropagation()
          if (onClick) onClick()
        },
        style: {
          // 触摸下每项至少 44px 高：30px 的行在手机上点十次错三次
          padding: compact ? '12px 14px' : '6px 12px',
          fontSize: compact ? 14.5 : 12.5,
          borderRadius: 8,
          cursor: 'pointer',
          color: opts.danger ? '#f06565' : '#e8e9ee',
          opacity: opts.disabled ? 0.45 : 1,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
          whiteSpace: 'nowrap',
        },
        onMouseEnter: (e) => {
          e.currentTarget.style.background = 'rgba(127,127,140,.16)'
          if (opts.onEnter) opts.onEnter()
        },
        onMouseLeave: (e) => {
          e.currentTarget.style.background = 'transparent'
          if (opts.onLeave) opts.onLeave()
        },
      },
      label,
      opts.hint || null,
    )

  // 类型那一段：桌面 = 「标题卡」（悬停/点击出子菜单）+「正文卡」；窄屏 = 点「标题卡」就地展开级别。
  // 三项都不打勾：这里不标「当前是哪一型」（用户要求）。
  const levelSection = compact
    ? [
        item('标题卡', () => setLevelOpen((v) => !v), {
          key: 'card-type-title',
          hint: h('span', { style: { opacity: 0.5, fontSize: 12 } }, levelOpen ? '⌃' : '⌄'),
        }),
        levelOpen
          ? h(
              'div',
              { key: 'card-type-levels', style: { display: 'grid', gap: 4, paddingLeft: 14 } },
              TITLE_LEVELS.map(([n, label]) => item(label, () => onPick('level', n), { key: 'level-' + n })),
            )
          : null,
        item('正文卡', () => onPick('level', 0), { key: 'card-type-body' }),
      ]
    : [
        item('标题卡', () => openSub('level', titleRef.current), {
          key: 'card-type-title',
          innerRef: titleRef,
          hint: h('span', { style: { opacity: 0.55, fontSize: 14, lineHeight: 1 } }, '›'),
          onEnter: () => openSub('level', titleRef.current),
          onLeave: closeSubSoon,
        }),
        item('正文卡', () => onPick('level', 0), { key: 'card-type-body' }),
      ]

  // 桌面：路径已搬到左下工具条，右键菜单里不再有这一段。
  // 窄屏：底条没有「路径」入口，所以抽屉里保留（否则手机上没法进路径 / AI 学习）。
  const pathSection = compact
    ? [
        item('路径', () => setPathOpen((v) => !v), {
          key: 'path',
          hint: h('span', { style: { opacity: 0.5, fontSize: 12 } }, pathOpen ? '⌃' : '⌄'),
        }),
        pathOpen
          ? h(
              'div',
              { key: 'path-items', style: { display: 'grid', gap: 4, paddingLeft: 14 } },
              item('脉络', () => onPick('path', 'thread'), { key: 'path-thread' }),
              item('推导', () => onPick('path', 'derive'), {
                key: 'path-derive',
                hint: h('span', { style: { opacity: 0.5, fontSize: 11 } }, '逐层'),
              }),
              item('AI 学习', () => onPick('learn'), {
                key: 'path-learn',
                hint: h('span', { style: { opacity: 0.5, fontSize: 11 } }, '自动讲'),
              }),
            )
          : null,
      ]
    : []

  const entries = menu.id
    ? [
        item('AI 解释', () => onPick('explain')),
        h('div', { key: 'd0', style: { height: 1, background: 'rgba(127,127,140,.2)', margin: '4px 6px' } }),
        ...pathSection,
        pathSection.length
          ? h('div', { key: 'd1', style: { height: 1, background: 'rgba(127,127,140,.2)', margin: '4px 6px' } })
          : null,
        ...levelSection,
        // 分隔线跟着「对齐」这几项走：只选一张卡时整段都不出现，别留一条空分隔
        count > 1 ? h('div', { key: 'd2', style: { height: 1, background: 'rgba(127,127,140,.2)', margin: '4px 6px' } }) : null,
        count > 1 ? item('选中 ' + count + ' 张 · 左对齐', () => onPick('align', 'left')) : null,
        count > 1 ? item('顶对齐', () => onPick('align', 'top')) : null,
        count > 1 ? item('水平等距', () => onPick('align', 'hdist')) : null,
        count > 1 ? item('垂直等距', () => onPick('align', 'vdist')) : null,
        h('div', { key: 'd3', style: { height: 1, background: 'rgba(127,127,140,.2)', margin: '4px 6px' } }),
        item('新建子卡', () => onPick('child')),
        item('新建同级', () => onPick('sibling')),
        hasKids ? item(collapsed ? '展开后续' : '收起后续', () => onPick('collapse')) : null,
        count > 1 ? item('复制选中 ' + count + ' 张', () => onPick('duplicate')) : item('复制一张', () => onPick('duplicate')),
        count > 1 ? item('删除选中 ' + count + ' 张', () => onPick('delete'), { danger: true }) : item('删除', () => onPick('delete'), { danger: true }),
      ]
    : [
        item('新建卡片', () => onPick('new')),
        item('AI 体检这张图', () => onPick('audit'), {
          hint: h('span', { style: { opacity: 0.5, fontSize: 10.5 } }, '找出讲不通的地方'),
        }),
        item('粘贴', () => onPick('paste')),
        item('全部展开', () => onPick('expandAll')),
        item('全部收起', () => onPick('collapseAll')),
        item('适应画布', () => onPick('fit')),
      ]

  // 窄屏：贴着底部的抽屉。浮在手指下面、还被屏幕边缘裁掉的小菜单在手机上不可用
  if (compact) return h(Sheet, { title: menu.id ? '卡片操作' : '画布操作', onClose, guard: touch }, entries)

  // 桌面级联子菜单：只剩「标题卡」这一组（路径已经搬到左下工具条）
  const subEntries = sub && sub.kind === 'level'
    ? TITLE_LEVELS.map(([n, label]) => item(label, () => onPick('level', n), { key: 'level-' + n }))
    : null
  const submenu = sub
    ? h(
        'div',
        {
          ref: subRef,
          'data-mm-submenu': '1',
          onPointerDown: (e) => e.stopPropagation(),
          onMouseEnter: keepSub,
          onMouseLeave: closeSubSoon,
          style: {
            position: 'fixed',
            left: subPos ? subPos.left : sub.rect.right + 4,
            top: subPos ? subPos.top : sub.rect.top,
            zIndex: 71,
            minWidth: sub.kind === 'path' ? 150 : 112,
            padding: 5,
            background: '#16171c',
            border: '1px solid rgba(127,127,140,.3)',
            borderRadius: 10,
            boxShadow: '0 16px 40px rgba(0,0,0,.55)',
            visibility: subPos ? 'visible' : 'hidden',
          },
        },
        subEntries,
      )
    : null

  return h(
    'div',
    {
      ref: boxRef,
      onPointerDown: (e) => e.stopPropagation(),
      style: {
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        zIndex: 70,
        minWidth: 180,
        padding: 5,
        background: '#16171c',
        border: '1px solid rgba(127,127,140,.3)',
        borderRadius: 10,
        boxShadow: '0 16px 40px rgba(0,0,0,.55)',
      },
    },
    entries,
    submenu,
  )
}

/**
 * 触摸专用操作条：键盘的替身。
 * 手机上既没有 Tab/Enter/Delete，也没有右键 —— 选中一张卡时把最常用的六个动作
 * 直接摊在手指够得到的位置（贴底，避开底部工具条）。
 */
function TouchActionBar({ card, onEdit, onChild, onSibling, onDuplicate, onMore, onDelete, accent }) {
  if (!card) return null
  const btn = (key, label, onClick, opts = {}) =>
    h(
      'button',
      {
        key,
        type: 'button',
        onClick: (e) => {
          e.stopPropagation()
          onClick(e)
        },
        style: {
          flex: '1 1 0',
          minWidth: 0,
          height: 44,
          padding: '0 6px',
          borderRadius: 9,
          border: '1px solid ' + (opts.danger ? 'rgba(240,101,101,.45)' : 'rgba(127,127,140,.3)'),
          background: opts.primary ? accent + '26' : 'rgba(127,127,140,.12)',
          color: opts.danger ? '#f06565' : '#e8e9ee',
          fontSize: 12.5,
          fontWeight: opts.primary ? 600 : 400,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        },
      },
      label,
    )
  return h(
    'div',
    {
      'data-mm-bar': '1',
      'data-mm-actionbar': '1',
      onPointerDown: (e) => e.stopPropagation(),
      style: {
        position: 'absolute',
        left: 8,
        right: 8,
        bottom: 'calc(env(safe-area-inset-bottom, 0px) + 57px)',
        zIndex: 26,
        display: 'flex',
        gap: 6,
        padding: 6,
        borderRadius: 12,
        background: 'rgba(20,21,26,.94)',
        border: '1px solid rgba(127,127,140,.34)',
        boxShadow: '0 10px 30px rgba(0,0,0,.5)',
      },
    },
    btn('edit', '改字', onEdit, { primary: true }),
    btn('child', '子卡', onChild),
    btn('sibling', '同级', onSibling),
    btn('dup', '复制', onDuplicate),
    btn('more', '更多', onMore),
    btn('del', '删除', onDelete, { danger: true }),
  )
}

const EDGE_MENU_BG = '#16171c'

/**
 * 连线右键菜单。
 * - 支线：种类直接列出来（点一下就改，颜色/箭头即时生效）；单箭头再加一行「切换朝向」，
 *   点一下就在发起 → 目标 / 目标 → 发起 之间翻面。
 * - 主干：给「改为支线」的五个种类 + 删除。
 * 刚拖完支线时由 Canvas 自动弹出这一份（默认种类是「关联」，点一下就收）。
 */
function EdgeMenu({ at, edge, onClose, onDelete, onSetType, onFlipDir, onToTrunk }) {
  const boxRef = React.useRef(null)
  const [pos, setPos] = React.useState({ x: at.x, y: at.y })
  React.useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const pad = 8
    setPos({
      x: Math.max(pad, Math.min(at.x, window.innerWidth - r.width - pad)),
      y: Math.max(pad, Math.min(at.y, window.innerHeight - r.height - pad)),
    })
    // 改种类会多出/少掉「切换朝向」那一行，菜单高度变了要重新往里收
  }, [at.x, at.y, edge && edge.kind, edge && edge.type, edge && edge.dir])
  React.useEffect(() => {
    const close = () => onClose()
    window.addEventListener('pointerdown', close)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('wheel', close)
    }
  }, [onClose])

  if (!edge) return null
  const trunk = isTrunkEdge(edge)
  const type = trunk ? null : branchTypeOf(edge)
  const dir = branchDirOf(edge)

  const row = (key, label, onClick, opts = {}) =>
    h(
      'div',
      {
        key,
        onClick: (e) => {
          e.stopPropagation()
          if (onClick) onClick()
        },
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          fontSize: 12.5,
          borderRadius: 6,
          cursor: 'pointer',
          color: opts.danger ? '#f06565' : '#e8e9ee',
          whiteSpace: 'nowrap',
        },
        onMouseEnter: (e) => (e.currentTarget.style.background = 'rgba(127,127,140,.16)'),
        onMouseLeave: (e) => (e.currentTarget.style.background = 'transparent'),
      },
      label,
    )
  const section = (key, text) => h('div', { key, style: { padding: '6px 10px 2px', fontSize: 10.5, letterSpacing: 0.4, color: '#8b90a0' } }, text)
  const typeRow = (t) =>
    row(
      'type-' + t.id,
      h(
        React.Fragment,
        null,
        h('span', { style: { width: 8, height: 8, borderRadius: 4, background: t.color, flex: '0 0 auto' } }),
        h('span', null, t.name),
        h('span', { style: { opacity: 0.55, fontSize: 11.5 } }, arrowGlyph(t, dir)),
        t.id === (type && type.id) ? h('span', { style: { marginLeft: 'auto', color: '#7aa2ff', fontSize: 11.5 } }, '当前') : null,
      ),
      () => onSetType(t.id),
    )
  // 朝向只做一行：点一下翻面，右边标出当前朝哪个方向
  const dirRow = () =>
    row(
      'dir',
      h(
        React.Fragment,
        null,
        h('span', null, '切换朝向'),
        h('span', { style: { marginLeft: 'auto', opacity: 0.7, fontSize: 11.5 } }, dir === 'back' ? '⇄ 目标 → 发起' : '⇄ 发起 → 目标'),
      ),
      onFlipDir,
    )

  const entries = trunk
    ? [
        section('sec-trunk', '主干 · 层级骨架'),
        section('sec-to-branch', '改为支线'),
        ...BRANCH_TYPES.map(typeRow),
        h('div', { key: 'd', style: { height: 1, background: 'rgba(127,127,140,.2)', margin: '4px 6px' } }),
        row('del', '删除连线', onDelete, { danger: true }),
      ]
    : [
        section('sec-type', '支线种类'),
        ...BRANCH_TYPES.map(typeRow),
        type && type.arrow === 'single' ? dirRow() : null,
        h('div', { key: 'd', style: { height: 1, background: 'rgba(127,127,140,.2)', margin: '4px 6px' } }),
        row('trunk', '改为主干', onToTrunk),
        row('del', '删除连线', onDelete, { danger: true }),
      ]

  return h(
    'div',
    {
      ref: boxRef,
      'data-mm-edge-menu': edge.id,
      onPointerDown: (e) => e.stopPropagation(),
      style: {
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        zIndex: 70,
        minWidth: 186,
        padding: 5,
        background: EDGE_MENU_BG,
        border: '1px solid rgba(127,127,140,.3)',
        borderRadius: 10,
        boxShadow: '0 16px 40px rgba(0,0,0,.55)',
      },
    },
    entries,
  )
}

