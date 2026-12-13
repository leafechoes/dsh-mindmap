/** 导图库：创建、重命名、复制、删除/回收站、搜索、排序。 */
const React = require('react')
const h = React.createElement

import { listMaps, createMap, renameMap, copyMap, deleteMap, restoreMap, purgeMap } from './api.js'
import { Icon, ToolButton, Modal, TextField } from './ui.js'
import { nativeSurface } from './theme.js'
import { useEnv } from './env/index.js'
import UpdateBadge from './Update.js'

const BG = '#0e0f13'
const PANEL = '#15161c'
const BORDER = 'rgba(127,127,140,.24)'
const TEXT = '#e8e9ee'
const MUTED = '#8b90a0'
const MENU = nativeSurface(PANEL)

function fmt(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = Date.now()
  const diff = (now - d.getTime()) / 1000
  if (diff < 60) return '刚刚'
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前'
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前'
  if (diff < 86400 * 7) return Math.floor(diff / 86400) + ' 天前'
  return d.toLocaleDateString()
}

export default function Library({ onOpen }) {
  const env = useEnv()
  const compact = env.compact
  const [state, setState] = React.useState({ loading: true, maps: [], trash: [], error: '' })
  const [query, setQuery] = React.useState('')
  const [sort, setSort] = React.useState('updated')
  const [dialog, setDialog] = React.useState(null)
  const [confirm, setConfirm] = React.useState(null)
  const [showTrash, setShowTrash] = React.useState(false)
  const [busy, setBusy] = React.useState('')

  const refresh = React.useCallback(() => {
    setState((s) => ({ ...s, loading: true }))
    listMaps()
      .then((data) => setState({ loading: false, maps: data.maps || [], trash: data.trash || [], error: '' }))
      .catch((e) => setState({ loading: false, maps: [], trash: [], error: String(e.message || e) }))
  }, [])

  React.useEffect(() => {
    refresh()
  }, [refresh])

  const wrap = async (label, fn) => {
    setBusy(label)
    try {
      await fn()
      refresh()
    } catch (e) {
      window.alert(String(e.message || e))
    } finally {
      setBusy('')
    }
  }

  const maps = [...state.maps]
    .filter((m) => {
      const q = query.trim().toLowerCase()
      if (!q) return true
      return String(m.title || '').toLowerCase().includes(q) || String(m.group || '').toLowerCase().includes(q)
    })
    .sort((a, b) => {
      if (sort === 'name') return String(a.title).localeCompare(String(b.title), 'zh')
      if (sort === 'created') return String(b.createdAt).localeCompare(String(a.createdAt))
      if (sort === 'due') return (b.stats?.due || 0) - (a.stats?.due || 0) || String(b.updatedAt).localeCompare(String(a.updatedAt))
      return String(b.updatedAt).localeCompare(String(a.updatedAt))
    })

  const totalDue = state.maps.reduce((sum, m) => sum + (m.stats?.due || 0), 0)
  const totalMastered = state.maps.reduce((sum, m) => sum + (m.stats?.mastered || 0), 0)
  const totalTracked = state.maps.reduce((sum, m) => sum + (m.stats?.mastered || 0) + (m.stats?.review || 0) + (m.stats?.doubt || 0), 0)

  const groups = []
  for (const m of maps) {
    const g = m.group || '未分组'
    let bucket = groups.find((x) => x.name === g)
    if (!bucket) {
      bucket = { name: g, items: [] }
      groups.push(bucket)
    }
    bucket.items.push(m)
  }

  return h(
    'div',
    { style: { height: '100%', overflow: 'auto', background: BG, color: TEXT, font: '13px/1.6 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif' } },
    h(
      'div',
      { style: { maxWidth: 980, margin: '0 auto', padding: compact ? '18px 14px 60px' : '26px 28px 60px' } },
      h(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, marginBottom: 4 } },
        h('div', null,
          h('div', { style: { fontSize: 21, fontWeight: 700, letterSpacing: 0.2 } }, '思维导图'),
          h('div', { style: { color: MUTED, fontSize: 12, marginTop: 2 } }, '每张导图一个文件；右键卡片可以让 Agent 解释，自测会按记忆曲线安排复习。'),
        ),
        h('div', { style: { flex: '1 1 auto' } }),
        totalDue > 0
          ? h('span', {
              title: '这些卡片到了复习时间（按间隔重复排期）',
              style: { display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 10px', borderRadius: 999, border: '1px solid #e0a33a66', color: '#e8c07a', fontSize: 12 },
            }, '今日待复习 ' + totalDue + ' 张')
          : totalTracked > 0
            ? h('span', { style: { color: MUTED, fontSize: 12 } }, '已会 ' + totalMastered + '/' + totalTracked)
            : null,
        h(ToolButton, { icon: 'plus', label: '新建导图', onClick: () => setDialog({ kind: 'create', title: '', group: '' }) }),
      ),
      h(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '16px 0 12px' } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 6, height: compact ? 38 : 30, padding: '0 9px', border: '1px solid ' + BORDER, borderRadius: 8, background: PANEL, flex: compact ? '1 1 150px' : '0 0 auto' } },
          h(Icon, { name: 'search', size: 13, color: MUTED }),
          h('input', {
            value: query,
            onChange: (e) => setQuery(e.target.value),
            placeholder: '搜索导图…',
            style: {
              width: compact ? '100%' : 180,
              minWidth: 0,
              flex: '1 1 auto',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: TEXT,
              // 手机上 <16px 的输入框会触发 iOS 自动放大整页
              fontSize: compact ? 16 : 12,
            },
          }),
        ),
        h(
          'select',
          {
            value: sort,
            onChange: (e) => setSort(e.target.value),
            style: {
              height: compact ? 38 : 30,
              borderRadius: 8,
              border: '1px solid ' + BORDER,
              background: MENU.bg,
              color: MENU.fg,
              colorScheme: MENU.scheme,
              fontSize: compact ? 16 : 12,
              padding: '0 6px',
              outline: 'none',
              cursor: 'pointer',
            },
          },
          h('option', { value: 'updated', style: { background: MENU.bg, color: MENU.fg } }, '按更新时间'),
          h('option', { value: 'due', style: { background: MENU.bg, color: MENU.fg } }, '按待复习'),
          h('option', { value: 'name', style: { background: MENU.bg, color: MENU.fg } }, '按名称'),
          h('option', { value: 'created', style: { background: MENU.bg, color: MENU.fg } }, '按创建时间'),
        ),
        h('div', { style: { flex: '1 1 auto' } }),
        h(UpdateBadge),
        h(ToolButton, { label: '回收站' + (state.trash.length ? ' (' + state.trash.length + ')' : ''), active: showTrash, onClick: () => setShowTrash((v) => !v) }),
        h(ToolButton, { icon: 'redo', title: '刷新', onClick: refresh }),
      ),
      state.error ? h('div', { style: { color: '#ff8080', marginBottom: 10 } }, state.error) : null,
      state.loading
        ? h('div', { style: { color: MUTED, padding: 20 } }, '加载中…')
        : maps.length === 0
          ? h(
              'div',
              { style: { border: '1px dashed ' + BORDER, borderRadius: 14, padding: '54px 20px', textAlign: 'center', color: MUTED } },
              h('div', { style: { fontSize: 15, color: TEXT, marginBottom: 6 } }, state.maps.length ? '没有匹配的导图' : '还没有导图'),
              h('div', { style: { fontSize: 12 } }, state.maps.length ? '换个关键词试试' : '点右上角「新建导图」，或等 P2 的材料导入把材料直接变成导图'),
            )
          : groups.map((group) =>
              h(
                'div',
                { key: group.name, style: { marginBottom: 18 } },
                group.name !== '未分组'
                  ? h('div', { style: { fontSize: 11.5, color: MUTED, margin: '0 0 8px 2px', letterSpacing: 0.4 } }, group.name)
                  : null,
                h(
                  'div',
                  { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 } },
                  group.items.map((m) =>
                    h(
                      'div',
                      {
                        key: m.id,
                        'data-map-id': m.id,
                        onDoubleClick: () => onOpen(m.id),
                        style: {
                          position: 'relative',
                          padding: '13px 14px 12px',
                          border: '1px solid ' + BORDER,
                          borderRadius: 12,
                          background: PANEL,
                          cursor: 'pointer',
                          transition: 'border-color .12s ease, transform .12s ease',
                        },
                        onMouseEnter: (e) => {
                          e.currentTarget.style.borderColor = 'rgba(122,162,255,.55)'
                        },
                        onMouseLeave: (e) => {
                          e.currentTarget.style.borderColor = BORDER
                        },
                        onClick: () => onOpen(m.id),
                      },
                      h('div', { style: { fontSize: 14, fontWeight: 600, marginBottom: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, m.title || '未命名导图'),
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, color: MUTED, fontSize: 11.5 } },
                        h('span', null, (m.cardCount || 0) + ' 张卡'),
                        h('span', { style: { opacity: 0.5 } }, '·'),
                        h('span', null, fmt(m.updatedAt)),
                        m.stats && m.stats.due > 0
                          ? h('span', { style: { marginLeft: 'auto', color: '#e8c07a' } }, '待复习 ' + m.stats.due)
                          : m.group
                            ? h('span', { style: { marginLeft: 'auto', padding: '0 6px', borderRadius: 999, border: '1px solid ' + BORDER, fontSize: 10.5 } }, m.group)
                            : null,
                      ),
                      // 复习进度条：已会 / 待复习 / 有疑问
                      m.stats && m.stats.mastered + m.stats.review + m.stats.doubt > 0
                        ? h(
                            'div',
                            {
                              title:
                                '已会 ' + m.stats.mastered + ' · 待复习 ' + m.stats.review + ' · 有疑问 ' + m.stats.doubt + ' / 共 ' + m.stats.total,
                              style: { display: 'flex', height: 3, borderRadius: 2, marginTop: 9, overflow: 'hidden', background: 'rgba(127,127,140,.2)' },
                            },
                            m.stats.mastered
                              ? h('span', { style: { width: (m.stats.mastered / m.stats.total) * 100 + '%', background: '#4bbf7a' } })
                              : null,
                            m.stats.review
                              ? h('span', { style: { width: (m.stats.review / m.stats.total) * 100 + '%', background: '#e0a33a' } })
                              : null,
                            m.stats.doubt
                              ? h('span', { style: { width: (m.stats.doubt / m.stats.total) * 100 + '%', background: '#e06a6a' } })
                              : null,
                          )
                        : null,
                      h(
                        'div',
                        {
                          style: { position: 'absolute', right: 8, top: 8, display: 'flex', gap: 2, opacity: 0.85 },
                        },
                        h('button', {
                          title: '重命名',
                          onClick: (e) => {
                            e.stopPropagation()
                            setDialog({ kind: 'rename', id: m.id, title: m.title, group: m.group || '' })
                          },
                          style: iconBtn,
                        }, h(Icon, { name: 'edit', size: 13, color: MUTED })),
                        h('button', {
                          title: '复制',
                          onClick: (e) => {
                            e.stopPropagation()
                            wrap('复制中…', () => copyMap(m.id))
                          },
                          style: iconBtn,
                        }, h(Icon, { name: 'copy', size: 13, color: MUTED })),
                        h('button', {
                          title: '删除',
                          onClick: (e) => {
                            e.stopPropagation()
                            setConfirm({ kind: 'delete', id: m.id, title: m.title })
                          },
                          style: iconBtn,
                        }, h(Icon, { name: 'trash', size: 13, color: MUTED })),
                      ),
                    ),
                  ),
                ),
              ),
            ),
      showTrash
        ? h(
            'div',
            { style: { marginTop: 20, borderTop: '1px solid ' + BORDER, paddingTop: 14 } },
            h('div', { style: { fontSize: 12, color: MUTED, marginBottom: 8 } }, '回收站（删除的导图在这里，可恢复）'),
            state.trash.length === 0
              ? h('div', { style: { color: MUTED, fontSize: 12 } }, '空的')
              : state.trash.map((t) =>
                  h(
                    'div',
                    { key: t.id, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', border: '1px solid ' + BORDER, borderRadius: 9, marginBottom: 6, background: PANEL } },
                    h('span', { style: { flex: '1 1 auto', fontSize: 12.5 } }, t.title || t.id),
                    h('span', { style: { color: MUTED, fontSize: 11 } }, fmt(t.deletedAt)),
                    h(ToolButton, { label: '恢复', onClick: () => wrap('恢复中…', () => restoreMap(t.id)) }),
                    h(ToolButton, { label: '彻底删除', danger: true, onClick: () => setConfirm({ kind: 'purge', id: t.id, title: t.title }) }),
                  ),
                ),
          )
        : null,
    ),
    busy ? h('div', { style: { position: 'fixed', right: 20, bottom: 20, background: PANEL, border: '1px solid ' + BORDER, borderRadius: 9, padding: '7px 12px', fontSize: 12, color: TEXT } }, busy) : null,

    dialog && dialog.kind === 'create'
      ? h(Modal, {
          title: '新建导图',
          onClose: () => setDialog(null),
          footer: [
            h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
            h(ToolButton, {
              key: 's',
              label: '创建',
              onClick: () => {
                const title = (dialog.title || '').trim() || '未命名导图'
                const group = (dialog.group || '').trim()
                setDialog(null)
                wrap('创建中…', async () => {
                  const res = await createMap(title, group)
                  onOpen(res.id)
                })
              },
            }),
          ],
        }, h('div', { style: { display: 'grid', gap: 10 } },
          h('label', { style: { fontSize: 12, color: MUTED } }, '标题'),
          h(TextField, { value: dialog.title, onChange: (v) => setDialog({ ...dialog, title: v }), placeholder: '例如：细胞的结构与功能', autoFocus: true }),
          h('label', { style: { fontSize: 12, color: MUTED } }, '分组（可留空）'),
          h(TextField, { value: dialog.group, onChange: (v) => setDialog({ ...dialog, group: v }), placeholder: '例如：高一生物' }),
        ))
      : null,

    dialog && dialog.kind === 'rename'
      ? h(Modal, {
          title: '重命名',
          onClose: () => setDialog(null),
          footer: [
            h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
            h(ToolButton, {
              key: 's',
              label: '保存',
              onClick: () => {
                const title = (dialog.title || '').trim() || '未命名导图'
                const group = (dialog.group || '').trim()
                setDialog(null)
                wrap('保存中…', () => renameMap(dialog.id, title, group))
              },
            }),
          ],
        }, h('div', { style: { display: 'grid', gap: 10 } },
          h('label', { style: { fontSize: 12, color: MUTED } }, '标题'),
          h(TextField, { name: 'title', value: dialog.title, onChange: (v) => setDialog({ ...dialog, title: v }), autoFocus: true }),
          h('label', { style: { fontSize: 12, color: MUTED } }, '分组'),
          h(TextField, { name: 'group', value: dialog.group, onChange: (v) => setDialog({ ...dialog, group: v }) }),
        ))
      : null,

    confirm
      ? h(Modal, {
          title: confirm.kind === 'delete' ? '删除导图' : '彻底删除',
          onClose: () => setConfirm(null),
          footer: [
            h(ToolButton, { key: 'c', label: '取消', onClick: () => setConfirm(null) }),
            h(ToolButton, {
              key: 'o',
              label: confirm.kind === 'delete' ? '放进回收站' : '永久删除',
              danger: true,
              onClick: () => {
                const target = confirm
                setConfirm(null)
                wrap('处理中…', () => (target.kind === 'delete' ? deleteMap(target.id) : purgeMap(target.id)))
              },
            }),
          ],
        }, h('div', { style: { fontSize: 13 } },
          confirm.kind === 'delete'
            ? '「' + (confirm.title || '') + '」会被放进回收站，可以恢复。'
            : '「' + (confirm.title || '') + '」会被永久删除，无法恢复。',
        ))
      : null,
  )
}

const iconBtn = {
  width: 24,
  height: 24,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: 'none',
  background: 'transparent',
  borderRadius: 6,
  cursor: 'pointer',
  padding: 0,
}

