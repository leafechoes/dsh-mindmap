/** 单张卡片：展示态（无边框）与编辑态（边框 + 八手柄 + 尺寸提示）。 */
const React = require('react')
const h = React.createElement

import { headingColors, mix, readable, TAG_COLORS, TAG_SINGLE, TAG_EXTRA, tagStripe } from './theme.js'
import { BRANCH_ACCENT, BRANCH_TYPES, DEFAULT_BRANCH_TYPE, typeById } from './edges.js'
import { splitCardText, renderBody, renderInline, ensureKatexCss, imageKey, ResizableImage } from './rich.js'
import { isFigureCard } from './cardModel.js'
import CardEditor from './CardEditor.js'
import { Icon } from './ui.js'
import { useEnv } from './env/index.js'

// 标题级不再按级别改字号/内边距：换级只换「上方的色条」，卡片尺寸一点不变
const HEADING_SIZE = 17.5

// 「支线」手柄的提示：种类从 edges.js 的 BRANCH_TYPES 拼（在这里写死过一份，加「解答」时差点漏掉）
const BRANCH_HINT =
  '拖出支线：' +
  BRANCH_TYPES.map((t) => t.name).join(' / ') +
  '（默认' + (typeById(DEFAULT_BRANCH_TYPE)?.name || '关联') + '）'

// 编辑态贴在卡片右下角的两个小按钮（自适应/固定、插图）共用的皮肤：
// 颜色在组件里按当前主题覆盖（color / borderColor / background）
const editToolBtn = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 3,
  height: 19,
  padding: '0 7px',
  boxSizing: 'border-box',
  borderRadius: 6,
  border: '1px solid',
  fontSize: 10.5,
  lineHeight: '17px',
  cursor: 'pointer',
}

function Handles({ onStart }) {
  const spots = [
    ['nw', { left: -5, top: -5, cursor: 'nwse-resize' }],
    ['n', { left: '50%', top: -5, marginLeft: -5, cursor: 'ns-resize' }],
    ['ne', { right: -5, top: -5, cursor: 'nesw-resize' }],
    ['e', { right: -5, top: '50%', marginTop: -5, cursor: 'ew-resize' }],
    ['se', { right: -5, bottom: -5, cursor: 'nwse-resize' }],
    ['s', { left: '50%', bottom: -5, marginLeft: -5, cursor: 'ns-resize' }],
    ['sw', { left: -5, bottom: -5, cursor: 'nesw-resize' }],
    ['w', { left: -5, top: '50%', marginTop: -5, cursor: 'ew-resize' }],
  ]
  return h(
    React.Fragment,
    null,
    spots.map(([dir, pos]) =>
      h('div', {
        key: dir,
        'data-handle': dir,
        onPointerDown: (e) => {
          e.stopPropagation()
          e.preventDefault()
          onStart(e, dir)
        },
        style: {
          position: 'absolute',
          width: 10,
          height: 10,
          borderRadius: 3,
          background: '#0d0d0f',
          border: '1.5px solid #7aa2ff',
          boxSizing: 'border-box',
          zIndex: 5,
          ...pos,
        },
      }),
    ),
  )
}

export default function CardView(props) {
  const {
    card,
    doc,
    theme,
    selected,
    editing,
    accent,
    ctx,
    editorApi,
    onStartEdit,
    onChangeText,
    onCommit,
    onPointerDownCard,
    onPointerDownLink,
    onResizeStart,
    resizable,
    linkHandles,
    dropTarget,
    dropTone,
    onContextMenu,
    onMeasure,
    onToggleAuto,
    onPickImage,
    onImgSize,
    onRemoveImage,
    onToggleTag,
    screenLeft,
    masked,
    onReveal,
    pathActive,
    hasChildren,
    kidsCount,
    collapsed,
    collapsedCount,
    mastery,
    onToggleCollapse,
    // 讲解：AI 讲解保留下来不写回正文，而是挂成卡片下方的「讲解」框（衍生内容，不改原卡）
    noteOpen,
    onToggleNote,
    onClearNote,
    // 右键菜单打开时整组手柄让开（不然 + / 标签会压在菜单和卡之间）
    chromeOff,
    // 卡片贴着画布下边缘时，下方那排按钮翻到卡片上方（和标签列贴左边界时翻右同理）
    railFlip,
    // 掌握标记（卡片下方那两颗按钮）：markState 是这张卡的现状，markAlways 用于自测里「已揭开」的卡，
    // onMark 点一下写回，deepBadge 表示卡片下方还挂着「还有 N 条深入内容」（按钮要往下让）
    markState,
    markAlways,
    onMark,
    deepBadge,
    // 卡片小的时候悬停的三组按钮走紧凑样式（尺寸由 Canvas 按量出来的实际宽高算）：
    // tight = 矮 / 偏窄（标签列收成小圆点、手柄去掉小字）；narrow = 特别窄（掌握标记收成图标）
    tight,
    narrow,
  } = props

  const env = useEnv()
  const touch = env.touch
  // 触摸下没有悬停，卡片尾部的把手只能靠「选中」显形；同时要把世界坐标里的把手放大，
  // 否则画布缩到 0.6 时一个 22px 的圆点在屏幕上只剩 13px，手指根本戳不中。
  const handleScale = touch ? 1.6 : 1
  /**
   * 卡片外圈那组按钮的**统一规格**（四组共用一套数，别再各写各的）：
   * 同一个基准高度、同一个圆角/描边/底色，只在「状态色」上区分种类。
   */
  const C = {
    size: Math.round((tight ? 17 : 20) * handleScale), // 所有小按钮的基准高度
    circle: Math.round((tight ? 16 : 18) * handleScale), // 连线圆钮（比行高小一点，留出描边）
    radius: 7, // 方形按钮
    panelRadius: 11, // 成组面板（标签列 / 连线列）
    border: 'rgba(127,127,140,.32)',
    panelBg: 'rgba(13,13,15,.72)',
    gap: Math.round(2 * handleScale),
    gapToCard: Math.round(8 * handleScale), // 面板离卡边
  }

  const wrapRef = React.useRef(null)
  const [hover, setHover] = React.useState(false)
  // 悬停：进入立刻出现，离开**延迟 140ms** 才收。
  // 按钮都挂在卡片外面（右上的折叠、右侧的 +、左侧的标签），和卡身边缘之间隔着几像素；
  // 鼠标往按钮上走的那一瞬间会先离开卡片本体，立刻收掉就永远够不着——
  // 以前靠一条条透明「桥」硬接，现在加一个宽限期兜住所有缝，桥只负责让手感不抖。
  const leaveTimer = React.useRef(null)
  const enter = () => {
    clearTimeout(leaveTimer.current)
    setHover(true)
  }
  const leave = () => {
    clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => setHover(false), 140)
  }
  React.useEffect(() => () => clearTimeout(leaveTimer.current), [])
  const parsed = splitCardText(card.text)
  const level = card.level || parsed.level || 0
  // 标题级别用「填充浓度 → 描边 → 字号」三级阶梯表达，不再画线：
  // 一级是实心块，二级是描边卡，三级是几乎透明的「幽灵卡」，正文没有任何盒子。
  const lv = level ? Math.min(6, level) : 0
  const headingish = lv ? headingColors(theme, lv) : null
  // 标题卡只有一种尺寸和底色；级别完全由「卡片上方那条蓝色色条」表达：
  // 越高级越粗越亮（4px 全亮 / 3px 中亮 / 2px 偏暗）。
  const baseHeading = lv ? headingColors(theme, 2) : null
  // 级别色条：越高级越粗越亮（5 / 3.5 / 2px，颜色从亮蓝渐变到暗蓝）
  const levelColor = headingish
    ? lv === 1
      ? headingish.border
      : mix(headingish.border, theme.bg, lv === 2 ? 0.28 : 0.52)
    : null
  const barH = lv ? (lv === 1 ? 5 : lv === 2 ? 3.5 : 2) : 0
  const headingBg = baseHeading ? baseHeading.bg : null
  const headingBorder = baseHeading ? mix(baseHeading.bg, baseHeading.border, 0.42) : null
  const textColor = lv ? readable(headingBg) : readable(theme.bg)
  const autoSize = card.autoSize !== false
  // 固定尺寸的卡：内容按比例缩到装得下（缩不等大，只缩小不放大）
  const fitRef = React.useRef(null)
  const [fit, setFit] = React.useState(1)

  React.useLayoutEffect(() => {
    if (autoSize || editing) {
      if (fit !== 1) setFit(1)
      return
    }
    const box = fitRef.current
    const inner = box && box.firstElementChild
    const content = inner && inner.firstElementChild
    if (!box || !inner || !content) return
    const availH = Math.max(1, box.clientHeight - 2)
    const availW = Math.max(1, box.clientWidth - 2)
    const natH = Math.max(1, content.offsetHeight)
    const natW = Math.max(1, content.scrollWidth)
    const s = Math.max(0.08, Math.min(1, availH / natH, availW / natW))
    if (Math.abs(s - fit) > 0.012) setFit(s)
  })

  ensureKatexCss()

  // 尺寸量测（offsetWidth/Height 不受画布缩放影响）
  React.useEffect(() => {
    const el = wrapRef.current
    if (!el || !onMeasure) return undefined
    const report = () => {
      const w = el.offsetWidth
      const hgt = el.offsetHeight
      if (w > 0 && hgt > 0) onMeasure(card.id, w, hgt)
    }
    report()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => ro.disconnect()
  }, [card.id, onMeasure, card.text, autoSize, card.w, card.h, editing])

  const plain = String(card.text || '').replace(/^#{1,6}\s+/, '')
  const hasTable = /\n\s*\|/.test(String(card.text || '')) || /^\s*\|/.test(String(card.text || ''))
  const longText = hasTable || plain.length > 70
  // 卡片里单独缩过的图片：卡片要跟着放宽，否则图会被卡片自己的宽度上限卡住
  const imgSizes = card.imgSizes && typeof card.imgSizes === 'object' ? card.imgSizes : null
  const maxImgW = imgSizes
    ? Object.keys(imgSizes).reduce((m, k) => {
        const s = imgSizes[k]
        return Math.max(m, Array.isArray(s) ? Number(s[0]) || 0 : 0)
      }, 0)
    : 0
  const capW = Math.max(hasTable ? 600 : 420, maxImgW ? maxImgW + 40 : 0)
  const sizeStyle = autoSize
    ? hasTable
      ? { width: capW, maxWidth: capW, minWidth: 200 }
      : longText
        ? { width: capW, maxWidth: capW, minWidth: 120 }
        : { width: 'max-content', maxWidth: capW, minWidth: 80 }
    : { width: Math.max(80, card.w || 240), height: Math.max(28, card.h || 48) }

  // ── 卡片外圈那组按钮：按状态分三层露出，**不做半透明**（明暗切换看着脏） ──
  //   正常：只有「展开」——而且只在卡片已经收起时露（收起的卡需要一条出路）；
  //         已经展开时什么都不显示，画布才干净。
  //   悬停：展开/收起 + 两个「+」（新建主干 / 支线连线）。
  //   单击（选中）、双击（编辑）：全都出现 —— 标签列、两个 +、折叠、下方 ✓ / ? / 讲解。
  // 自测遮挡、拖动/拉线/框选是临时手势，另外收起。
  const chromeShown = Boolean(!masked && linkHandles !== false && !chromeOff)
  const chromeHover = Boolean(chromeShown && hover)
  const chromeFull = Boolean(chromeShown && (selected || editing || markAlways))
  const collapseShown = Boolean(hasChildren && chromeShown && (collapsed || chromeHover || chromeFull))
  const linkShown = Boolean(chromeShown && (chromeHover || chromeFull))
  const toolsShown = chromeFull
  // ── 卡片外圈那组控件（「手臂」）在这里统一排版，别再让各块自己算位置 ──
  //   上：折叠（有子卡时，卡片右上角外侧，永远朝右）
  //   右：主干 + / 支线 +（垂直居中）
  //   左：标签列（左边放不下就整列翻到右侧，并且排在手柄列的外面，避免和 + 撞）
  //   下：掌握（✓ / ?）+ 讲解，同一排
  const chromeFlip = Number(screenLeft) < 96
  // 手柄列（两个 + 及其小字面板）的横向占位：翻到右侧时标签列要再往右让这么多
  const handleRail = C.gapToCard + C.size + (tight ? 0 : 30) + C.gap * 2
  // 卡片底边到下方那排按钮的距离：折叠按钮已经挪到右上角，这里只要一点点呼吸
  const marksGap = 6
  // 下方那一排：掌握（✓ / ?，正文卡才有）+ 讲解（有讲解才有）
  const marksVisible = Boolean(onMark && !card.level && toolsShown)
  const marksCompact = Boolean(narrow)
  // 讲解开关（小箭头）：悬停 / 单击 / 双击编辑时露，跟两个 + 手柄同一套条件；
  // **讲解框开着时一直露**——不然点一下别处取消选中，按钮没了、框就再也收不起来。
  const noteButton = Boolean(card.note && chromeShown && (noteOpen || chromeHover || toolsShown))
  const railVisible = Boolean(marksVisible || noteButton)
  // 下方那排默认左对齐卡片左缘；卡片被推/被拖到画布左边框外时，左边那几颗会被切掉，
  // 这时改成右对齐（和标签列贴左边界翻右同一个思路）。
  const railAtRight = Number(screenLeft) < 2

  const outer = {
    position: 'absolute',
    left: 0,
    top: 0,
    transform: 'translate(' + card.x + 'px,' + card.y + 'px)',
    boxSizing: 'border-box',
    ...sizeStyle,
    // 正在编辑的卡永远压在最上面：别的卡（选中 6 / 学习路径 8）盖住它就写不了字
    // 悬停冒出的按钮（标签列 / 掌握标记）是卡片的子节点，会被卡片自己的层叠上下文夹住，
    // 所以悬停时把卡片抬到 7，别让旁边的卡把按钮盖住（编辑 9 / 路径 8 仍然更高）
    // 层级只看「这张卡是不是正在被操作」：外圈按钮常显之后不能再用它当抬升条件，
    // 否则整张图的卡片会全被抬到 7，选中的卡反而压不住邻居
    zIndex: editing ? 9 : pathActive || dropTarget ? 8 : hover || selected ? 7 : 4,
    cursor: editing ? 'move' : 'grab',
    userSelect: 'none',
    // 学习路径当前站：金色描边（与选中态区分开）
    ...(pathActive ? { outline: '2px solid #f0b429', outlineOffset: 3, borderRadius: 12 } : {}),
    // 拉线时指针压在这张卡上：实线圈 + 一圈柔光 = 「松手就连这张」
    ...(dropTarget
      ? {
          outline: '2px solid ' + (dropTone || accent),
          outlineOffset: 4,
          borderRadius: 12,
          boxShadow: '0 0 0 7px ' + (dropTone || accent) + '26, 0 0 22px ' + (dropTone || accent) + '4d',
        }
      : {}),
  }

  // 卡片作用域的内容上下文：图片要按「这张卡的 imgSizes」渲染，缩放也写回这张卡
  const bodyCtx = onImgSize
    ? {
        ...ctx,
        imageSizes: imgSizes,
        maxImgWidth: hasTable ? 600 : 420,
        // 图片手柄只在卡片编辑界面出现（展示态是一张干净的图）
        showHandle: Boolean(editing),
        // 画布缩到很小时把手反向放大，否则 30% 下只有几像素、点不到
        handleSize: Math.round(Math.min(34, Math.max(14, 14 / (Number(ctx.zoom) || 1)))),
        zoomBtnSize: Math.round(Math.min(40, Math.max(18, 18 / (Number(ctx.zoom) || 1)))),
        onImageSize: (key, size, prev) => onImgSize(card.id, key, size, prev),
      }
    : ctx

  // 图占主位还是图当插图：由「有主图 + 文字短得像图注」推出来，不再看存下来的 type
  // （改长图注它自己会退回正文卡，图退到正文末尾，见 cardModel.js）。
  //
  // 但**编辑期间要冻住**：一边打字一边跨过 90 字，图会从文字上方弹到下方、内边距和占位提示
  // 全换一遍，手会抖。所以进入编辑那一刻把当时的排法记下来，退出编辑（提交）后再按新内容重算。
  const derivedFigure = isFigureCard(card)
  const [frozenFigure, setFrozenFigure] = React.useState(null)
  React.useEffect(() => {
    // 只跟着 editing 走，不跟 card.text：编辑期间文字变了也不重算，这就是「冻住」
    setFrozenFigure(editing ? isFigureCard(card) : null)
  }, [editing])
  const isFigure = frozenFigure === null ? derivedFigure : frozenFigure
  // 标签白名单过滤（旧文件或 Agent 写了别的词就当没有）
  const tagList = (card.tags || []).filter((tag) => TAG_COLORS[tag])
  // 左缘那条长色条的底：多标签按顺序平分（tagStripe 给的是 linear-gradient）
  const tagBg = tagList.length ? tagStripe(tagList) : null
  // 掌握度徽标（✓ / ?）：放在左上角，和右侧的「+」分处两头，两边可以同时显示。
  // 左缘的标签色条要给它让出顶部这一小段（见下面 tagstripe 的 top）。
  const showMastery = Boolean(mastery && mastery !== 'none')
  /**
   * 一个延伸手柄：+ 圆钮 + 右边一行小字，两行并排成一个面板（和左侧标签列同一种盒子）。
   * 按下就开始拖线，松手在卡片上 = 连过去，松手在空白 = 新卡 + 连线（见 Canvas.beginLink）。
   * 卡片很小时（tight）只留圆钮，不写「主干 / 支线」——不然一把按钮比卡片还高。
   */
  const linkHandle = (kind, caption, color, title) =>
    h(
      'div',
      {
        key: kind,
        'data-mm-link': kind,
        title,
        onPointerDown: (e) => {
          e.stopPropagation()
          e.preventDefault()
          onPointerDownLink(e, card.id, kind)
        },
        style: {
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 5,
          height: C.size,
          cursor: 'crosshair',
        },
      },
      h(
        'span',
        {
          style: {
            width: C.circle,
            height: C.circle,
            flex: '0 0 auto',
            borderRadius: '50%',
            background: '#0d0d0f',
            border: '1px solid ' + color,
            color,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxSizing: 'border-box',
          },
        },
        h(Icon, { name: 'plus', size: Math.round((tight ? 9 : 10) * handleScale), color }),
      ),
      tight
        ? null
        : h(
            'span',
            {
              style: {
                fontSize: touch ? 11 : 9.5,
                lineHeight: 1,
                color,
                whiteSpace: 'nowrap',
                letterSpacing: 0.3,
                fontWeight: 600,
              },
            },
            caption,
          ),
    )

  // 卡片主体：图占主位 = 图 + 图注；否则文字为主，主图（如果有）退到正文末尾。
  // 末尾那条是给「图注被改长、从图解卡退回正文卡」的卡留的——图不能因为换了排法就消失。
  const cardBody = isFigure
    ? h(FigureBody, { card, theme, accent, ctx: bodyCtx, editing })
    : h(
        React.Fragment,
        null,
        h(TextBody, {
          card,
          parsed,
          level,
          textColor,
          fontSize: level ? HEADING_SIZE : 14,
          editing,
          accent,
          ctx: bodyCtx,
        }),
        card.image ? h('div', { style: { marginTop: 6 } }, h(FigureImage, { card, theme, ctx: bodyCtx, accent, editing })) : null,
      )

  // 编辑面：图解卡的图也留在编辑框里（图 + 图注一起改），不再是「一进编辑图就没了」
  const editor = h(
    React.Fragment,
    null,
    isFigure && card.image ? h(FigureImage, { card, theme, ctx: bodyCtx, accent, editing: true }) : null,
    h(
      'div',
      { style: { padding: 2, marginTop: isFigure && card.image ? 6 : 0 } },
      h(CardEditor, {
        card,
        mapId: ctx.mapId,
        editorApi,
        onChangeText,
        onCommit,
        placeholder: isFigure ? '图注' : '空白卡片',
        dataAttrs: { 'data-card-editor': card.id },
        // 正文里 `![]()` 的图：编辑面上右下角拖大小、右上角看大图（展示态不出现）
        onImgSize: bodyCtx.onImageSize,
        onPushHistory: ctx.pushHistory,
        onZoomImage: ctx.zoomImage,
        imgHandleSize: bodyCtx.handleSize || 14,
        imgZoomSize: bodyCtx.zoomBtnSize || 18,
        style: {
          color: level ? readable(headingBg) : readable(theme.bg),
          fontFamily: 'inherit',
          // 卡片本身是「移动」光标（编辑时按外框能拖），编辑面里要恢复成文字光标
          cursor: 'text',
          fontSize: level ? HEADING_SIZE : 14,
          fontWeight: level ? 700 : 400,
        },
      }),
    ),
    // 已经从「图解卡」退回正文卡、但还带着主图的：编辑时也把图留在下面，不然改字时图就看不见了
    !isFigure && card.image
      ? h('div', { style: { marginTop: 6 } }, h(FigureImage, { card, theme, ctx: bodyCtx, accent, editing: true }))
      : null,
  )

  return h(
    'div',
    {
      'data-card-id': card.id,
      // 这张卡现在是「图占主位」还是「图当插图」——派生值，只给测试一个稳定的抓手
      // （`[data-mm-figure]` 是图片块本身，两种排法都有，不能拿它判断排法）
      'data-mm-figure-card': isFigure ? '1' : '0',
      'data-mm-hover': hover ? '1' : '0',
      'data-mm-sel': selected ? '1' : '0',
      style: outer,
      onPointerDown: (e) => {
        if (e.button !== 0) return
        if (editing) {
          // 编辑中也能挪卡片：按在卡片外框（内边距 / 底部那条空带）上就是拖动，
          // 按在编辑面、标签按钮、右下角按钮、图片控件上照常打字 / 点按。
          const t = e.target
          if (t && t.closest && t.closest('[data-mm-editor], [data-mm-keep-edit], input, textarea, button')) return
          // 别让默认行为把焦点从编辑面挪走 —— 那一下等于「点空白退出编辑」，拖完字就不能接着打了
          e.preventDefault()
        }
        onPointerDownCard(e, card.id)
      },
      onContextMenu: (e) => {
        e.preventDefault()
        e.stopPropagation()
        onContextMenu(e, card.id)
      },
      onMouseEnter: enter,
      onMouseLeave: leave,
    },
    h(
      'div',
      {
        ref: wrapRef,
        'data-mm-level': lv ? String(lv) : undefined,
        style: {
          position: 'relative',
          boxSizing: 'border-box',
          // 固定尺寸时：可见卡片要撑满外框，否则拖上下手柄只改了外框、看不出变化
          ...(autoSize ? {} : { width: '100%', height: '100%' }),
          padding: lv ? '10px 16px' : isFigure ? '8px 8px 6px' : '5px 9px',
          // 编辑时给右下角那排小按钮留一条空带，正文不要从按钮底下穿过去
          ...(editing ? { paddingBottom: 26 } : {}),
          borderRadius: lv ? 10 : isFigure ? 10 : 8,
          // 正文卡平时是透明的（只有文字，没有盒子）；一进编辑就铺成画布底色，
          // 否则下面/旁边的卡片文字会透上来，编辑时看不出自己写的是哪一行。
          // 标题卡本来就不透明，保持自己的底色。
          background: lv ? headingBg : editing ? theme.bg : isFigure ? 'rgba(127,127,140,.08)' : 'transparent',
          border: lv
            ? '1px solid ' + headingBorder
            : editing
              ? '1px dashed ' + accent
              : '1px solid transparent',

          outline: selected ? '2px solid ' + accent + '77' : 'none',
          outlineOffset: 2,
          boxShadow: selected ? '0 0 0 4px ' + accent + '18' : 'none',
          transition: 'border-color .12s ease, box-shadow .12s ease',
        },
      },
      // 标题级别：卡片正上方一条蓝色色条，越高级越粗越亮；卡片本身尺寸不变
      lv
        ? h('div', {
            'data-mm-levelbar': String(lv),
            style: {
              position: 'absolute',
              left: 0,
              right: 0,
              top: -barH,
              height: barH,
              borderTopLeftRadius: 10,
              borderTopRightRadius: 10,
              background: levelColor,
              boxShadow: lv === 1 ? '0 0 10px ' + levelColor + '66' : 'none',
              pointerEvents: 'none',
            },
          })
        : null,
      // 标签：卡片左缘一条「长色条」（多标签平分这条，标签越多分得越细）。
      // 以前是一列 6px 小圆点，太不起眼；级别色条已经挪到卡片上缘，左缘不会撞。
      tagBg
        ? h('div', {
            'data-mm-tagstripe': String(tagList.length),
            'data-tags': tagList.join(','),
            title: '标签：' + tagList.join(' / '),
            style: {
              position: 'absolute',
              left: -7,
              // 左上角有掌握度徽标时，色条从它下面开始，别被盖住
              top: showMastery ? 14 : 2,
              bottom: 2,
              width: 5,
              borderRadius: 999,
              background: tagBg,
              // 一圈主题底色：压在连线和网格上也分得开
              boxShadow: '0 0 0 1.5px ' + theme.bg,
              zIndex: 6,
              pointerEvents: 'none',
            },
          })
        : null,
      h(
        'div',
        {
          'data-mm-fit': autoSize ? undefined : '1',
          // 固定尺寸卡编辑时这块是滚动区（右侧那条滚动条）：滚轮归它翻内容，不缩放画布。
          // 只在「固定 + 编辑」时挂，否则鼠标停在卡片上滚轮应该照常缩放。
          'data-mm-wheel': !autoSize && editing ? '1' : undefined,
          ref: fitRef,
          style: {
            position: 'relative',
            width: '100%',
            ...(autoSize ? {} : { height: '100%', overflow: editing ? 'auto' : 'hidden' }),
          },
        },
        h(
          'div',
          {
            style: {
              width: '100%',
              transform: fit < 0.999 ? 'scale(' + fit + ')' : 'none',
              transformOrigin: 'top center',
              transition: 'transform .08s ease-out',
            },
          },
          editing ? editor : cardBody,
        ),
      ),
      // 标签：卡片左侧一列小按钮，点一下加、再点一下取消。
      // 编辑时一直在；平时鼠标停在卡片上就露出来（不用进编辑）。
      // 自测遮住正文（masked）、正在拖卡/拉线/框选（linkHandles=false）时都不露，免得挡着或乱闪。
      // 卡片贴着画布左边缘时（根卡常这样）翻到右侧，否则按钮会跑到屏幕外。
      toolsShown && onToggleTag
        ? h(TagPicker, {
            tags: tagList,
            onToggle: (tag) => onToggleTag(card.id, tag),
            touch,
            // 翻到右侧时排在手柄列的外面：两列并排，谁都不压谁
            flip: chromeFlip,
            offset: chromeFlip ? handleRail : 0,
            dense: Boolean(tight),
            unit: C.size,
            edgeGap: C.gapToCard,
          })
        : null,
      // 卡片下方那一排：掌握（✓ / ?）+ 讲解小箭头（有讲解时才有）。
      // 2026-12-12 起「讲解」并进这一排，不再单独挂在底边中间——两排按钮以前会叠在一起。
      // 2026-12-13：讲解改成箭头、并且悬停就露；掌握标记仍然是选中/编辑时露。
      // 放在卡片内部（卡片的子节点），不是画布浮层：鼠标从卡片挪到按钮上不算「离开」，
      // 这样「悬停立刻出现、离开立刻消失」也不会点空/闪。
      railVisible
        ? h(
            'div',
            {
              'data-mm-marks': '1',
              // 编辑时点它不该退出编辑（和左侧标签列的约定一样，见 CardEditor 的 onBlur）
              'data-mm-keep-edit': '1',
              style: {
                position: 'absolute',
                // 默认左对齐卡片左缘；卡片被推到画布左框外时改右对齐，否则左边那几颗会被切掉
                ...(railAtRight ? { right: 0 } : { left: 0 }),
                // 贴到画布下边时整排翻到卡片上方：DOM 顺序仍是 [缝, 按钮]，
                // 用 column-reverse 让按钮贴着卡片、缝留在外侧
                ...(railFlip ? { bottom: '100%' } : { top: '100%' }),
                display: 'flex',
                // 翻到上方时用 column-reverse：按钮贴卡片、缝朝外
                flexDirection: railFlip ? 'column-reverse' : 'column',
                alignItems: railAtRight ? 'flex-end' : 'flex-start',
                zIndex: 12,
              },
            },
            // 卡片底边到按钮之间那段空隙也算在卡片里
            h('div', {
              key: 'gap',
              'data-mm-bridge': '1',
              onPointerDown: (e) => {
                e.stopPropagation()
              },
              style: { alignSelf: 'stretch', height: marksGap },
            }),
            h(
              'div',
              { key: 'row', style: { display: 'flex', gap: marksCompact ? 3 : 4, alignItems: 'center' } },
              [
                ...(marksVisible ? ['mark'] : []),
                ...(noteButton ? ['note'] : []),
              ].length
                ? [
                    ...(marksVisible
                      ? [
                          ['已掌握', 'mastered', '#4bbf7a', '✓'],
                          ['有疑问', 'doubt', '#e06a6a', '?'],
                        ].map(([label, value, color, glyph]) =>
                          h(
                            'button',
                            {
                              key: value,
                              type: 'button',
                              'data-mm-mark': value,
                              'data-active': markState === value ? '1' : '0',
                              title: (markState === value ? '取消「' : '标记为「') + label + '」',
                              // preventDefault：编辑时点按钮别把光标从编辑面抢走（标签列也是这么做的）
                              onPointerDown: (e) => {
                                e.preventDefault()
                                e.stopPropagation()
                              },
                              onClick: (e) => {
                                e.stopPropagation()
                                onMark(card.id, value)
                              },
                              style: {
                                // 卡片特别窄时只留一个 18px 的圆钮（✓ / ?），不然两颗按钮比卡片还宽；
                                // 编辑态一律放大版（带文字）
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: marksCompact ? 0 : '0 9px',
                                width: marksCompact ? 18 : undefined,
                                height: marksCompact ? 18 : C.size,
                                borderRadius: 999,
                                border: '1px solid ' + color + (marksCompact ? 'aa' : '88'),
                                background: markState === value ? color : 'rgba(13,13,15,.92)',
                                color: markState === value ? '#0d0d0f' : color,
                                fontSize: marksCompact ? 11 : 10.5,
                                fontFamily: 'inherit',
                                fontWeight: marksCompact ? 700 : 600,
                                lineHeight: 1,
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                              },
                            },
                            marksCompact ? glyph : label,
                          ),
                        )
                      : []),
                    // 讲解：卡片下方那颗**小箭头**（和两个 + 手柄一样，悬停就露）。朝下 = 有内容在下面，
                    // 打开后箭头翻上来、底色点亮，再点一下收起来。
                    card.note && !masked
                      ? h(
                          'button',
                          {
                            key: 'note',
                            type: 'button',
                            'data-mm-note': card.id,
                            'data-open': noteOpen ? '1' : '0',
                            title: noteOpen ? '收起这张卡的讲解' : '展开这张卡的讲解',
                            onPointerDown: (e) => {
                              e.preventDefault()
                              e.stopPropagation()
                            },
                            onClick: (e) => {
                              e.stopPropagation()
                              onToggleNote?.(card.id)
                            },
                            style: {
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: marksCompact ? 18 : C.size,
                              height: marksCompact ? 18 : C.size,
                              padding: 0,
                              borderRadius: 999,
                              border: '1px solid rgba(240,168,60,.55)',
                              background: noteOpen ? '#f0a83c' : 'rgba(13,13,15,.92)',
                              color: noteOpen ? '#0d0d0f' : '#f0a83c',
                              lineHeight: 1,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            },
                          },
                          h(
                            'span',
                            { style: { display: 'inline-flex', transform: noteOpen ? 'rotate(180deg)' : 'none', transition: 'transform .12s ease' } },
                            h(Icon, { name: 'chevDown', size: Math.round((tight ? 9 : 10) * handleScale), color: noteOpen ? '#0d0d0f' : '#f0a83c' }),
                          ),
                        )
                      : null,
                  ]
                : null,
            ),
          )
        : null,
      // 只看路径的收拢视图里卡片位置是临时算的，改大小会锚错边，所以不给手柄
      editing && resizable !== false
        ? h(Handles, {
            onStart: (e, dir) => onResizeStart(e, card.id, dir),
          })
        : null,
      // 右侧两个延伸手柄：上「主干」（层级骨架）、下「支线」（跨分支关系）。
      // 每个 + 下面一行小字标注种类，拖的时候直接决定新连线是哪种。
      // 悬停、选中、编辑时出现；正在拉线 / 拖卡 / 框选 / 平移时（linkHandles=false）收起。
      linkShown
        ? h(
            'div',
            {
              onMouseEnter: enter,
              // 注意：这里**不能**挂 onMouseLeave ——「+」是卡片的后代节点，
              // 从「+」挪回卡片正文时容器的 mouseleave 会触发，把 hover 收掉、加号反而消失。
              // 真正离开「卡片 +」这一整片时，外层卡片的 onMouseLeave 会收。
              style: {
                position: 'absolute',
                left: '100%',
                // 垂直居中：折叠按钮已经挪到卡片外上角，这里不用再为它让位
                top: '50%',
                transform: 'translateY(-50%)',
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                zIndex: 8,
              },
            },
            // 卡片和 + 之间那几像素也算在卡片里：否则鼠标一离开卡片、还没碰到 + 就先收起
            h('div', {
              key: 'bridge',
              'data-mm-bridge': '1',
              onPointerDown: (e) => e.stopPropagation(),
              style: { flex: '0 0 auto', width: C.gapToCard, alignSelf: 'stretch' },
            }),
            // 两根连线手柄装进一个面板里，和左侧标签列长得一样（左右对称的两只盒子）
            h(
              'div',
              {
                key: 'col',
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: C.gap,
                  padding: C.gap,
                  borderRadius: C.panelRadius,
                  border: '1px solid ' + C.border,
                  background: C.panelBg,
                },
              },
              linkHandle('tree', '主干', accent, '拖出主干连线：知识树的层级（正交实线）'),
              linkHandle('branch', '支线', BRANCH_ACCENT, BRANCH_HINT),
            ),
          )
        : null,
      // 掌握度徽标：✓ 已掌握 / ? 有疑问（旧版 review 也按有疑问显示）；形状本身带含义。
      // 放左上角、和右侧的「+」分处两头：两者可以同时显示、互不遮挡（tagstripe 顶部会
      // 自动往下让 12px 给这个徽标）。卡片贴右边时徽标在左边也更容易看见。
      showMastery
        ? h(
            'div',
            {
              title: mastery === 'mastered' ? '已掌握' : '有疑问',
              'data-mm-mastery': mastery === 'mastered' ? 'mastered' : 'doubt',
              style: {
                position: 'absolute',
                left: -6,
                top: -6,
                width: 16,
                height: 16,
                borderRadius: 999,
                background: mastery === 'mastered' ? '#4bbf7a' : '#e06a6a',
                color: '#0d0d0f',
                fontSize: 10.5,
                fontWeight: 700,
                lineHeight: '16px',
                textAlign: 'center',
                boxShadow: '0 0 0 2px rgba(13,13,15,.85)',
                zIndex: 9,
                pointerEvents: 'none',
              },
            },
            mastery === 'mastered' ? '✓' : '?',
          )
        : null,
      // 展开 / 收起：卡片右上角外侧。箭头**永远朝右**（可展开的方向）。
      // 正常情况只在「已收起」时露出来；悬停/选中/编辑时，展开和收起都露。
      // 外层这一圈是**接缝**：它贴着卡片上缘（bottom:100%）横跨到按钮，指针往上走时
      // 一直落在卡片的后代节点里，不会中途触发 mouseleave 把按钮收掉。
      collapseShown
        ? h(
            'div',
            {
              key: 'collapse-wrap',
              onMouseEnter: enter,
              onPointerDown: (e) => e.stopPropagation(),
              style: {
                position: 'absolute',
                left: '100%',
                bottom: '100%',
                paddingLeft: C.gapToCard,
                paddingBottom: 2,
                display: 'flex',
                alignItems: 'flex-end',
                zIndex: 13,
              },
            },
            h(
              'button',
              {
                type: 'button',
                'data-mm-collapse': card.id,
                'data-collapsed': collapsed ? '1' : '0',
                title: collapsed ? '展开后续 ' + (collapsedCount || '') + ' 张' : '收起后续 ' + (kidsCount || '') + ' 张',
                onPointerDown: (e) => e.stopPropagation(),
                onClick: (e) => {
                  e.stopPropagation()
                  onToggleCollapse(card.id)
                },
                style: {
                  height: C.size,
                  minWidth: C.size,
                  padding: collapsed ? '0 5px' : 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  borderRadius: C.radius,
                  background: collapsed ? '#f0b429' : theme.panel || '#0d0d0f',
                  border: collapsed ? '1px solid #f0b429' : '1px solid ' + C.border,
                  boxShadow: collapsed ? '0 0 0 3px rgba(240,180,41,.22), 0 2px 8px rgba(0,0,0,.5)' : '0 2px 6px rgba(0,0,0,.45)',
                  color: collapsed ? '#0d0d0f' : textColor,
                  fontSize: 10.5,
                  fontWeight: 700,
                  lineHeight: 1,
                  fontVariantNumeric: 'tabular-nums',
                  cursor: 'pointer',
                  transition: 'background .12s ease, border-color .12s ease',
                },
              },
              h(Icon, { name: 'chevRight', size: Math.round((tight ? 10 : 11) * handleScale), color: collapsed ? '#0d0d0f' : textColor }),
              collapsed ? h('span', { style: { marginLeft: 1 } }, collapsedCount || '') : null,
            ),
          )
        : null,
      // 讲解：AI 保留下来的讲解挂在卡片下方，是**衍生内容**，不写回原卡正文。
      // 开关已经并到上面那一排（「⌄ 讲解」），这里只管内容框。
      noteOpen && card.note && !masked
        ? h(
            'div',
            {
              'data-mm-notebox': card.id,
              onPointerDown: (e) => e.stopPropagation(),
              // 框内能滚就自己滚，别让滚轮把画布缩了（和编辑态滚动区同一个约定）
              onWheel: (e) => {
                if (e.currentTarget.scrollHeight > e.currentTarget.clientHeight) e.stopPropagation()
              },
              style: {
                position: 'absolute',
                // 和那排按钮同进退：贴左框时改右对齐
                ...(railAtRight ? { right: 0 } : { left: 0 }),
                ...(railFlip ? { bottom: 'calc(100% + 28px)' } : { top: 'calc(100% + 28px)' }),
                minWidth: '100%',
                maxWidth: 380,
                maxHeight: 260,
                overflow: 'auto',
                padding: '9px 11px',
                borderRadius: 10,
                background: theme.panel || '#0d0d0f',
                border: '1px solid rgba(240,168,60,.45)',
                boxShadow: '0 12px 30px rgba(0,0,0,.5)',
                color: textColor,
                fontSize: 12.5,
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                zIndex: 16,
                cursor: 'text',
              },
            },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 } },
              h('span', { style: { fontSize: 10.5, color: '#f0a83c', letterSpacing: 0.4 } }, '讲解'),
              onClearNote
                ? h(
                    'button',
                    {
                      type: 'button',
                      title: '清空这张卡的讲解',
                      onPointerDown: (e) => e.stopPropagation(),
                      onClick: (e) => {
                        e.stopPropagation()
                        onClearNote(card.id)
                      },
                      style: {
                        border: 'none',
                        background: 'transparent',
                        color: 'inherit',
                        opacity: 0.5,
                        fontSize: 13,
                        lineHeight: 1,
                        cursor: 'pointer',
                        padding: 0,
                      },
                    },
                    '×',
                  )
                : null,
            ),
            String(card.note || ''),
          )
        : null,
      // 遮挡自测：盖住正文，点一下再看
      masked
        ? h(
            'div',
            {
              'data-mm-mask': '1',
              title: '点击回忆这张卡的内容',
              onPointerDown: (e) => e.stopPropagation(),
              onDoubleClick: (e) => e.stopPropagation(),
              onClick: (e) => {
                e.stopPropagation()
                onReveal(card.id)
              },
              style: {
                position: 'absolute',
                inset: 0,
                borderRadius: 'inherit',
                // 用卡片自己的底色盖严（正文卡＝画布底色），保证真的看不见正文
                background: level ? headingBg : theme.bg,
                border: '1px dashed rgba(127,127,140,.5)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                padding: '4px 8px',
                boxSizing: 'border-box',
                overflow: 'hidden',
                color: level ? textColor : readable(theme.bg) + 'aa',
                fontSize: 11.5,
                cursor: 'pointer',
                zIndex: 10,
              },
            },
            // 遮挡时把这张卡的标签标在框上：回忆前先知道它是哪一类
            tagList.length
              ? h(
                  'div',
                  { style: { display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'center', maxWidth: '100%' } },
                  tagList.slice(0, 3).map((tag) =>
                    h(
                      'span',
                      {
                        key: tag,
                        style: {
                          fontSize: 9.5,
                          lineHeight: '13px',
                          padding: '0 5px',
                          borderRadius: 999,
                          border: '1px solid ' + TAG_COLORS[tag] + '99',
                          color: TAG_COLORS[tag],
                          background: 'rgba(13,13,15,.55)',
                          whiteSpace: 'nowrap',
                        },
                      },
                      tag,
                    ),
                  ),
                  tagList.length > 3
                    ? h('span', { style: { fontSize: 9.5, lineHeight: '13px', color: 'rgba(180,186,200,.8)' } }, '+' + (tagList.length - 3))
                    : null,
                )
              : null,
            '点击回忆',
          )
        : null,
      // 编辑态的两个小按钮贴在卡片右下角（以前是卡片下方一整行：尺寸读数 + 自适应 + 插图，
      // 尺寸读数已下架，按钮也挪进卡片里，别往下顶出一块）
      editing
        ? h(
            'div',
            {
              'data-mm-keep-edit': '1',
              'data-mm-cardtools': '1',
              onPointerDown: (e) => e.stopPropagation(),
              // 按下去别把焦点从编辑面挪走（mousedown 的默认行为会让 contenteditable 失焦，
              // 那一下就等于「点空白退出编辑」）。preventDefault 只挡焦点/选中，click 照发。
              onMouseDown: (e) => e.preventDefault(),
              style: {
                position: 'absolute',
                right: 6,
                bottom: 6,
                zIndex: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                whiteSpace: 'nowrap',
              },
            },
            h(
              'button',
              {
                type: 'button',
                title: autoSize ? '固定尺寸：卡片不再跟着内容变，可以拖四边改大小' : '自适应：卡片跟着内容走',
                onPointerDown: (e) => e.stopPropagation(),
                onClick: (e) => {
                  e.stopPropagation()
                  onToggleAuto(card.id)
                },
                style: { ...editToolBtn, color: textColor, borderColor: textColor + '3d', background: autoSize ? accent + '2e' : textColor + '14' },
              },
              autoSize ? '自适应' : '固定',
            ),
            // 没有主图的卡：插图（插到光标处，走正文里的 ![]()）
            !card.image && !level
              ? h(
                  'button',
                  {
                    type: 'button',
                    title: '插图：选一张本地图片插到光标处',
                    onPointerDown: (e) => e.stopPropagation(),
                    onClick: (e) => {
                      e.stopPropagation()
                      onPickImage(card.id)
                    },
                    style: { ...editToolBtn, color: textColor, borderColor: textColor + '3d', background: textColor + '14' },
                  },
                  h(Icon, { name: 'image', size: 11 }),
                  '插图',
                )
              : null,
            // 已经有主图（不管现在是图占主位还是退成了正文卡）：换图 / 移除图
            card.image
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'button',
                    {
                      type: 'button',
                      'data-mm-figure-pick': card.id,
                      title: '换一张图',
                      onPointerDown: (e) => e.stopPropagation(),
                      onClick: (e) => {
                        e.stopPropagation()
                        onPickImage(card.id)
                      },
                      style: { ...editToolBtn, color: textColor, borderColor: textColor + '3d', background: textColor + '14' },
                    },
                    h(Icon, { name: 'image', size: 11 }),
                    '换图',
                  ),
                  card.image
                    ? h(
                        'button',
                        {
                          type: 'button',
                          'data-mm-figure-remove': card.id,
                          title: '移除这张图（卡片变回普通卡）',
                          onPointerDown: (e) => e.stopPropagation(),
                          onClick: (e) => {
                            e.stopPropagation()
                            if (onRemoveImage) onRemoveImage(card.id)
                          },
                          style: { ...editToolBtn, color: textColor, borderColor: textColor + '3d', background: textColor + '14', opacity: 0.72 },
                        },
                        '移除图',
                      )
                    : null,
                )
              : null,
          )
        : null,
    ),
  )
}

function TextBody({ card, parsed, level, textColor, fontSize, editing, accent, ctx }) {
  return h(
    'div',
    {
      // 文字块（测试用它和图片比上下位置：图解卡的图在上、正文卡的图在下）
      'data-card-text': '1',
      style: { color: textColor, fontFamily: 'inherit', wordBreak: 'break-word' },
    },
        level
      ? h(
          'div',
          // 所有标题级别共用同一套字重/字距：换级别只换上方色条，卡片尺寸一点不变
          { style: { fontSize, fontWeight: 700, lineHeight: 1.4, letterSpacing: 0.2 } },
          renderInline(parsed.title || '(空标题)', ctx),
        )
      : null,
    level
      ? parsed.body
        ? renderBody(parsed.body, ctx, { fontSize: Math.max(12.5, fontSize - 4), color: textColor, accent, lineHeight: 1.6, borderColor: textColor + '33' })
        : null
      : renderBody(card.text || '', ctx, { fontSize, color: textColor, accent, lineHeight: 1.62, borderColor: textColor + '33' }),
    // 正文为空时也得让这张卡看得见
    !card.text && !editing
      ? h(
          'div',
          { style: { fontSize: 12, color: textColor, opacity: 0.4 } },
          '空白卡片 · 双击编辑',
        )
      : null,
  )
}

/** 图解卡的那张图：图本身 + 右上角「看大图」。展示态和编辑态共用。 */
function FigureImage({ card, theme, ctx, accent, editing }) {
  const path = card.image ? imageKey(card.image) : ''
  const src = card.image ? '/dsh-mindmap/api/asset?id=' + encodeURIComponent(ctx.mapId) + '&path=' + encodeURIComponent(path) : null
  if (!src) return null
  const fixedBox = card.autoSize === false
  const zoomBtn = Math.round(ctx.zoomBtnSize || 18)
  const zoomInset = Math.max(6, Math.round(zoomBtn * 0.33))
  return h(
    'div',
    {
      'data-mm-figure': '1',
      style: { position: 'relative', display: 'inline-block', maxWidth: '100%', lineHeight: 0, marginBottom: editing ? 0 : 4 },
    },
    h(ResizableImage, {
      src,
      alt: card.text || '',
      path,
      size: ctx.imageSizes ? ctx.imageSizes[path] : null,
      onSize: ctx.onImageSize ? (s, prev) => ctx.onImageSize(path, s, prev) : null,
      onPushHistory: ctx.pushHistory,
      // 自动尺寸的图解卡：给图片一个明确的像素上限，否则 100% 在 max-content 容器里会失效、图会撑破卡片
      maxW: fixedBox ? '100%' : 360,
      maxH: fixedBox ? null : 320,
      margin: 0,
      showHandle: Boolean(editing),
      handleSize: ctx.handleSize || 14,
      // 图解卡下面紧跟着图注，把手放在图内侧，别压在字上
      handleOffset: 6,
    }),
    editing
      ? h(
          'button',
          {
            type: 'button',
            'data-mm-imgzoom': path,
            'data-mm-keep-edit': '1',
            title: '看大图',
            onPointerDown: (e) => e.stopPropagation(),
            onClick: (e) => {
              e.stopPropagation()
              if (ctx.zoomImage) ctx.zoomImage(src)
            },
            style: {
              position: 'absolute',
              right: zoomInset,
              top: zoomInset,
              // 和编辑面里的行内图一个尺寸规则：画布缩小时反向放大，按得到
              width: zoomBtn,
              height: zoomBtn,
              padding: 0,
              borderRadius: Math.round(zoomBtn * 0.28),
              border: '1px solid rgba(255,255,255,.2)',
              background: 'rgba(13,13,15,.6)',
              color: '#e8e9ee',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'zoom-in',
              zIndex: 5,
              opacity: 0.9,
            },
          },
          h(Icon, { name: 'fit', size: Math.max(10, Math.round(zoomBtn * 0.56)) }),
        )
      : null,
  )
}

/** 图解卡的展示态：图 + 图注 + 来源。 */
function FigureBody({ card, theme, accent, ctx }) {
  return h(
    'div',
    { style: { color: readable(theme.bg) } },
    card.image
      ? h(FigureImage, { card, theme, ctx, accent })
      : h('div', { style: { fontSize: 12, opacity: 0.5, padding: '18px 12px', textAlign: 'center' } }, '图解：双击编辑，粘贴图片'),
    h(
      'div',
      { 'data-card-text': '1', style: { fontSize: 11.5, lineHeight: 1.45, color: 'inherit', opacity: 0.78, display: 'flex', gap: 6, alignItems: 'baseline' } },
      h('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, card.text || ''),
      card.source
        ? h('span', { style: { flex: '0 0 auto', fontSize: 10, opacity: 0.7, color: accent } }, String(card.source).replace(/^.*\//, ''))
        : null,
    ),
  )
}

/**
 * 卡片左侧那列标签按钮：点一下加上、再点一下取消（编辑时一直在，平时悬停就出现）。
 *
 * 分成两组，视觉上要能分辨：
 * - 前五个是「类型」：只能选一个。外面套一圈框 + 组内圆点（单选的形状），点新的会顶掉旧的；
 * - 「易错」是附加标记：独立开关，可以跟任一类型同时亮。单独一个方角按钮 + 方框（勾选的形状）。
 *
 * 为什么在卡片旁边而不是右键菜单：加标签是「写这张卡时顺手做的事」；
 * 按钮带 `data-mm-keep-edit`，且 pointerdown 里 preventDefault —— 不然按下这一下
 * 就让编辑面失焦收工了（和图片把手、符号面板是同一套坑）。
 *
 * dense：卡片很小时去掉文字，只留一排小圆点（16px 一格），整列从 ~130px 收到 ~80px；
 * 名字退到 title 里，形状（圆点 / 方框）和颜色仍然分得清两组。
 */
function TagPicker({ tags, onToggle, touch, flip, offset, dense, unit, edgeGap, opacity = 1 }) {
  const on = new Set(tags || [])
  // 尺寸跟着卡片外圈那套统一规格走（unit），只有触摸和紧凑两种例外
  const size = touch ? 30 : dense ? 16 : unit || 21
  const gapInside = touch ? 4 : 2

  /** kind='one' → 类型（组内单选）；kind='extra' → 附加标记（独立开关）。 */
  const item = (name, kind) => {
    const color = TAG_COLORS[name]
    const active = on.has(name)
    const extra = kind === 'extra'
    const dot = dense ? 8 : extra ? (touch ? 9 : 8) : touch ? 7 : 6
    return h(
      'button',
      {
        key: name,
        type: 'button',
        'data-mm-tagpick': name,
        'data-mm-tagkind': kind,
        'data-active': active ? '1' : '0',
        title: (active ? '取消标签：' : '加上标签：') + name + (extra ? '（附加标记，可以和类型同时选）' : '（类型，五个里只能选一个）'),
        // 键盘操作（Enter/Space 触发的 click 里 detail === 0）
        onClick: (e) => {
          e.stopPropagation()
          if (e.detail === 0) onToggle(name)
        },
        // 鼠标/手指：在 pointerdown 里就切换，并挡住「失焦收工」
        onPointerDown: (e) => {
          e.preventDefault()
          e.stopPropagation()
          onToggle(name)
        },
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          // 紧凑 = 只有一颗居中圆点；附加标记铺满整列时也居中
          justifyContent: dense || extra ? 'center' : 'flex-start',
          gap: 5,
          height: size,
          width: dense ? 16 : undefined,
          padding: dense ? 0 : '0 ' + (touch ? 10 : 8) + 'px',
          boxSizing: 'border-box',
          // 类型 = 组内行（无边框，靠组的框）；附加标记 = 独立方角胶囊
          borderRadius: dense ? 5 : 7,
          border: dense || !extra ? '1px solid transparent' : '1px solid ' + (active ? color : color + '66'),
          background: active ? color : extra && !dense ? 'rgba(13,13,15,.82)' : 'transparent',
          color: active ? '#0d0d0f' : color,
          fontSize: touch ? 13 : 11,
          fontWeight: active ? 700 : 500,
          lineHeight: 1,
          whiteSpace: 'nowrap',
          cursor: 'pointer',
          boxShadow: extra && !dense ? '0 2px 10px rgba(0,0,0,.45)' : 'none',
          WebkitTapHighlightColor: 'transparent',
        },
      },
      // 圆点 = 单选；方框 = 勾选：形状直接对应「只能选一个」和「可以叠加」
      h('span', {
        style: {
          width: dot,
          height: dot,
          flex: '0 0 auto',
          boxSizing: 'border-box',
          borderRadius: extra ? 2 : 999,
          border: extra ? '1.5px solid ' + (active ? '#0d0d0f' : color) : 'none',
          background: extra ? (active ? '#0d0d0f' : 'transparent') : active ? '#0d0d0f' : color,
        },
      }),
      dense ? null : name,
    )
  }

  const gapToCard = dense ? 7 : edgeGap || 11
  const column = h(
    'div',
    { key: 'col', style: { display: 'flex', flexDirection: 'column', gap: dense ? 3 : touch ? 5 : 4 } },
    // 第一组：类型（五个里只能有一个），套一圈框表示「这一组里单选」
    h(
      'div',
      {
        key: 'single',
        'data-mm-taggroups': 'single',
        style: {
          display: 'flex',
          flexDirection: 'column',
          gap: gapInside,
          padding: dense ? 2 : 3,
          borderRadius: 11,
          border: '1px solid rgba(127,127,140,.32)',
          background: 'rgba(13,13,15,.72)',
        },
      },
      TAG_SINGLE.map((name) => item(name, 'one')),
    ),
    // 一条分隔线：下面那个不是「类型」，而是叠加上去的标记
    h('div', { key: 'sep', style: { height: 1, background: 'rgba(127,127,140,.35)' } }),
    // 第二组：附加标记（独立开关，勾上不影响类型）
    h('div', { key: 'extra', 'data-mm-taggroups': 'extra', style: { display: 'flex', flexDirection: 'column' } }, [item(TAG_EXTRA, 'extra')]),
  )
  // 卡片边到按钮之间那几像素也算在卡片里，否则鼠标横着挪过来时会先「离开卡片」、整列消失
  const bridge = h('div', {
    key: 'bridge',
    'data-mm-bridge': '1',
    onPointerDown: (e) => e.stopPropagation(),
    style: { flex: '0 0 auto', width: gapToCard, alignSelf: 'stretch' },
  })

  return h(
    'div',
    {
      'data-mm-tagpicker': '1',
      'data-mm-keep-edit': '1',
      'data-flip': flip ? '1' : '0',
      'data-dense': dense ? '1' : '0',
      title: '标签',
      // 卡片左侧（贴左边界时翻到右侧）一列、竖直居中；不参与卡片量高。
      // 贴边贴到 100%：中间那几像素的缝由 bridge 提供，顺序决定桥在卡的哪一侧
      style: {
        position: 'absolute',
        ...(flip ? { left: 'calc(100% + ' + (offset || 0) + 'px)' } : { right: '100%' }),
        top: '50%',
        transform: 'translateY(-50%)',
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        zIndex: 12,
        opacity,
        transition: 'opacity .12s ease',
      },
    },
    // 桥永远夹在卡片和按钮列之间：翻到右侧时顺序要反过来
    flip ? [bridge, column] : [column, bridge],
  )
}
