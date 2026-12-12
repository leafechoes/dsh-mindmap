/** Client 入口：注册左上角第三位图标 + 中部主面板。 */
const React = require('react')
const h = React.createElement

import App from './App.js'
import { Icon } from './ui.js'
import { startEnv } from './env/index.js'
import { setHostContext } from './shell.js'

function PanelIcon({ size = 20, active }) {
  return h(Icon, { name: 'mindmap', size, color: active ? '#7aa2ff' : 'currentColor' })
}

module.exports = {
  inject: ['slots'],
  apply(ctx) {
    // 环境层（媒体查询 / 指针类型 / 外部接入适配器）在界面挂载前就起来，
    // 这样图库第一屏的布局判断也是准的。不新增硬依赖：没有 layout 服务也照常跑。
    startEnv()
    setHostContext(ctx)

    ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register({ name: 'sidebar.panellist', id: 'dsh-mindmap', order: 5, label: () => '思维导图' }, PanelIcon),
    )
    ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-mindmap' }, App))
  },
}
