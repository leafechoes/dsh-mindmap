/**
 * URL 参数适配器 —— 「零插件」型：谁装了都没有，只要链接带参数就生效。
 *
 * 认两个参数（前者优先）：
 *   ?mm-layout=mobile|desktop     mindmap 自己的
 *   ?dsh-layout=mobile|desktop    dsh-pocket 那套约定
 *
 * 为什么连 `dsh-layout` 也认：手机/平板用户把链接存下来、发给别人时，布局意图
 * 应该跟着链接走。装了 pocket 时它自己也会读同一个参数，两边结论一致；
 * 没装 pocket 时（直接用手机浏览器打开 DSH）这个参数照样能让用户拿到想要的布局。
 *
 * priority 100 > pocket 的 10：URL 是用户显式选择，必须压过任何自动判断。
 */

const PARAMS = ['mm-layout', 'dsh-layout']

/**
 * @param {Window|Object} win
 */
export function createUrlHintAdapter(win) {
  const read = () => {
    if (!win || !win.location) return null
    let search = ''
    try {
      search = String(win.location.search || '')
    } catch {
      return null
    }
    if (!search) return null
    let params = null
    try {
      params = new win.URLSearchParams(search)
    } catch {
      params = null
    }
    for (const key of PARAMS) {
      const value = params ? params.get(key) : null
      if (value === 'mobile' || value === 'desktop') return { layout: value, key }
    }
    return null
  }

  return {
    id: 'url-layout-hint',
    name: 'URL 布局参数',
    contract: 1,
    priority: 100,
    capabilities: ['layout-override'],

    detect() {
      return read() !== null
    },

    readEnv() {
      const hit = read()
      return hit ? { layout: hit.layout } : {}
    },
  }
}
