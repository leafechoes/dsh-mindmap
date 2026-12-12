/** 预览入口：把真实组件挂到普通页面上，用于无头浏览器验收（不参与 DSH 运行时）。 */
const React = require('react')
const { createRoot } = require('react-dom/client')

import App, { readLast, writeLast } from '../client/App.js'

const h = React.createElement
const params = new URLSearchParams(window.location.search)
// ?map=<id> 相当于「上次打开的是这张图」；不传就沿用上次真实打开的那张
const seed = params.get('map')
if (seed) writeLast(seed)
if (params.get('reset') === '1') writeLast(null)

createRoot(document.getElementById('root')).render(h(App))
