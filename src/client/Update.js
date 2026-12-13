/**
 * 导图库右上角的「更新」小码标 + 面板。
 *
 * 设计取舍：
 *   · 只在图库挂载时查一次（宿主侧缓存 10 分钟），不轮询、不在后台定时打 GitHub；
 *   · 真正安装走宿主（浏览器里装不了），点完立刻返回，进度靠 /update/state 轮询；
 *   · 装完必须重启宿主，所以状态里带 restart，界面据此显示「重启生效」。
 */
const React = require('react')
const h = React.createElement

import { applyUpdate, checkUpdate, updateState } from './api.js'

const PANEL = '#15161c'
const BORDER = 'rgba(127,127,140,.28)'
const TEXT = '#e8e9ee'
const MUTED = '#8b90a0'
const ACCENT = '#7aa2ff'
const WARN = '#ffb454'
const DANGER = '#ff8080'

/** Release 正文是 Markdown；这里只要一眼能读懂，不做排版。 */
function plainNotes(body) {
  const text = String(body || '')
    .replace(/\r/g, '')
    .replace(/^>\s?/gm, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length > 2400 ? text.slice(0, 2400) + '\n…' : text
}

function fmtDate(iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString()
}

export default function UpdateBadge() {
  const [info, setInfo] = React.useState(null)
  const [state, setState] = React.useState(null)
  const [open, setOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')

  const load = React.useCallback((force) => {
    setError('')
    checkUpdate(force)
      .then((payload) => {
        setInfo(payload)
        setState(payload.state || null)
      })
      .catch((err) => setError(String(err?.message || err)))
  }, [])

  React.useEffect(() => {
    load(false)
  }, [load])

  // 安装中：慢慢问宿主进度（装完那一下插件可能被换掉，问不到也正常）
  React.useEffect(() => {
    if (!state || state.phase !== 'installing') return undefined
    const timer = setInterval(() => {
      updateState()
        .then((next) => setState(next))
        .catch(() => {})
    }, 1500)
    return () => clearInterval(timer)
  }, [state])

  const update = info?.hasUpdate ? info.latest : null
  const needsRestart = state?.phase === 'done'
  const installing = state?.phase === 'installing'
  const failed = state?.phase === 'failed'
  const local = info?.install?.mode === 'local'
  // 宿主没暴露 pluginManager（或这是 link/file 安装）时，不装死：给一条能粘的命令
  const canApply = info?.canApply !== false
  const command = update
    ? `${String(info?.install?.spec || 'github:leafechoes/dsh-mindmap').replace(/#.*$/, '')}#${update.tag}`
    : ''

  if (!info && !error) return null

  // 常显：即使没有新版本，这个小码标也是「你现在装的是哪一版」的唯一入口
  // （没有 npm 就没有版本号可看，这一格补的就是这个）。

  const label = installing
    ? '更新中…'
    : needsRestart
      ? '已更新，重启生效'
      : update
        ? `新版本 v${update.version}`
        : `v${info?.current || '?'}`
  const tone = installing ? MUTED : needsRestart ? WARN : update ? ACCENT : MUTED

  const startUpdate = () => {
    if (!update) return
    setBusy(true)
    setError('')
    applyUpdate(update.version, update.tag)
      .then((next) => {
        setState(next)
        if (next?.phase === 'failed') setError(next.reason || '更新失败')
      })
      .catch((err) => setError(String(err?.message || err)))
      .finally(() => setBusy(false))
  }

  return h(
    'div',
    { style: { position: 'relative', display: 'inline-flex' } },
    h(
      'button',
      {
        type: 'button',
        onClick: () => setOpen((v) => !v),
        title: update ? `可以更新到 v${update.version}` : '版本与更新',
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          height: 30,
          padding: '0 10px',
          borderRadius: 8,
          border: '1px solid ' + (update || needsRestart ? tone : BORDER),
          background: update || needsRestart ? 'rgba(122,162,255,.12)' : 'transparent',
          color: update || needsRestart || installing ? tone : MUTED,
          fontSize: 12,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        },
      },
      update && !needsRestart && !installing ? h('span', { style: { width: 6, height: 6, borderRadius: 3, background: tone } }) : null,
      label,
    ),
    open
      ? h(
          'div',
          {
            style: {
              position: 'absolute',
              right: 0,
              top: 36,
              width: 420,
              maxWidth: '86vw',
              zIndex: 40,
              background: PANEL,
              border: '1px solid ' + BORDER,
              borderRadius: 12,
              boxShadow: '0 18px 48px rgba(0,0,0,.55)',
              padding: 14,
              color: TEXT,
            },
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 } },
            h('div', { style: { fontSize: 13, fontWeight: 600 } }, '版本'),
            h('div', { style: { fontSize: 12, color: MUTED } }, `当前 v${info?.current || '?'}`),
            update ? h('div', { style: { fontSize: 12, color: ACCENT } }, `→ 最新 v${update.version}`) : null,
            update?.publishedAt ? h('div', { style: { fontSize: 11, color: MUTED, marginLeft: 'auto' } }, fmtDate(update.publishedAt)) : null,
          ),
          error || (info && !info.ok) ? h('div', { style: { color: DANGER, fontSize: 12, marginBottom: 8 } }, error || info.reason) : null,
          installing
            ? h('div', { style: { fontSize: 12, color: MUTED, marginBottom: 8 } }, '正在安装，装完需要完全重启 DSH。')
            : null,
          needsRestart
            ? h(
                'div',
                { style: { fontSize: 12, color: WARN, marginBottom: 8, lineHeight: 1.6 } },
                `已经装好 v${state.version}。宿主代码不会热替换 —— 请完全退出并重新打开 DSH，新版本才生效。`,
              )
            : null,
          local
            ? h('div', { style: { fontSize: 12, color: WARN, marginBottom: 8 } }, '这是本地链接安装（link/file），不能自助更新；改代码后重新构建即可。')
            : null,
          update
            ? h(
                'div',
                {
                  style: {
                    maxHeight: 240,
                    overflow: 'auto',
                    fontSize: 12,
                    lineHeight: 1.7,
                    color: '#c9ccd6',
                    whiteSpace: 'pre-wrap',
                    background: 'rgba(255,255,255,.03)',
                    border: '1px solid ' + BORDER,
                    borderRadius: 8,
                    padding: '10px 12px',
                    marginBottom: 10,
                  },
                },
                update.notes ? plainNotes(update.notes) : '这个版本没有写更新说明。',
              )
            : info?.reason
              ? h('div', { style: { fontSize: 12, color: MUTED, marginBottom: 10 } }, info.reason)
              : null,
          h(
            'div',
            { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            update && !local && !needsRestart && canApply
              ? h(
                  'button',
                  {
                    type: 'button',
                    disabled: busy || installing,
                    onClick: startUpdate,
                    style: {
                      height: 30,
                      padding: '0 14px',
                      borderRadius: 8,
                      border: '1px solid ' + ACCENT,
                      background: busy || installing ? 'transparent' : ACCENT,
                      color: busy || installing ? ACCENT : '#0b1020',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: busy || installing ? 'default' : 'pointer',
                    },
                  },
                  installing ? '安装中…' : busy ? '处理中…' : `更新到 v${update.version}`,
                )
              : null,
            update && !needsRestart && !canApply && !local
              ? h(
                  'div',
                  {
                    style: {
                      fontSize: 12,
                      lineHeight: 1.7,
                      color: MUTED,
                      background: 'rgba(255,255,255,.03)',
                      border: '1px solid ' + BORDER,
                      borderRadius: 8,
                      padding: '8px 10px',
                      fontFamily: 'ui-monospace, Consolas, monospace',
                      wordBreak: 'break-all',
                    },
                  },
                  `dsh plugin --profile desktop add ${command}`,
                )
              : null,
            update?.url
              ? h(
                  'a',
                  {
                    href: update.url,
                    target: '_blank',
                    rel: 'noreferrer',
                    style: { fontSize: 12, color: MUTED, textDecoration: 'underline' },
                  },
                  '看完整更新日志',
                )
              : null,
            h('div', { style: { flex: '1 1 auto' } }),
            h(
              'button',
              {
                type: 'button',
                onClick: () => load(true),
                style: { height: 30, padding: '0 10px', borderRadius: 8, border: '1px solid ' + BORDER, background: 'transparent', color: MUTED, fontSize: 12, cursor: 'pointer' },
              },
              '重新检查',
            ),
            h(
              'button',
              {
                type: 'button',
                onClick: () => setOpen(false),
                style: { height: 30, padding: '0 10px', borderRadius: 8, border: '1px solid ' + BORDER, background: 'transparent', color: MUTED, fontSize: 12, cursor: 'pointer' },
              },
              '关闭',
            ),
          ),
        )
      : null,
  )
}
