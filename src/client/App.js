/** 插件主界面：图库 ↔ 编辑器，记住上次打开的图。真实入口与验收页共用这一个组件。 */
const React = require('react')
const h = React.createElement

import Library from './Library.js'
import Editor from './Editor.js'
import { listMaps } from './api.js'
import { collapseShellSidebar } from './shell.js'

const LAST = 'dsh-mindmap:last-open'

export function readLast() {
  try {
    return window.localStorage.getItem(LAST) || null
  } catch {
    return null
  }
}

export function writeLast(id) {
  try {
    if (id) window.localStorage.setItem(LAST, id)
    else window.localStorage.removeItem(LAST)
  } catch {
    /* localStorage 不可用就忽略 */
  }
}

export default function App() {
  const [openId, setOpenId] = React.useState(readLast)
  // 上次打开的图可能已经被删：先跟图库对一次，别让用户卡在一个 404 上
  const [ready, setReady] = React.useState(() => !readLast())

  // 手机/平板上打开这个面板时，顺手把外壳那条抽屉收起来（详见 shell.js）
  React.useEffect(() => {
    const timer = setTimeout(collapseShellSidebar, 0)
    return () => clearTimeout(timer)
  }, [])

  React.useEffect(() => {
    let alive = true
    listMaps()
      .then((data) => {
        if (!alive) return
        const maps = data && Array.isArray(data.maps) ? data.maps : []
        setOpenId((current) => {
          if (!current) return current
          return maps.some((m) => m && m.id === current) ? current : null
        })
        setReady(true)
      })
      .catch(() => {
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [])

  React.useEffect(() => {
    writeLast(openId)
  }, [openId])

  if (!ready) return null

  return openId
    ? h(Editor, {
        key: openId,
        id: openId,
        onBack: () => setOpenId(null),
        onMissing: () => setOpenId(null),
      })
    : h(Library, { onOpen: (id) => setOpenId(id) })
}
