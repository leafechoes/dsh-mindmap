/** 小部件：图标、按钮、模态、菜单、提示。全部内联样式，避免依赖宿主类名。 */
const React = require('react')
const h = React.createElement

import { useEnv } from './env/index.js'

export function Icon({ name, size = 16, color = 'currentColor' }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    style: { display: 'block', flex: '0 0 auto' },
  }
  const paths = {
    plus: h('path', { d: 'M12 5v14M5 12h14' }),
    back: h('path', { d: 'M15 5l-7 7 7 7' }),
    arrowLeft: h('path', { d: 'M19 12H5M11 6l-6 6 6 6' }),
    arrowRight: h('path', { d: 'M5 12h14M13 6l6 6-6 6' }),
    trash: h('path', { d: 'M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13' }),
    copy: h('path', { d: 'M9 9h10v10H9zM5 15V5h10' }),
    edit: h('path', { d: 'M4 20h4L20 8l-4-4L4 16z' }),
    search: h(React.Fragment, null, h('circle', { cx: 11, cy: 11, r: 6 }), h('path', { d: 'M20 20l-4.2-4.2' })),
    undo: h('path', { d: 'M9 14l-4-4 4-4M5 10h9a5 5 0 010 10H9' }),
    redo: h('path', { d: 'M15 14l4-4-4-4M19 10h-9a5 5 0 000 10h5' }),
    refresh: h(React.Fragment, null, h('path', { d: 'M20 12a8 8 0 1 1-2.34-5.66' }), h('path', { d: 'M20 3v5h-5' })),
    layout: h('path', { d: 'M4 6h7M4 12h7M4 18h7M15 6h5M15 12h5M15 18h5' }),
    /* 排版样式：五种（块状卡片用实心，连线用细线；形状和真实排版一致） */
    layoutRight: h(
      React.Fragment,
      null,
      h('rect', { x: 2.4, y: 9.1, width: 6.4, height: 5.8, rx: 1.2, fill: color, stroke: 'none' }),
      h('rect', { x: 15.6, y: 3.3, width: 6.2, height: 3.6, rx: 1, fill: color, stroke: 'none' }),
      h('rect', { x: 15.6, y: 10.2, width: 6.2, height: 3.6, rx: 1, fill: color, stroke: 'none' }),
      h('rect', { x: 15.6, y: 17.1, width: 6.2, height: 3.6, rx: 1, fill: color, stroke: 'none' }),
      h('path', { d: 'M8.8 12h6.8' }),
      h('path', { d: 'M8.8 12c2.6 0 3.4-6.9 6.8-6.9M8.8 12c2.6 0 3.4 6.9 6.8 6.9' }),
    ),
    layoutMindmap: h(
      React.Fragment,
      null,
      h('rect', { x: 9.3, y: 9.2, width: 5.4, height: 5.6, rx: 1.2, fill: color, stroke: 'none' }),
      h('rect', { x: 2.6, y: 3.4, width: 5.8, height: 3.4, rx: 0.9, fill: color, stroke: 'none' }),
      h('rect', { x: 15.6, y: 3.4, width: 5.8, height: 3.4, rx: 0.9, fill: color, stroke: 'none' }),
      h('rect', { x: 2.6, y: 17.2, width: 5.8, height: 3.4, rx: 0.9, fill: color, stroke: 'none' }),
      h('rect', { x: 15.6, y: 17.2, width: 5.8, height: 3.4, rx: 0.9, fill: color, stroke: 'none' }),
      h('path', { d: 'M9.3 12C6.8 12 6.9 5.1 8.4 5.1M14.7 12c2.5 0 2.4-6.9 0.9-6.9M9.3 12C6.8 12 6.9 18.9 8.4 18.9M14.7 12c2.5 0 2.4 6.9 0.9 6.9' }),
    ),
    layoutDown: h(
      React.Fragment,
      null,
      h('rect', { x: 8.4, y: 2.6, width: 7.2, height: 3.6, rx: 0.9, fill: color, stroke: 'none' }),
      h('path', { d: 'M12 6.2v2.6M4.8 8.8h14.4M4.8 8.8v2.8M19.2 8.8v2.8' }),
      h('rect', { x: 1.8, y: 11.6, width: 6, height: 3.4, rx: 0.9, fill: color, stroke: 'none' }),
      h('rect', { x: 16.2, y: 11.6, width: 6, height: 3.4, rx: 0.9, fill: color, stroke: 'none' }),
      h('path', { d: 'M4.8 15v2.2M2.6 17.2h4.4M2.6 17.2v1.6M7 17.2v1.6M19.2 15v2.2M17 17.2h4.4M17 17.2v1.6M21.4 17.2v1.6' }),
    ),
    layoutSplit: h(
      React.Fragment,
      null,
      h('rect', { x: 9.4, y: 9.2, width: 5.2, height: 5.6, rx: 1.2, fill: color, stroke: 'none' }),
      h('rect', { x: 3.2, y: 2.4, width: 6.2, height: 3.2, rx: 0.9, fill: color, stroke: 'none' }),
      h('rect', { x: 14.6, y: 2.4, width: 6.2, height: 3.2, rx: 0.9, fill: color, stroke: 'none' }),
      h('rect', { x: 3.2, y: 18.4, width: 6.2, height: 3.2, rx: 0.9, fill: color, stroke: 'none' }),
      h('rect', { x: 14.6, y: 18.4, width: 6.2, height: 3.2, rx: 0.9, fill: color, stroke: 'none' }),
      h('path', { d: 'M12 9.2C12 7.6 6.3 7.2 6.3 5.6M12 9.2C12 7.6 17.7 7.2 17.7 5.6M12 14.8C12 16.4 6.3 16.8 6.3 18.4M12 14.8C12 16.4 17.7 16.8 17.7 18.4' }),
    ),
    layoutRadial: h(
      React.Fragment,
      null,
      h('path', { d: 'M12 12L12 4.4M12 12l6.4-5.4M12 12l6.4 5.4M12 12v7.6M12 12l-6.4 5.4M12 12l-6.4-5.4' }),
      h('rect', { x: 10.1, y: 1.6, width: 3.8, height: 2.8, rx: 0.7, fill: color, stroke: 'none' }),
      h('rect', { x: 18.4, y: 5.2, width: 3.6, height: 2.8, rx: 0.7, fill: color, stroke: 'none' }),
      h('rect', { x: 18.4, y: 16, width: 3.6, height: 2.8, rx: 0.7, fill: color, stroke: 'none' }),
      h('rect', { x: 10.1, y: 19.6, width: 3.8, height: 2.8, rx: 0.7, fill: color, stroke: 'none' }),
      h('rect', { x: 2, y: 16, width: 3.6, height: 2.8, rx: 0.7, fill: color, stroke: 'none' }),
      h('rect', { x: 2, y: 5.2, width: 3.6, height: 2.8, rx: 0.7, fill: color, stroke: 'none' }),
      h('rect', { x: 9.4, y: 9.2, width: 5.2, height: 5.6, rx: 1.1, fill: color, stroke: 'none' }),
    ),

    export: h('path', { d: 'M12 16V4m0 0L8 8m4-4l4 4M4 20h16' }),
    palette: h('path', { d: 'M12 3a9 9 0 100 18h1a2 2 0 002-2 2 2 0 012-2h2a2 2 0 002-2 9 9 0 00-9-12z' }),
    close: h('path', { d: 'M6 6l12 12M18 6L6 18' }),
    check: h('path', { d: 'M5 13l4 4 10-10' }),
    zoomIn: h('path', { d: 'M12 6v12M6 12h12' }),
    zoomOut: h('path', { d: 'M6 12h12' }),
    fit: h('path', { d: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5' }),
    link: h('path', { d: 'M10 14a4 4 0 005.7 0l2.3-2.3a4 4 0 00-5.7-5.7L11 7M14 10a4 4 0 00-5.7 0L6 12.3a4 4 0 005.7 5.7L13 17' }),
    image: h('path', { d: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5' }),
    tag: h('path', { d: 'M4 4h8l8 8-8 8-8-8z' }),
    sigma: h('path', { d: 'M17 5H7l6 7-6 7h10' }),
    /* 出题：一张卷子 + 问号（和帮助的「?」圆环分开，这里是「出题」不是「看说明」） */
    quiz: h(
      React.Fragment,
      null,
      h('rect', { x: 4.2, y: 3.2, width: 15.6, height: 17.6, rx: 2.6 }),
      h('path', { d: 'M9.3 9.7a2.7 2.7 0 015.2.7c0 1.7-2.6 2-2.6 3.6M12 17.5v.2' }),
    ),
    eye: h(React.Fragment, null, h('path', { d: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z' }), h('circle', { cx: 12, cy: 12, r: 2.6 })),
    filter: h('path', { d: 'M4 5h16l-6 7v6l-4 2v-8z' }),
    help: h(React.Fragment, null, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M9.5 9.2a2.6 2.6 0 015.1.6c0 1.7-2.6 2-2.6 3.6M12 17.2v.2' })),
    route: h(React.Fragment, null, h('circle', { cx: 5.5, cy: 18.5, r: 2.2 }), h('circle', { cx: 18.5, cy: 5.5, r: 2.2 }), h('path', { d: 'M7.6 17.2c3.2-1.2 3.4-5.2 6.4-6.4M14 10.4l-1.2-.4M14 10.4l-.4 1.2' })),
    spark: h('path', { d: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z' }),
    chevDown: h('path', { d: 'M6 9l6 6 6-6' }),
    chevRight: h('path', { d: 'M9 6l6 6-6 6' }),
    more: h(
      React.Fragment,
      null,
      h('circle', { cx: 5, cy: 12, r: 1.7, fill: color, stroke: 'none' }),
      h('circle', { cx: 12, cy: 12, r: 1.7, fill: color, stroke: 'none' }),
      h('circle', { cx: 19, cy: 12, r: 1.7, fill: color, stroke: 'none' }),
    ),
    mindmap: h(
      React.Fragment,
      null,
      h('circle', { cx: 4.4, cy: 12, r: 2.7, fill: color, stroke: 'none' }),
      h('path', { d: 'M7.6 12h4.2' }),
      h('path', { d: 'M11.8 12c3.2 0 3.4-6 6.4-6' }),
      h('path', { d: 'M11.8 12h8.2' }),
      h('path', { d: 'M11.8 12c3.2 0 3.4 6 6.4 6' }),
      h('circle', { cx: 19.9, cy: 6, r: 2.1 }),
      h('circle', { cx: 19.9, cy: 12, r: 2.1 }),
      h('circle', { cx: 19.9, cy: 18, r: 2.1 }),
    ),
    /* 绘图板：入口 + 工具箱 */
    draw: h(React.Fragment, null, h('path', { d: 'M4 20h4L20 8l-4-4L4 16v4z' }), h('path', { d: 'M13.5 6.5l4 4' })),
    cursor: h('path', { d: 'M5 3l14 8-6 1.6L10 20z' }),
    marker: h(
      React.Fragment,
      null,
      h('path', { d: 'M9 11l-6 6v3h9l3-3' }),
      h('path', { d: 'M22 12l-4.6 4.6a2 2 0 01-2.8 0l-5.2-5.2a2 2 0 010-2.8L14 4z' }),
    ),
    shapeLine: h('path', { d: 'M4 20L20 4' }),
    polyline: h('path', { d: 'M3 19l5.5-10 4 7 5-9 3.5 5' }),
    shapeArrow: h('path', { d: 'M4 20L20 4M20 4h-7M20 4v7' }),
    shapeRect: h('path', { d: 'M6 6h12a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2z' }),
    shapeCircle: h('circle', { cx: 12, cy: 12, r: 8 }),
    textT: h('path', { d: 'M5 6h14M12 6v13M9 19h6' }),
    eraser: h(
      React.Fragment,
      null,
      h('path', { d: 'M7 21l-4.3-4.3a2 2 0 010-2.8l9.6-9.6a2 2 0 012.8 0l5.6 5.6a2 2 0 010 2.8L13 21z' }),
      h('path', { d: 'M22 21H7M5.5 11.5l9 9' }),
    ),
    gallery: h('path', { d: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' }),
    folder: h('path', { d: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z' }),
    /* 导图库：文件夹相关（folder 上面已有，这里补这一版界面要用的几颗） */
    folderOpen: h(
      React.Fragment,
      null,
      h('path', { d: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v2H3z' }),
      h('path', { d: 'M3 11h18l-2 8a2 2 0 01-2 1.6H5.6A2 2 0 013.6 19z' }),
    ),
    folderPlus: h(
      React.Fragment,
      null,
      h('path', { d: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z' }),
      h('path', { d: 'M12 11v6M9 14h6' }),
    ),
    moveTo: h(
      React.Fragment,
      null,
      h('path', { d: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z' }),
      h('path', { d: 'M9 13h7M13.5 10.5L16 13l-2.5 2.5' }),
    ),
    rows: h('path', { d: 'M4 6h16M4 12h16M4 18h16' }),
    home: h('path', { d: 'M4 11l8-7 8 7M6 9.5V20h12V9.5' }),
    clock: h(React.Fragment, null, h('circle', { cx: 12, cy: 12, r: 8.4 }), h('path', { d: 'M12 7.6V12l3 2' })),
    restore: h(React.Fragment, null, h('path', { d: 'M3.6 12a8.4 8.4 0 1 0 2.5-6L3.6 8.5' }), h('path', { d: 'M3.4 3.6v5h5' })),
    download: h('path', { d: 'M12 4v11m0 0l-4-4m4 4l4-4M4 20h16' }),
    bookmark: h('path', { d: 'M6 3h12v18l-6-4-6 4z' }),
  }
  return h('svg', common, paths[name] || paths.plus)
}

export function ToolButton({ icon, label, title, onClick, active, disabled, danger, style, ...rest }) {
  const env = useEnv()
  // 触摸靶：30px 的按钮在手机上点十次错三次。桌面维持原高度，窄屏抬到 38。
  const height = env.compact ? 38 : 30
  return h(
    'button',
    {
      ...rest,
      type: 'button',
      title: title || label,
      onClick,
      disabled,
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height,
        flex: '0 0 auto',
        padding: label ? '0 10px' : '0 ' + (env.compact ? 10 : 8) + 'px',
        borderRadius: 8,
        border: '1px solid ' + (active ? 'rgba(122,162,255,.6)' : 'rgba(127,127,140,.26)'),
        background: active ? 'rgba(122,162,255,.16)' : 'transparent',
        color: danger ? '#f06565' : 'inherit',
        fontSize: 12.5,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        whiteSpace: 'nowrap',
        WebkitTapHighlightColor: 'transparent',
        ...(style || {}),
      },
    },
    icon && typeof icon === 'string' ? h(Icon, { name: icon, size: env.compact ? 18 : 15 }) : icon,
    label ? h('span', null, label) : null,
  )
}

/**
 * 底部抽屉：窄屏下所有「从下往上弹」的浮层都走它。
 *
 * 为什么不用 Modal：手机上把对话框摆在屏幕正中，软键盘一弹就把它顶出可视区；
 * 抽屉贴底 + 可滚动 + 预留安全区，才是手指够得到的位置。
 */
export function Sheet({ title, children, onClose, footer, guard }) {
  // 触摸长按抬手的瞬间，浏览器会补发一轮兼容鼠标事件（mousedown → click）。
  // 那一发 click 的落点是手指按下的位置 —— 而抽屉刚好在那儿弹出来了，于是
  // 直接命中抽屉里的一行（严重时正好是「删除」）。所以触摸打开的抽屉先
  // 短暂不接收交互，等这一轮合成事件过去再放开。
  const [armed, setArmed] = React.useState(!guard)
  React.useEffect(() => {
    if (!guard) return undefined
    const timer = setTimeout(() => setArmed(true), 280)
    return () => clearTimeout(timer)
  }, [guard])

  return h(
    'div',
    {
      'data-mm-sheet': '1',
      onPointerDown: (e) => {
        if (e.target === e.currentTarget) onClose()
      },
      style: {
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        background: 'rgba(0,0,0,.45)',
        pointerEvents: armed ? 'auto' : 'none',
      },
    },
    h(
      'div',
      {
        onPointerDown: (e) => e.stopPropagation(),
        style: {
          display: 'flex',
          flexDirection: 'column',
          maxHeight: 'min(84vh, 84dvh)',
          background: '#17181d',
          color: '#e8e9ee',
          borderTop: '1px solid rgba(127,127,140,.32)',
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          boxShadow: '0 -12px 40px rgba(0,0,0,.5)',
          font: '13px/1.55 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
        },
      },
      h(
        'div',
        {
          style: {
            flex: '0 0 auto',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            borderBottom: '1px solid rgba(127,127,140,.2)',
          },
        },
        h('div', { style: { fontWeight: 600, fontSize: 14 } }, title),
        h('div', { style: { flex: '1 1 auto' } }),
        h(
          'button',
          {
            type: 'button',
            onClick: onClose,
            style: {
              width: 34,
              height: 34,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 9,
              border: '1px solid rgba(127,127,140,.3)',
              background: 'transparent',
              color: '#c8ccd6',
              cursor: 'pointer',
            },
          },
          h(Icon, { name: 'close', size: 15 }),
        ),
      ),
      h(
        'div',
        {
          style: {
            flex: '1 1 auto',
            minHeight: 0,
            padding: '8px 12px 14px',
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            display: 'grid',
            gap: 4,
            alignContent: 'start',
          },
        },
        children,
      ),
      footer ? h('div', { style: { flex: '0 0 auto', padding: '10px 14px', borderTop: '1px solid rgba(127,127,140,.2)', display: 'flex', justifyContent: 'flex-end', gap: 8 } }, footer) : null,
    ),
  )
}

export function Modal({ title, children, onClose, width = 420, footer }) {
  const env = useEnv()
  // 窄屏：固定居中的对话框会被软键盘顶出可视区，直接换成贴底抽屉
  if (env.compact) return h(Sheet, { title, onClose, footer }, children)
  return h(
    'div',
    {
      style: {
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(0,0,0,.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      onPointerDown: (e) => {
        if (e.target === e.currentTarget) onClose()
      },
    },
    h(
      'div',
      {
        style: {
          width,
          maxWidth: '92vw',
          background: '#17181d',
          color: '#e8e9ee',
          border: '1px solid rgba(127,127,140,.3)',
          borderRadius: 14,
          boxShadow: '0 20px 60px rgba(0,0,0,.55)',
          overflow: 'hidden',
          font: '13px/1.6 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
        },
      },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid rgba(127,127,140,.2)' } },
        h('div', { style: { fontWeight: 600 } }, title),
        h('button', { type: 'button', onClick: onClose, style: { background: 'none', border: 'none', color: '#9aa0ad', cursor: 'pointer', padding: 4 } }, h(Icon, { name: 'close', size: 14 })),
      ),
      h('div', { style: { padding: 16 } }, children),
      footer ? h('div', { style: { padding: '10px 16px', borderTop: '1px solid rgba(127,127,140,.2)', display: 'flex', justifyContent: 'flex-end', gap: 8 } }, footer) : null,
    ),
  )
}

export function TextField({ value, onChange, placeholder, autoFocus, onEnter, style, name }) {
  const env = useEnv()
  const ref = React.useRef(null)
  React.useEffect(() => {
    if (autoFocus && ref.current) {
      ref.current.focus()
      ref.current.select()
    }
  }, [autoFocus])
  return h('input', {
    ref,
    value,
    placeholder,
    'data-field': name,
    onChange: (e) => onChange(e.target.value),
    onKeyDown: (e) => {
      if (e.key === 'Enter' && onEnter) onEnter()
      e.stopPropagation()
    },
    style: {
      width: '100%',
      height: env.compact ? 40 : 34,
      padding: '0 10px',
      borderRadius: 8,
      border: '1px solid rgba(127,127,140,.32)',
      background: 'rgba(0,0,0,.24)',
      color: 'inherit',
      // 手机上 <16px 的输入框会触发 iOS 自动放大整页，且不会自己缩回来
      fontSize: env.compact ? 16 : 13,
      outline: 'none',
      boxSizing: 'border-box',
      ...(style || {}),
    },
  })
}

export function Kbd({ children }) {
  return h(
    'kbd',
    {
      style: {
        fontFamily: 'ui-monospace, Consolas, monospace',
        fontSize: 11,
        padding: '1px 5px',
        borderRadius: 4,
        border: '1px solid rgba(127,127,140,.4)',
        background: 'rgba(127,127,140,.12)',
      },
    },
    children,
  )
}

export function tip(text) {
  return h(
    'div',
    {
      style: {
        position: 'absolute',
        left: '50%',
        bottom: 'calc(100% + 8px)',
        transform: 'translateX(-50%)',
        padding: '4px 8px',
        borderRadius: 6,
        background: 'rgba(20,21,26,.96)',
        border: '1px solid rgba(127,127,140,.3)',
        color: '#e8e9ee',
        fontSize: 11.5,
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
        zIndex: 30,
      },
    },
    text,
  )
}

