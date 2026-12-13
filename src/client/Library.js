/**
 * 导图库：文件夹（可嵌套）、搜索、排序、两种视图、拖拽移动、回收站、更新码标。
 *
 * 这一版把图库从「一列卡片 + 字符串分组」换成文件管理器式布局：
 *   · 左栏：新建导图、导航（全部 / 待复习 / 回收站）、文件夹树（可展开、可拖拽、可嵌套）；
 *   · 右栏：面包屑 + 标题 + 工具条（搜索 / 排序 / 视图）+ 当前文件夹的子文件夹与导图；
 *   · 窄屏（手机 / 窄面板）：左栏收进底部抽屉，其余照常。
 *
 * 文件夹存在宿主的 `index.json`（v2 `folders`）：`map.group` 那个 40 字字符串还在写，
 * 但界面只读 `folderId`。删除文件夹 = 解散（图和子文件夹上移，不删图）。
 */
const React = require('react')
const h = React.createElement

import {
  listMaps,
  createMap,
  renameMap,
  copyMap,
  deleteMap,
  restoreMap,
  purgeMap,
  createFolder,
  renameFolder,
  deleteFolder,
  moveFolder,
  moveMap,
} from './api.js'
import { Icon, ToolButton, Modal, TextField, Sheet } from './ui.js'
import { nativeSurface } from './theme.js'
import { useEnv } from './env/index.js'
import UpdateBadge from './Update.js'

const BG = '#0e0f13'
const PANEL = '#15161c'
const BORDER = 'rgba(127,127,140,.24)'
const TEXT = '#e8e9ee'
const MUTED = '#8b90a0'
const ACCENT = '#7aa2ff'
const MENU = nativeSurface(PANEL)

const VIEW_KEY = 'dsh-mindmap:library-view'
const SORT_KEY = 'dsh-mindmap:library-sort'
const COLLAPSE_KEY = 'dsh-mindmap:library-collapsed'

/** 文件夹配色：按 colorIdx 取，同一个文件夹在侧栏、色条、图标里永远是同一色。 */
const FOLDER_COLORS = [
  { fg: '#93b3ff', bg: 'rgba(122,162,255,.16)' },
  { fg: '#78dcb8', bg: 'rgba(57,198,160,.16)' },
  { fg: '#f0c471', bg: 'rgba(240,168,60,.16)' },
  { fg: '#eb9bc4', bg: 'rgba(228,107,176,.16)' },
  { fg: '#bda4ff', bg: 'rgba(176,124,255,.16)' },
  { fg: '#8ad2ee', bg: 'rgba(79,195,247,.16)' },
  { fg: '#ff9d88', bg: 'rgba(240,101,101,.16)' },
  { fg: '#b4bccd', bg: 'rgba(154,161,173,.16)' },
]

function folderColor(idx) {
  return FOLDER_COLORS[Math.abs(Number(idx) || 0) % FOLDER_COLORS.length]
}

/* ------------------------------------------------------------------ 样式 */

const LIB_CSS = `
.mml{--acc:#7aa2ff;--mut:#8b90a0;--bor:rgba(127,127,140,.22);position:relative;display:flex;height:100%;overflow:hidden;background:${BG};color:${TEXT};font:13px/1.6 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
.mml *,.mml *::before,.mml *::after{box-sizing:border-box}
.mml button{font:inherit;color:inherit}
.mml-side::-webkit-scrollbar,.mml-tree::-webkit-scrollbar,.mml-body::-webkit-scrollbar{width:9px;height:9px}
.mml-tree::-webkit-scrollbar-thumb,.mml-body::-webkit-scrollbar-thumb{background:rgba(127,127,140,.3);border-radius:6px;border:2px solid transparent;background-clip:content-box}
.mml-tree::-webkit-scrollbar-thumb:hover,.mml-body::-webkit-scrollbar-thumb:hover{background:rgba(127,127,140,.52);background-clip:content-box}
.mml-tree::-webkit-scrollbar-track,.mml-body::-webkit-scrollbar-track{background:transparent}
/* 左栏 */
.mml-side{flex:0 0 246px;width:246px;display:flex;flex-direction:column;min-height:0;padding:14px 10px 10px;background:linear-gradient(180deg,#0b0c11,#090a0e);border-right:1px solid rgba(255,255,255,.05)}
.mml-brand{display:flex;align-items:center;gap:9px;padding:1px 6px 13px}
.mml-logo{width:31px;height:31px;border-radius:10px;display:grid;place-items:center;color:#c3d5ff;border:1px solid rgba(122,162,255,.32);background:linear-gradient(150deg,rgba(122,162,255,.28),rgba(122,162,255,.05));box-shadow:0 3px 12px -5px rgba(122,162,255,.6)}
.mml-brand-t{font-size:13.5px;font-weight:650;letter-spacing:.3px;line-height:1.3}
.mml-brand-s{font-size:11px;color:var(--mut);margin-top:1px;font-variant-numeric:tabular-nums}
.mml-new{display:flex;align-items:center;justify-content:center;gap:7px;height:34px;margin:0 2px 13px;border-radius:9px;border:1px solid rgba(122,162,255,.5);background:linear-gradient(180deg,rgba(122,162,255,.24),rgba(122,162,255,.11));color:#dbe6ff;font-size:12.5px;font-weight:600;cursor:pointer;transition:background .14s,box-shadow .14s,transform .14s}
.mml-new:hover{background:linear-gradient(180deg,rgba(122,162,255,.34),rgba(122,162,255,.17));box-shadow:0 10px 24px -14px rgba(122,162,255,1)}
.mml-new:active{transform:translateY(1px)}
.mml-nav{display:flex;flex-direction:column;gap:2px}
.mml-item{display:flex;align-items:center;gap:8px;height:30px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:#aeb4c2;cursor:pointer;text-align:left;font-size:12.5px;transition:background .12s,color .12s;width:100%}
.mml-item:hover{background:rgba(255,255,255,.05);color:${TEXT}}
.mml-item.is-on{background:rgba(122,162,255,.14);color:#d8e3ff}
.mml-item.is-on .mml-ic{color:#a3c0ff}
.mml-item.is-drop{background:rgba(122,162,255,.24);box-shadow:inset 0 0 0 1px rgba(122,162,255,.65)}
.mml-ic{display:inline-flex;color:#7f8697;flex:0 0 auto;transition:color .12s}
.mml-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mml-n{font-size:11px;color:var(--mut);font-variant-numeric:tabular-nums;flex:0 0 auto}
.mml-item.is-on .mml-n{color:#a9bdf0}
.mml-sec{display:flex;align-items:center;gap:6px;padding:15px 8px 5px;font-size:10.5px;letter-spacing:1.1px;color:#6f7585}
.mml-sec .mml-add{margin-left:auto;width:20px;height:20px;border-radius:6px;border:0;background:transparent;color:#8a90a0;cursor:pointer;display:grid;place-items:center;opacity:.6;transition:opacity .12s,background .12s}
.mml-sec:hover .mml-add{opacity:1}
.mml-sec .mml-add:hover{background:rgba(255,255,255,.09);color:#cdd3e0}
.mml-tree{flex:1 1 auto;min-height:0;overflow:auto;padding-bottom:10px;scrollbar-width:thin}
.mml-f{position:relative;display:flex;align-items:center;gap:5px;height:29px;padding:0 5px 0 4px;border-radius:7px;cursor:pointer;color:#aeb4c2;font-size:12.5px;transition:background .12s,color .12s;user-select:none}
.mml-f:hover{background:rgba(255,255,255,.05);color:${TEXT}}
.mml-f.is-on{background:rgba(122,162,255,.14);color:#d8e3ff}
.mml-f.is-drop{background:rgba(122,162,255,.26);box-shadow:inset 0 0 0 1px rgba(122,162,255,.7)}
.mml-cv{width:15px;height:15px;flex:0 0 auto;display:grid;place-items:center;border:0;border-radius:4px;background:transparent;color:#6f7585;cursor:pointer;padding:0}
.mml-cv:hover{background:rgba(255,255,255,.1);color:#cdd3e0}
.mml-fic{display:inline-flex;flex:0 0 auto;margin-left:1px}
.mml-fmore{margin-left:auto;width:19px;height:19px;flex:0 0 auto;display:grid;place-items:center;border:0;border-radius:5px;background:transparent;color:#7f8697;cursor:pointer;opacity:0;transition:opacity .12s,background .12s}
.mml-f:hover .mml-fmore{opacity:1}
.mml-fmore:hover{background:rgba(255,255,255,.12);color:#e2e7f2}
.mml-sidetip{padding:8px 9px 2px;color:#666c7c;font-size:11px;line-height:1.7}
/* 右栏 */
.mml-main{position:relative;flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;background:radial-gradient(920px 340px at 10% -10%,rgba(122,162,255,.10),transparent 70%),radial-gradient(720px 300px at 94% -14%,rgba(176,124,255,.075),transparent 72%),${BG}}
.mml-top{flex:0 0 auto;padding:15px 24px 12px;border-bottom:1px solid rgba(255,255,255,.055)}
.mml-crumbs{display:flex;align-items:center;flex-wrap:wrap;gap:3px;min-height:18px;font-size:11.5px;color:#7f8697}
.mml-crumb{border:0;background:none;padding:0 2px;border-radius:4px;color:inherit;font-size:inherit;cursor:pointer;transition:color .12s}
.mml-crumb:hover{color:#c9d2e2}
.mml-sep{color:#565c6b;padding:0 1px}
.mml-h1{display:flex;align-items:baseline;gap:9px;margin:3px 0 0;font-size:19px;font-weight:680;letter-spacing:.2px;line-height:1.35}
.mml-h1 .mml-dot{width:7px;height:7px;border-radius:3px;flex:0 0 auto;transform:translateY(-3px)}
.mml-h1 .mml-h{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mml-h1 .mml-cnt{font-size:12px;font-weight:500;color:#7f8697;font-variant-numeric:tabular-nums;flex:0 0 auto}
.mml-h1 .mml-sp{flex:1 1 auto}
.mml-tools{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:11px}
.mml-search{display:flex;align-items:center;gap:7px;height:31px;padding:0 10px;flex:1 1 200px;max-width:336px;min-width:0;border:1px solid rgba(127,127,140,.26);border-radius:8px;background:rgba(0,0,0,.28);transition:border-color .14s,box-shadow .14s}
.mml-search:focus-within{border-color:rgba(122,162,255,.62);box-shadow:0 0 0 3px rgba(122,162,255,.14)}
.mml-search input{flex:1 1 auto;min-width:0;border:0;outline:0;background:transparent;color:${TEXT};font-size:12.5px}
.mml-search input::placeholder{color:#6f7585}
.mml-search .mml-clear{width:18px;height:18px;flex:0 0 auto;display:grid;place-items:center;border:0;border-radius:5px;background:rgba(127,127,140,.18);color:#9aa1b0;cursor:pointer;padding:0}
.mml-search .mml-clear:hover{background:rgba(127,127,140,.3);color:#e2e7f2}
.mml-seg{display:flex;height:31px;border:1px solid rgba(127,127,140,.26);border-radius:8px;overflow:hidden;flex:0 0 auto}
.mml-seg button{width:31px;border:0;background:transparent;color:#8b90a0;cursor:pointer;display:grid;place-items:center;padding:0;transition:background .12s,color .12s}
.mml-seg button:hover{background:rgba(255,255,255,.06);color:#d5dae5}
.mml-seg button.is-on{background:rgba(122,162,255,.2);color:#cfe0ff}
.mml-body{flex:1 1 auto;min-height:0;overflow:auto;padding:16px 24px 52px;scrollbar-width:thin}
.mml-inner{max-width:1180px;margin:0 auto}
/* 文件夹块 */
.mml-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(196px,1fr));gap:9px;margin-bottom:20px}
.mml-tile{display:flex;align-items:center;gap:9px;padding:9px 10px;border:1px solid rgba(255,255,255,.065);border-radius:11px;background:rgba(255,255,255,.028);color:inherit;cursor:pointer;text-align:left;transition:transform .14s,border-color .14s,background .14s;min-width:0}
.mml-tile:hover{transform:translateY(-1px);border-color:rgba(122,162,255,.38);background:rgba(122,162,255,.07)}
.mml-tile.is-drop{border-color:rgba(122,162,255,.85);background:rgba(122,162,255,.16);box-shadow:0 0 0 3px rgba(122,162,255,.14)}
.mml-tile-i{width:29px;height:29px;flex:0 0 auto;border-radius:9px;display:grid;place-items:center}
.mml-tile-t{min-width:0;display:flex;flex-direction:column;gap:0}
.mml-tile-name{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.4}
.mml-tile-c{font-size:11px;color:var(--mut);font-variant-numeric:tabular-nums}
.mml-sechead{display:flex;align-items:center;gap:8px;margin:0 0 9px;font-size:11.5px;color:#7f8697;letter-spacing:.4px}
.mml-sechead .mml-line{flex:1 1 auto;height:1px;background:linear-gradient(90deg,rgba(127,127,140,.22),transparent)}
/* 导图卡片 */
.mml-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(262px,1fr));gap:11px}
.mml-grid.is-list{grid-template-columns:1fr;gap:6px}
.mml-card{position:relative;overflow:hidden;padding:12px 14px 11px 16px;border:1px solid rgba(255,255,255,.075);border-radius:13px;background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.017));cursor:pointer;outline:none;transition:transform .15s,border-color .15s,box-shadow .15s,background .15s}
.mml-card:hover{transform:translateY(-2px);border-color:rgba(122,162,255,.42);background:linear-gradient(180deg,rgba(122,162,255,.075),rgba(255,255,255,.02));box-shadow:0 16px 34px -20px rgba(0,0,0,.95),0 0 0 1px rgba(122,162,255,.1)}
.mml-card:focus-visible{border-color:rgba(122,162,255,.72);box-shadow:0 0 0 3px rgba(122,162,255,.22)}
.mml-card.is-drop{border-color:rgba(122,162,255,.8);background:rgba(122,162,255,.12)}
.mml-spine{position:absolute;left:0;top:11px;bottom:11px;width:2.5px;border-radius:0 3px 3px 0;background:var(--spine,#7aa2ff);opacity:.9;transition:width .15s}
.mml-card:hover .mml-spine{width:3.5px}
.mml-ct{font-size:14px;font-weight:600;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;padding-right:2px}
.mml-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:7px;color:var(--mut);font-size:11.5px}
.mml-meta .mml-gap{opacity:.5}
.mml-chip{display:inline-flex;align-items:center;gap:4px;max-width:150px;padding:0 6px;border-radius:999px;border:1px solid rgba(127,127,140,.24);font-size:10.5px;line-height:17px;color:#9aa1b0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mml-due{margin-left:auto;display:inline-flex;align-items:center;gap:4px;color:#e8c07a;font-size:11px}
.mml-bar{display:flex;height:3px;margin-top:9px;border-radius:2px;overflow:hidden;background:rgba(127,127,140,.18)}
.mml-acts{position:absolute;right:7px;top:7px;display:flex;gap:1px;padding:1px;border-radius:7px;background:linear-gradient(180deg,rgba(21,22,28,.97),rgba(21,22,28,.88));opacity:0;transition:opacity .13s}
.mml-card:hover .mml-acts,.mml-card:focus-within .mml-acts{opacity:1}
.mml-ab{width:24px;height:24px;display:grid;place-items:center;border:0;border-radius:6px;background:transparent;color:#9aa1b0;cursor:pointer;padding:0;transition:background .12s,color .12s}
.mml-ab:hover{background:rgba(255,255,255,.1);color:#e8ebf3}
.mml-ab.is-danger:hover{background:rgba(240,101,101,.16);color:#ff9a94}
.mml-card.is-list{padding:9px 132px 9px 15px;border-radius:10px}
.mml-card.is-list .mml-ct{font-size:13.5px;-webkit-line-clamp:1;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mml-card.is-list .mml-meta{margin-top:3px}
.mml-card.is-list .mml-bar{margin-top:5px;height:2px}
.mml-card.is-list .mml-acts{top:50%;transform:translateY(-50%);opacity:0}
.mml-card.is-list:hover .mml-acts{opacity:1}
/* 空态 / 骨架 / 回收站 */
.mml-empty{padding:54px 20px 60px;border:1px dashed rgba(127,127,140,.26);border-radius:16px;text-align:center;background:linear-gradient(180deg,rgba(255,255,255,.018),transparent)}
.mml-empty-i{width:52px;height:52px;margin:0 auto 12px;border-radius:15px;display:grid;place-items:center;background:rgba(122,162,255,.1);border:1px solid rgba(122,162,255,.24)}
.mml-empty-t{font-size:14.5px;font-weight:600;color:${TEXT}}
.mml-empty-s{margin-top:4px;font-size:12px;color:var(--mut)}
.mml-empty-a{margin-top:14px;display:flex;justify-content:center;gap:8px;flex-wrap:wrap}
.mml-skel{height:86px;border-radius:13px;border:1px solid rgba(255,255,255,.055);background:linear-gradient(180deg,rgba(255,255,255,.045),rgba(255,255,255,.012));animation:mml-pulse 1.5s ease-in-out infinite}
.mml-skel:nth-child(2n){animation-delay:.18s}
.mml-skel:nth-child(3n){animation-delay:.34s}
@keyframes mml-pulse{0%,100%{opacity:.45}50%{opacity:.85}}
.mml-trash{display:flex;align-items:center;gap:10px;padding:9px 12px;margin-bottom:6px;border:1px solid rgba(255,255,255,.065);border-radius:10px;background:rgba(255,255,255,.028)}
.mml-trash .mml-tn{flex:1 1 auto;min-width:0;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mml-trash .mml-td{color:var(--mut);font-size:11px;flex:0 0 auto}
.mml-err{margin-bottom:12px;padding:9px 12px;border-radius:9px;border:1px solid rgba(240,101,101,.36);background:rgba(240,101,101,.1);color:#ff9a94;font-size:12px}
/* 弹出菜单 / 移动选择 */
.mml-menu{position:fixed;z-index:90;min-width:172px;padding:5px;display:flex;flex-direction:column;gap:1px;border:1px solid rgba(127,127,140,.3);border-radius:10px;background:rgba(23,24,29,.985);box-shadow:0 20px 48px -18px rgba(0,0,0,.95);font:12.5px/1.5 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:${TEXT}}
.mml-mi{display:flex;align-items:center;gap:8px;height:29px;padding:0 9px;border:0;border-radius:7px;background:transparent;color:#cfd4e0;font-size:12.5px;cursor:pointer;text-align:left}
.mml-mi:hover{background:rgba(122,162,255,.17);color:#e7edff}
.mml-mi.is-danger{color:#f08a84}
.mml-mi.is-danger:hover{background:rgba(240,101,101,.15)}
.mml-msep{height:1px;margin:4px 6px;background:rgba(127,127,140,.2)}
.mml-picker{display:flex;flex-direction:column;gap:2px;max-height:min(52vh,380px);overflow:auto;padding:2px}
.mml-pick{display:flex;align-items:center;gap:8px;height:32px;padding:0 9px;border:1px solid transparent;border-radius:8px;background:transparent;color:#c7cdda;font-size:12.5px;cursor:pointer;text-align:left;width:100%}
.mml-pick:hover{background:rgba(255,255,255,.055);color:${TEXT}}
.mml-pick.is-on{border-color:rgba(122,162,255,.5);background:rgba(122,162,255,.15);color:#dde7ff}
.mml-pick .mml-pn{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mml-pick .mml-pc{font-size:11px;color:var(--mut)}
.mml-lb{font-size:12px;color:var(--mut)}
.mml-form{display:grid;gap:9px}
.mml-hint{font-size:11.5px;color:#7f8697;line-height:1.6}
/* 悬浮提示 */
.mml-toast{position:fixed;right:18px;bottom:18px;z-index:95;max-width:min(420px,80vw);padding:8px 13px;border-radius:9px;border:1px solid rgba(127,127,140,.32);background:rgba(23,24,29,.97);color:${TEXT};font-size:12.5px;box-shadow:0 16px 40px -18px rgba(0,0,0,.95)}
.mml-toast.is-err{border-color:rgba(240,101,101,.42);color:#ffa8a2}
.mml-busy{position:fixed;right:18px;bottom:18px;z-index:94;display:flex;align-items:center;gap:8px;padding:8px 13px;border-radius:9px;border:1px solid rgba(127,127,140,.32);background:rgba(23,24,29,.97);color:${TEXT};font-size:12.5px;box-shadow:0 16px 40px -18px rgba(0,0,0,.95)}
.mml-spin{width:12px;height:12px;border-radius:50%;border:2px solid rgba(122,162,255,.28);border-top-color:#7aa2ff;animation:mml-spin .7s linear infinite}
@keyframes mml-spin{to{transform:rotate(360deg)}}
/* 窄屏 */
.mml.is-compact .mml-top{padding:12px 13px 10px}
.mml.is-compact .mml-h1{font-size:17px}
.mml.is-compact .mml-body{padding:13px 13px 90px}
.mml.is-compact .mml-tools{gap:6px}
.mml.is-compact .mml-search{max-width:none;height:38px;flex:1 1 100%}
.mml.is-compact .mml-search input{font-size:16px}
.mml.is-compact .mml-seg,.mml.is-compact .mml-seg button{height:38px}
.mml.is-compact .mml-seg button{width:40px}
.mml.is-compact .mml-grid{grid-template-columns:1fr}
.mml.is-compact .mml-tiles{grid-template-columns:1fr 1fr;gap:7px}
.mml.is-compact .mml-tile{padding:8px}
.mml.is-compact .mml-acts{opacity:1}
.mml.is-compact .mml-ab{width:34px;height:34px}
.mml.is-compact .mml-card{padding:12px 14px 11px 16px}
.mml.is-compact .mml-card.is-list{padding-right:154px}
`

let cssReady = false
function ensureLibraryCss() {
  if (cssReady || typeof document === 'undefined') return
  if (document.querySelector('style[data-dsh-mindmap="library"]')) {
    cssReady = true
    return
  }
  const style = document.createElement('style')
  style.setAttribute('data-dsh-mindmap', 'library')
  style.textContent = LIB_CSS
  ;(document.head || document.documentElement).appendChild(style)
  cssReady = true
}

// 模块加载时就挂上：图库第一次打开不应该有一帧「没样式」的闪烁
if (typeof document !== 'undefined') ensureLibraryCss()

/* ------------------------------------------------------------------ 小工具 */

function fmt(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const diff = (Date.now() - d.getTime()) / 1000
  if (diff < 60) return '刚刚'
  if (diff < 3600) return Math.max(1, Math.floor(diff / 60)) + ' 分钟前'
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前'
  if (diff < 86400 * 7) return Math.floor(diff / 86400) + ' 天前'
  return d.toLocaleDateString()
}

function readStored(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key)
    return raw === null ? fallback : JSON.parse(raw)
  } catch {
    return fallback
  }
}

function storeValue(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* localStorage 不可用就算了，不值得为它报错 */
  }
}

/** 文件夹路径（从根到它自己）。异常数据不会让它死循环。 */
function pathOf(folderById, folderId) {
  const out = []
  let cursor = folderById.get(folderId)
  let hops = 0
  while (cursor && hops < 64) {
    out.unshift(cursor)
    cursor = cursor.parentId ? folderById.get(cursor.parentId) : null
    hops += 1
  }
  return out
}

function isInside(folderById, candidateId, parentId) {
  let cursor = folderById.get(candidateId)
  let hops = 0
  while (cursor && hops < 64) {
    if (cursor.id === parentId) return true
    cursor = cursor.parentId ? folderById.get(cursor.parentId) : null
    hops += 1
  }
  return false
}

/* ------------------------------------------------------------------ 组件 */

function NavItem({ icon, label, count, active, drop, onClick, dragProps }) {
  const props = dragProps || {}
  return h(
    'button',
    {
      type: 'button',
      className: 'mml-item' + (active ? ' is-on' : '') + (drop ? ' is-drop' : ''),
      onClick,
      title: label,
      ...props,
    },
    icon ? h('span', { className: 'mml-ic' }, h(Icon, { name: icon, size: 15 })) : h('span', { className: 'mml-ic', style: { width: 15 } }),
    h('span', { className: 'mml-name' }, label),
    count ? h('span', { className: 'mml-n' }, count) : null,
  )
}

function FolderRow({ folder, depth, hasKids, open, active, count, drop, onToggle, onSelect, onMenu, dragProps }) {
  const tone = folderColor(folder.colorIdx)
  return h(
    'div',
    {
      className: 'mml-f' + (active ? ' is-on' : '') + (drop ? ' is-drop' : ''),
      style: { paddingLeft: 4 + depth * 13 },
      'data-folder-id': folder.id,
      draggable: true,
      onClick: onSelect,
      title: folder.name,
      ...(dragProps || {}),
    },
    hasKids
      ? h(
          'button',
          {
            type: 'button',
            className: 'mml-cv',
            tabIndex: -1,
            title: open ? '收起' : '展开',
            onClick: (e) => {
              e.stopPropagation()
              onToggle()
            },
          },
          h(Icon, { name: open ? 'chevDown' : 'chevRight', size: 12 }),
        )
      : h('span', { className: 'mml-cv' }),
    h('span', { className: 'mml-fic', style: { color: tone.fg } }, h(Icon, { name: open && hasKids ? 'folderOpen' : 'folder', size: 14 })),
    h('span', { className: 'mml-name' }, folder.name),
    count ? h('span', { className: 'mml-n' }, count) : null,
    h(
      'button',
      {
        type: 'button',
        className: 'mml-fmore',
        title: '文件夹操作',
        onClick: (e) => {
          e.stopPropagation()
          onMenu(e.currentTarget, folder)
        },
      },
      h(Icon, { name: 'more', size: 13 }),
    ),
  )
}

/** 侧栏文件夹树的一支：自己 + 展开时的子孙。 */
function FolderBranch(props) {
  const { folder, depth, childrenOf, collapsed, countOf, activeId, drop, onToggle, onSelect, onMenu, makeDrag, dropHandlers } = props
  const kids = childrenOf.get(folder.id) || []
  const open = !collapsed.has(folder.id)
  // 拖拽两端都挂在同一行上：开始拖它 / 接住别的导图或文件夹
  const dragProps = { ...makeDrag({ kind: 'folder', id: folder.id }), ...dropHandlers(folder.id) }
  return h(
    React.Fragment,
    null,
    h(FolderRow, {
      folder,
      depth,
      hasKids: kids.length > 0,
      open,
      active: activeId === folder.id,
      count: countOf.get(folder.id) || 0,
      drop: drop === 'f:' + folder.id,
      onToggle: () => onToggle(folder.id),
      onSelect: () => onSelect(folder.id),
      onMenu,
      dragProps,
    }),
    kids.length && open
      ? kids.map((child) => h(FolderBranch, { ...props, key: child.id, folder: child, depth: depth + 1 }))
      : null,
  )
}

function FolderTile({ folder, count, drop, onSelect, dragProps }) {
  const tone = folderColor(folder.colorIdx)
  return h(
    'button',
    {
      type: 'button',
      className: 'mml-tile' + (drop ? ' is-drop' : ''),
      onClick: onSelect,
      title: folder.name,
      draggable: true,
      ...(dragProps || {}),
    },
    h('span', { className: 'mml-tile-i', style: { background: tone.bg, color: tone.fg } }, h(Icon, { name: 'folder', size: 15 })),
    h(
      'span',
      { className: 'mml-tile-t' },
      h('span', { className: 'mml-tile-name' }, folder.name),
      h('span', { className: 'mml-tile-c' }, (count || 0) + ' 张导图'),
    ),
  )
}

function MapCard({ map, view, spine, folderLabel, onOpen, onRename, onCopy, onDelete, onMove, dragProps, onDropBlock }) {
  const stats = map.stats || null
  const tracked = stats ? (stats.mastered || 0) + (stats.review || 0) + (stats.doubt || 0) : 0
  const stop = (fn) => (e) => {
    e.stopPropagation()
    fn()
  }
  return h(
    'article',
    {
      'data-map-id': map.id,
      'data-folder-id': map.folderId || '',
      className: 'mml-card' + (view === 'list' ? ' is-list' : ''),
      role: 'button',
      tabIndex: 0,
      style: { '--spine': spine },
      onClick: () => onOpen(map.id),
      onKeyDown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen(map.id)
        }
      },
      draggable: true,
      // 卡片本身不是投放目标：接住 drop 只为挡掉浏览器默认行为（把拖起来的文字当链接打开）
      onDragOver: (e) => e.preventDefault(),
      onDrop: (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (onDropBlock) onDropBlock()
      },
      ...(dragProps || {}),
    },
    h('span', { className: 'mml-spine' }),
    h(
      'div',
      { className: 'mml-ct' },
      map.title || '未命名导图',
    ),
    h(
      'div',
      { className: 'mml-meta' },
      h('span', null, (map.cardCount || 0) + ' 张卡'),
      h('span', { className: 'mml-gap' }, '·'),
      h('span', null, fmt(map.updatedAt)),
      folderLabel
        ? h('span', { className: 'mml-chip', title: folderLabel }, h(Icon, { name: 'folder', size: 10 }), folderLabel)
        : null,
      stats && stats.due > 0 ? h('span', { className: 'mml-due' }, '待复习 ' + stats.due) : null,
    ),
    tracked > 0
      ? h(
          'div',
          {
            className: 'mml-bar',
            title: '已会 ' + (stats.mastered || 0) + ' · 待复习 ' + (stats.review || 0) + ' · 有疑问 ' + (stats.doubt || 0) + ' / 共 ' + (stats.total || tracked),
          },
          stats.mastered ? h('span', { style: { width: (stats.mastered / (stats.total || tracked)) * 100 + '%', background: '#4bbf7a' } }) : null,
          stats.review ? h('span', { style: { width: (stats.review / (stats.total || tracked)) * 100 + '%', background: '#e0a33a' } }) : null,
          stats.doubt ? h('span', { style: { width: (stats.doubt / (stats.total || tracked)) * 100 + '%', background: '#e06a6a' } }) : null,
        )
      : null,
    h(
      'div',
      { className: 'mml-acts' },
      h('button', { type: 'button', className: 'mml-ab', title: '移动到文件夹', onClick: stop(() => onMove(map)) }, h(Icon, { name: 'moveTo', size: 13 })),
      h('button', { type: 'button', className: 'mml-ab', title: '重命名', onClick: stop(() => onRename(map)) }, h(Icon, { name: 'edit', size: 13 })),
      h('button', { type: 'button', className: 'mml-ab', title: '复制', onClick: stop(() => onCopy(map)) }, h(Icon, { name: 'copy', size: 13 })),
      h('button', { type: 'button', className: 'mml-ab is-danger', title: '删除', onClick: stop(() => onDelete(map)) }, h(Icon, { name: 'trash', size: 13 })),
    ),
  )
}

function Menu({ x, y, items, onClose }) {
  const ref = React.useRef(null)
  const [pos, setPos] = React.useState({ left: x, top: y })
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))
    const top = y + rect.height > window.innerHeight - 8 ? Math.max(8, y - rect.height - 30) : y
    setPos({ left, top })
  }, [x, y])
  React.useEffect(() => {
    const onDown = (e) => {
      const target = e.target
      if (target && target.closest && target.closest('[data-mml-menu]')) return
      onClose()
    }
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return h(
    'div',
    { ref, 'data-mml-menu': '1', className: 'mml-menu', style: { left: pos.left, top: pos.top } },
    items
      .filter(Boolean)
      .map((item, index) =>
        item.sep
          ? h('div', { key: 'sep' + index, className: 'mml-msep' })
          : h(
              'button',
              {
                key: item.key || index,
                type: 'button',
                className: 'mml-mi' + (item.danger ? ' is-danger' : ''),
                onClick: () => {
                  onClose()
                  item.run()
                },
              },
              item.icon ? h(Icon, { name: item.icon, size: 13 }) : null,
              h('span', null, item.label),
            ),
      ),
  )
}

function EmptyState({ icon, tone, title, hint, actions }) {
  return h(
    'div',
    { className: 'mml-empty' },
    h('div', { className: 'mml-empty-i', style: tone ? { background: tone.bg, borderColor: 'transparent', color: tone.fg } : null }, h(Icon, { name: icon, size: 25, color: tone ? tone.fg : ACCENT })),
    h('div', { className: 'mml-empty-t' }, title),
    hint ? h('div', { className: 'mml-empty-s' }, hint) : null,
    actions && actions.length ? h('div', { className: 'mml-empty-a' }, actions) : null,
  )
}

/* ------------------------------------------------------------------ 主组件 */

export default function Library({ onOpen }) {
  const env = useEnv()
  const compact = env.compact

  const [state, setState] = React.useState({ loading: true, maps: [], folders: [], trash: [], error: '' })
  const [query, setQuery] = React.useState('')
  const [sort, setSort] = React.useState(() => readStored(SORT_KEY, 'updated'))
  const [view, setView] = React.useState(() => readStored(VIEW_KEY, 'grid'))
  // scope.kind: all | unfiled | due | trash | folder
  const [scope, setScope] = React.useState({ kind: 'all', id: '' })
  const [collapsed, setCollapsed] = React.useState(() => new Set(readStored(COLLAPSE_KEY, [])))
  const [dialog, setDialog] = React.useState(null)
  const [confirm, setConfirm] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [toast, setToast] = React.useState(null)
  const [drop, setDrop] = React.useState('')
  const [menu, setMenu] = React.useState(null)
  const [drawer, setDrawer] = React.useState(false)
  const [width, setWidth] = React.useState(0)

  const rootRef = React.useRef(null)
  const searchRef = React.useRef(null)
  const dragRef = React.useRef(null)
  const mounted = React.useRef(true)

  React.useEffect(() => {
    mounted.current = true
    ensureLibraryCss()
    return () => {
      mounted.current = false
    }
  }, [])

  const wide = !compact && (width === 0 || width >= 700)

  /* 宽度：面板可能被拖窄，只看 env.compact 不够 */
  React.useEffect(() => {
    const el = rootRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver((entries) => {
      const next = entries[0] && entries[0].contentRect ? entries[0].contentRect.width : 0
      setWidth((prev) => (Math.abs(prev - next) < 2 ? prev : next))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  React.useEffect(() => {
    storeValue(VIEW_KEY, view)
  }, [view])
  React.useEffect(() => {
    storeValue(SORT_KEY, sort)
  }, [sort])
  React.useEffect(() => {
    storeValue(COLLAPSE_KEY, [...collapsed])
  }, [collapsed])

  const refresh = React.useCallback(async () => {
    if (!mounted.current) return null
    setState((s) => ({ ...s, loading: true }))
    try {
      const data = await listMaps()
      if (!mounted.current) return null
      setState({ loading: false, maps: data.maps || [], folders: data.folders || [], trash: data.trash || [], error: '' })
      return data
    } catch (e) {
      if (!mounted.current) return null
      setState({ loading: false, maps: [], folders: [], trash: [], error: String(e.message || e) })
      return null
    }
  }, [])

  React.useEffect(() => {
    refresh()
  }, [refresh])

  React.useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 3800)
    return () => clearTimeout(timer)
  }, [toast])

  /** 所有写操作都过这里：统一 busy、统一刷新、统一报错（不再用 window.alert）。 */
  const wrap = React.useCallback(
    async (label, fn) => {
      setBusy(label)
      try {
        const result = await fn()
        await refresh()
        return result
      } catch (e) {
        const raw = String(e.message || e)
        // 最常见的一种：界面已经更新、宿主还是旧版（插件没重载）→ 直接说清楚，别让人对着「未知接口」猜
        const text = raw.includes('未知接口') ? '宿主还没重载：这次改的文件夹接口要重载插件后才生效（' + raw + '）' : raw
        setToast({ text, error: true })
        return null
      } finally {
        if (mounted.current) setBusy('')
      }
    },
    [refresh],
  )

  // 当前所在的文件夹被删掉了（不在这次快照里、上次快照里还有）→ 退回全部。
  // 只认「上一份快照里还在」的消失，避免刚建好、还没刷新完的文件夹被误判成悬空。
  const knownFolders = React.useRef(new Set())
  React.useEffect(() => {
    const ids = new Set(state.folders.map((folder) => folder.id))
    const before = knownFolders.current
    knownFolders.current = ids
    if (state.loading) return
    if (scope.kind === 'folder' && !ids.has(scope.id) && before.has(scope.id)) setScope({ kind: 'all', id: '' })
  }, [state.folders, state.loading, scope])

  /* 键盘：/ 聚焦搜索，Esc 清搜索 / 收抽屉 */
  React.useEffect(() => {
    const onKey = (e) => {
      const target = e.target
      const tag = (target && target.tagName) || ''
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(target && target.isContentEditable)
      if (e.key === '/' && !typing && !dialog && !confirm) {
        e.preventDefault()
        if (searchRef.current) searchRef.current.focus()
      } else if (e.key === 'Escape' && !dialog && !confirm) {
        if (query) setQuery('')
        else if (drawer) setDrawer(false)
        else if (menu) setMenu(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog, confirm, query, drawer, menu])

  /* ---------------- 派生数据 ---------------- */

  const folderById = React.useMemo(() => new Map(state.folders.map((f) => [f.id, f])), [state.folders])

  const childrenOf = React.useMemo(() => {
    const map = new Map()
    for (const folder of state.folders) {
      const key = folder.parentId || ''
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(folder)
    }
    for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    return map
  }, [state.folders])

  /** 每个文件夹直接装着几张导图（不含子文件夹）。 */
  const countOf = React.useMemo(() => {
    const map = new Map()
    for (const item of state.maps) {
      const key = item.folderId || ''
      map.set(key, (map.get(key) || 0) + 1)
    }
    return map
  }, [state.maps])

  const flatFolders = React.useMemo(() => {
    const out = []
    const walk = (parentId, depth) => {
      for (const folder of childrenOf.get(parentId) || []) {
        out.push({ ...folder, depth })
        walk(folder.id, depth + 1)
      }
    }
    walk('', 0)
    return out
  }, [childrenOf])

  const searching = Boolean(query.trim())

  const maps = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    let list = state.maps
    if (q) {
      list = list.filter((item) => {
        if (String(item.title || '').toLowerCase().includes(q)) return true
        const path = pathOf(folderById, item.folderId)
          .map((f) => f.name)
          .join(' ')
        return path.toLowerCase().includes(q)
      })
    } else if (scope.kind === 'folder') {
      list = list.filter((item) => (item.folderId || '') === scope.id)
    } else if (scope.kind === 'unfiled') {
      list = list.filter((item) => !item.folderId)
    } else if (scope.kind === 'due') {
      list = list.filter((item) => (item.stats && item.stats.due ? item.stats.due : 0) > 0)
    }
    const sorted = [...list]
    sorted.sort((a, b) => {
      if (sort === 'name') return String(a.title || '').localeCompare(String(b.title || ''), 'zh')
      if (sort === 'created') return String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      if (sort === 'cards') return (b.cardCount || 0) - (a.cardCount || 0) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      if (sort === 'due') return ((b.stats && b.stats.due) || 0) - ((a.stats && a.stats.due) || 0) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    })
    return sorted
  }, [state.maps, query, scope, sort, folderById])

  const subFolders = React.useMemo(() => {
    if (searching) return []
    if (scope.kind === 'all') return childrenOf.get('') || []
    if (scope.kind === 'folder') return childrenOf.get(scope.id) || []
    return []
  }, [searching, scope, childrenOf])

  const totalDue = React.useMemo(() => state.maps.reduce((sum, item) => sum + ((item.stats && item.stats.due) || 0), 0), [state.maps])
  const unfiledCount = countOf.get('') || 0
  const currentFolder = scope.kind === 'folder' ? folderById.get(scope.id) : null
  const folderTrail = currentFolder ? pathOf(folderById, currentFolder.id) : []

  const heading = searching
    ? '搜索：' + query.trim()
    : scope.kind === 'all'
      ? '全部导图'
      : scope.kind === 'unfiled'
        ? '未分类'
        : scope.kind === 'due'
          ? '待复习'
          : scope.kind === 'trash'
            ? '回收站'
            : currentFolder
              ? currentFolder.name
              : '文件夹'

  const empty = state.loading && !state.maps.length && !state.folders.length && !state.trash.length

  /* ---------------- 操作 ---------------- */

  const openCreate = () => setDialog({ kind: 'create', title: '', folderId: scope.kind === 'folder' ? scope.id : '' })
  const openRename = (map) => setDialog({ kind: 'rename', id: map.id, title: map.title || '', folderId: map.folderId || '' })
  const openMoveMap = (map) => setDialog({ kind: 'move', target: { kind: 'map', id: map.id, title: map.title || '' }, to: map.folderId || '' })
  const openMoveFolder = (folder) => setDialog({ kind: 'move', target: { kind: 'folder', id: folder.id, name: folder.name }, to: folder.parentId || '' })
  const openFolderNew = (parentId) => setDialog({ kind: 'folder-new', name: '', parentId: parentId || '' })
  const openFolderRename = (folder) => setDialog({ kind: 'folder-rename', id: folder.id, name: folder.name })
  const openFolderDelete = (folder) => setConfirm({ kind: 'folder-delete', id: folder.id, name: folder.name, maps: countOf.get(folder.id) || 0, folders: (childrenOf.get(folder.id) || []).length })
  const openDelete = (map) => setConfirm({ kind: 'delete', id: map.id, title: map.title || '' })
  const openPurge = (item) => setConfirm({ kind: 'purge', id: item.id, title: item.title || '' })

  const toggleFolder = (id) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectFolder = (id) => {
    setScope({ kind: 'folder', id })
    setDrawer(false)
  }

  const openFolderMenu = (anchor, folder) => {
    const rect = anchor.getBoundingClientRect()
    setMenu({
      x: Math.round(rect.left),
      y: Math.round(rect.bottom + 4),
      items: [
        { key: 'rename', icon: 'edit', label: '重命名', run: () => openFolderRename(folder) },
        { key: 'child', icon: 'folderPlus', label: '新建子文件夹', run: () => openFolderNew(folder.id) },
        { key: 'move', icon: 'moveTo', label: '移动到…', run: () => openMoveFolder(folder) },
        { sep: true },
        { key: 'delete', icon: 'trash', label: '删除文件夹', danger: true, run: () => openFolderDelete(folder) },
      ],
    })
  }

  const submitCreate = () => {
    if (!dialog) return
    const title = (dialog.title || '').trim() || '未命名导图'
    const folderId = dialog.folderId || ''
    setDialog(null)
    wrap('创建中…', async () => {
      const res = await createMap(title, folderId)
      if (res && res.id) onOpen(res.id)
    })
  }

  const submitRename = () => {
    if (!dialog) return
    const title = (dialog.title || '').trim() || '未命名导图'
    const folderId = dialog.folderId || ''
    const target = dialog
    setDialog(null)
    wrap('保存中…', () => renameMap(target.id, title, folderId))
  }

  const submitFolderNew = () => {
    if (!dialog) return
    const name = (dialog.name || '').trim()
    if (!name) {
      setToast({ text: '文件夹名不能为空', error: true })
      return
    }
    const parentId = dialog.parentId || ''
    setDialog(null)
    wrap('新建文件夹…', async () => {
      const res = await createFolder(name, parentId)
      const id = res && res.folder && res.folder.id
      if (id) {
        setScope({ kind: 'folder', id })
        setCollapsed((prev) => {
          if (!prev.has(parentId)) return prev
          const next = new Set(prev)
          next.delete(parentId)
          return next
        })
      }
    })
  }

  const submitFolderRename = () => {
    if (!dialog) return
    const name = (dialog.name || '').trim()
    if (!name) {
      setToast({ text: '文件夹名不能为空', error: true })
      return
    }
    const target = dialog
    setDialog(null)
    wrap('保存中…', () => renameFolder(target.id, name))
  }

  const submitMove = () => {
    if (!dialog) return
    const target = dialog.target
    const to = dialog.to || ''
    const same = target.kind === 'folder' ? (folderById.get(target.id) || {}).parentId === (to || '') : false
    if (target.kind === 'folder' && same) {
      setDialog(null)
      return
    }
    setDialog(null)
    wrap('移动中…', () => (target.kind === 'folder' ? moveFolder(target.id, to) : moveMap(target.id, to)))
  }

  const doDelete = (payload) => {
    setConfirm(null)
    if (payload.kind === 'delete') wrap('删除中…', () => deleteMap(payload.id))
    else if (payload.kind === 'purge') wrap('删除中…', () => purgeMap(payload.id))
    else if (payload.kind === 'folder-delete') wrap('删除文件夹…', () => deleteFolder(payload.id))
  }

  const doCopy = (map) => wrap('复制中…', () => copyMap(map.id))

  const doRestore = async (item) => {
    const res = await wrap('恢复中…', () => restoreMap(item.id))
    if (!res) return
    const folderId = res.folderId || ''
    setScope(folderId && folderById.has(folderId) ? { kind: 'folder', id: folderId } : { kind: 'all', id: '' })
  }

  /* ---------------- 拖拽 ---------------- */

  /** 拖拽负载挂在 ref 上：dataTransfer 在 dragover 里读不到（浏览器只给类型），拖拽期间又只有这一个实例。 */
  const dragPropsFor = (payload) => ({
    onDragStart: (e) => {
      dragRef.current = payload
      try {
        e.dataTransfer.setData('text/plain', payload.id)
        e.dataTransfer.effectAllowed = 'move'
      } catch {
        /* 某些环境不给 dataTransfer，不影响 */
      }
    },
    onDragEnd: () => {
      dragRef.current = null
      setDrop('')
    },
  })

  const canDropInto = (folderId) => {
    const dragged = dragRef.current
    if (!dragged) return false
    const target = folderId || ''
    if (dragged.kind === 'map') return true
    if (target === dragged.id) return false
    return !isInside(folderById, target, dragged.id)
  }

  const dropHandlers = (folderId) => ({
    onDragOver: (e) => {
      if (!canDropInto(folderId)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      const key = 'f:' + (folderId || '')
      setDrop((prev) => (prev === key ? prev : key))
    },
    onDragLeave: (e) => {
      e.stopPropagation()
      setDrop((prev) => (prev === 'f:' + (folderId || '') ? '' : prev))
    },
    onDrop: (e) => {
      e.preventDefault()
      e.stopPropagation()
      const dragged = dragRef.current
      const allowed = canDropInto(folderId)
      dragRef.current = null
      setDrop('')
      if (!dragged || !allowed) return
      const target = folderId || ''
      if (dragged.kind === 'map') {
        const map = state.maps.find((item) => item.id === dragged.id)
        if (!map || (map.folderId || '') === target) return
        wrap('移动中…', () => moveMap(dragged.id, target))
      } else {
        const folder = folderById.get(dragged.id)
        if (!folder || (folder.parentId || '') === target) return
        wrap('移动中…', () => moveFolder(dragged.id, target))
      }
    },
  })

  /* ---------------- 渲染 ---------------- */

  const nav = h(
    React.Fragment,
    null,
    h(NavItem, {
      icon: 'home',
      label: '全部导图',
      count: state.maps.length,
      active: !searching && scope.kind === 'all',
      drop: drop === 'f:',
      onClick: () => {
        setScope({ kind: 'all', id: '' })
        setDrawer(false)
      },
      dragProps: dropHandlers(''),
    }),
    totalDue > 0
      ? h(NavItem, {
          icon: 'clock',
          label: '待复习',
          count: totalDue,
          active: !searching && scope.kind === 'due',
          onClick: () => {
            setScope({ kind: 'due', id: '' })
            setDrawer(false)
          },
        })
      : null,
    unfiledCount > 0
      ? h(NavItem, {
          icon: 'folder',
          label: '未分类',
          count: unfiledCount,
          active: !searching && scope.kind === 'unfiled',
          onClick: () => {
            setScope({ kind: 'unfiled', id: '' })
            setDrawer(false)
          },
        })
      : null,
    h(NavItem, {
      icon: 'trash',
      label: '回收站',
      count: state.trash.length,
      active: scope.kind === 'trash',
      onClick: () => {
        setScope({ kind: 'trash', id: '' })
        setDrawer(false)
      },
    }),
  )

  const tree = h(
    React.Fragment,
    null,
    (childrenOf.get('') || []).map((folder) =>
      h(FolderBranch, {
        key: folder.id,
        folder,
        depth: 0,
        childrenOf,
        collapsed,
        countOf,
        activeId: scope.kind === 'folder' ? scope.id : '',
        drop,
        onToggle: toggleFolder,
        onSelect: selectFolder,
        onMenu: openFolderMenu,
        makeDrag: dragPropsFor,
        dropHandlers,
      }),
    ),
    !(childrenOf.get('') || []).length ? h('div', { className: 'mml-sidetip' }, '还没有文件夹。点上面的 ＋ 建一个，或把导图拖进来。') : null,
  )

  const sidebar = h(
    'aside',
    { className: 'mml-side' },
    h(
      'div',
      { className: 'mml-brand' },
      h('span', { className: 'mml-logo' }, h(Icon, { name: 'mindmap', size: 18 })),
      h(
        'span',
        null,
        h('div', { className: 'mml-brand-t' }, '思维导图'),
        h('div', { className: 'mml-brand-s' }, state.maps.length + ' 张导图 · ' + state.folders.length + ' 个文件夹'),
      ),
    ),
    h('button', { type: 'button', className: 'mml-new', onClick: openCreate }, h(Icon, { name: 'plus', size: 15 }), '新建导图'),
    h('div', { className: 'mml-nav' }, nav),
    h(
      'div',
      { className: 'mml-sec' },
      h('span', null, '文件夹'),
      h('button', { type: 'button', className: 'mml-add', title: '新建文件夹', onClick: () => openFolderNew('') }, h(Icon, { name: 'plus', size: 13 })),
    ),
    h('div', { className: 'mml-tree' }, tree),
  )

  const crumbs = []
  const crumbFor = (label, onClick, key) =>
    h('button', { key, type: 'button', className: 'mml-crumb', onClick }, label)
  if (scope.kind === 'trash') {
    crumbs.push(crumbFor('全部导图', () => setScope({ kind: 'all', id: '' }), 'root'))
    crumbs.push(h('span', { key: 'sep-trash', className: 'mml-sep' }, '/'))
    crumbs.push(h('span', { key: 'trash', className: 'mml-crumb' }, '回收站'))
  } else if (searching) {
    crumbs.push(crumbFor('全部导图', () => setScope({ kind: 'all', id: '' }), 'root'))
    crumbs.push(h('span', { key: 'sep-q', className: 'mml-sep' }, '/'))
    crumbs.push(h('span', { key: 'q', className: 'mml-crumb' }, '搜索'))
  } else if (scope.kind === 'folder' && currentFolder) {
    crumbs.push(crumbFor('全部导图', () => setScope({ kind: 'all', id: '' }), 'root'))
    folderTrail.forEach((folder, index) => {
      crumbs.push(h('span', { key: 'sep' + folder.id, className: 'mml-sep' }, '/'))
      crumbs.push(
        index === folderTrail.length - 1
          ? h('span', { key: folder.id, className: 'mml-crumb' }, folder.name)
          : crumbFor(folder.name, () => setScope({ kind: 'folder', id: folder.id }), folder.id),
      )
    })
  } else {
    crumbs.push(h('span', { key: 'root', className: 'mml-crumb' }, heading))
  }

  const tone = currentFolder ? folderColor(currentFolder.colorIdx) : null

  const toolbar = h(
    'div',
    { className: 'mml-tools' },
    !wide
      ? h(ToolButton, { icon: 'folder', label: '文件夹', onClick: () => setDrawer(true) })
      : null,
    h(
      'div',
      { className: 'mml-search' },
      h(Icon, { name: 'search', size: 13, color: MUTED }),
      h('input', {
        ref: searchRef,
        value: query,
        onChange: (e) => setQuery(e.target.value),
        placeholder: '搜索导图（按 / 聚焦）',
        'aria-label': '搜索导图',
      }),
      query
        ? h(
            'button',
            { type: 'button', className: 'mml-clear', title: '清空搜索', onClick: () => setQuery('') },
            h(Icon, { name: 'close', size: 11 }),
          )
        : null,
    ),
    h(
      'select',
      {
        value: sort,
        onChange: (e) => setSort(e.target.value),
        title: '排序',
        style: {
          height: compact ? 38 : 31,
          borderRadius: 8,
          border: '1px solid ' + BORDER,
          background: MENU.bg,
          color: MENU.fg,
          colorScheme: MENU.scheme,
          fontSize: compact ? 16 : 12,
          padding: '0 6px',
          outline: 'none',
          cursor: 'pointer',
          flex: '0 0 auto',
        },
      },
      h('option', { value: 'updated' }, '按更新时间'),
      h('option', { value: 'due' }, '按待复习'),
      h('option', { value: 'cards' }, '按卡片数'),
      h('option', { value: 'name' }, '按名称'),
      h('option', { value: 'created' }, '按创建时间'),
    ),
    h(
      'div',
      { className: 'mml-seg', title: '视图' },
      h('button', { type: 'button', className: 'mml-ab' + (view === 'grid' ? ' is-on' : ''), title: '网格视图', onClick: () => setView('grid') },
        h(Icon, { name: 'gallery', size: 14, color: view === 'grid' ? '#cfe0ff' : '#8b90a0' })),
      h('button', { type: 'button', className: 'mml-ab' + (view === 'list' ? ' is-on' : ''), title: '列表视图', onClick: () => setView('list') },
        h(Icon, { name: 'rows', size: 14, color: view === 'list' ? '#cfe0ff' : '#8b90a0' })),
    ),
    h('div', { style: { flex: '1 1 auto' } }),
    h(UpdateBadge),
    h(ToolButton, { icon: 'refresh', title: '刷新', onClick: () => refresh() }),
  )

  const content = () => {
    if (state.error) {
      return h(EmptyState, {
        icon: 'help',
        title: '读不到导图库',
        hint: state.error,
        actions: [h(ToolButton, { key: 'r', icon: 'refresh', label: '重试', onClick: () => refresh() })],
      })
    }
    if (empty) {
      return h(
        'div',
        { className: 'mml-grid' },
        Array.from({ length: 6 }, (_, index) => h('div', { key: index, className: 'mml-skel' })),
      )
    }
    if (scope.kind === 'trash') {
      if (!state.trash.length) return h(EmptyState, { icon: 'trash', title: '回收站是空的', hint: '删掉的导图会先到这里，可以恢复。' })
      return state.trash.map((item) =>
        h(
          'div',
          { className: 'mml-trash', key: item.id, 'data-trash-id': item.id },
          h(Icon, { name: 'trash', size: 14, color: MUTED }),
          h('span', { className: 'mml-tn' }, item.title || item.id),
          h('span', { className: 'mml-td' }, fmt(item.deletedAt)),
          h(ToolButton, { label: '恢复', onClick: () => doRestore(item) }),
          h(ToolButton, { label: '彻底删除', danger: true, onClick: () => openPurge(item) }),
        ),
      )
    }

    const children = []
    if (!searching && subFolders.length) {
      children.push(
        h(
          'div',
          { key: 'folders' },
          h(
            'div',
            { className: 'mml-sechead' },
            h('span', null, '文件夹 ' + subFolders.length),
            h('span', { className: 'mml-line' }),
          ),
          h(
            'div',
            { className: 'mml-tiles' },
            subFolders.map((folder) =>
              h(FolderTile, {
                key: folder.id,
                folder,
                count: countOf.get(folder.id) || 0,
                drop: drop === 'f:' + folder.id,
                onSelect: () => selectFolder(folder.id),
                dragProps: { ...dragPropsFor({ kind: 'folder', id: folder.id }), ...dropHandlers(folder.id) },
              }),
            ),
          ),
        ),
      )
    }

    if (!maps.length) {
      if (searching) {
        children.push(
          h(EmptyState, {
            key: 'empty-search',
            icon: 'search',
            title: '没有匹配的导图',
            hint: '换个关键词试试；搜索会同时匹配标题和文件夹名。',
            actions: [
              h(ToolButton, { key: 'c', label: '清空搜索', onClick: () => setQuery('') }),
              h(ToolButton, { key: 'n', icon: 'plus', label: '新建导图', onClick: openCreate }),
            ],
          }),
        )
      } else if (scope.kind === 'due') {
        children.push(h(EmptyState, { key: 'empty-due', icon: 'clock', title: '今天没有要复习的', hint: '自测记过「有疑问」的卡片会排在这里。' }))
      } else if (scope.kind === 'folder' || scope.kind === 'unfiled') {
        children.push(
          h(EmptyState, {
            key: 'empty-folder',
            icon: 'folder',
            tone,
            title: scope.kind === 'unfiled' ? '没有未分类的导图' : '这个文件夹还是空的',
            hint: '把导图拖到这个文件夹上，或用卡片右上角的「移动到…」。',
            actions: [
              h(ToolButton, { key: 'n', icon: 'plus', label: '在这里新建导图', onClick: openCreate }),
              h(ToolButton, { key: 'f', icon: 'folderPlus', label: '新建子文件夹', onClick: () => openFolderNew(scope.kind === 'folder' ? scope.id : '') }),
            ],
          }),
        )
      } else {
        children.push(
          h(EmptyState, {
            key: 'empty-all',
            icon: 'mindmap',
            title: state.maps.length ? '没有可显示的导图' : '还没有导图',
            hint: '新建一张，或把材料交给这张图里的 AI 让它来搭。',
            actions: [h(ToolButton, { key: 'n', icon: 'plus', label: '新建导图', onClick: openCreate })],
          }),
        )
      }
    } else {
      children.push(
        h(
          'div',
          { key: 'maps' },
          !searching && (scope.kind === 'all' || scope.kind === 'unfiled')
            ? h(
                'div',
                { className: 'mml-sechead' },
                h('span', null, scope.kind === 'all' ? '导图' : '未分类'),
                h('span', { className: 'mml-line' }),
              )
            : null,
          h(
            'div',
            { className: 'mml-grid' + (view === 'list' ? ' is-list' : '') },
            maps.map((map) => {
              const folder = folderById.get(map.folderId)
              return h(MapCard, {
                key: map.id,
                map,
                view,
                spine: folder ? folderColor(folder.colorIdx).fg : ACCENT,
                folderLabel:
                  folder && (searching || scope.kind === 'all' || scope.kind === 'unfiled' || scope.kind === 'due')
                    ? pathOf(folderById, folder.id)
                        .map((f) => f.name)
                        .join(' / ')
                    : '',
                onOpen,
                onRename: openRename,
                onCopy: doCopy,
                onDelete: openDelete,
                onMove: openMoveMap,
                dragProps: dragPropsFor({ kind: 'map', id: map.id }),
                onDropBlock: () => {
                  dragRef.current = null
                  setDrop('')
                },
              })
            }),
          ),
        ),
      )
    }
    return children
  }

  return h(
    React.Fragment,
    null,
    h(
      'div',
      { ref: rootRef, className: 'mml' + (compact ? ' is-compact' : ''), 'data-mm-library': '1' },
      wide ? sidebar : null,
      h(
        'div',
        { className: 'mml-main' },
        h(
          'div',
          { className: 'mml-top' },
          h(
            'div',
            { className: 'mml-inner' },
            h('div', { className: 'mml-crumbs' }, crumbs),
            h(
              'div',
              { className: 'mml-h1' },
              tone ? h('span', { className: 'mml-dot', style: { background: tone.fg } }) : null,
              h('span', { className: 'mml-h', title: heading }, heading),
              h('span', { className: 'mml-cnt' }, (scope.kind === 'trash' ? state.trash.length : maps.length) + (scope.kind === 'trash' ? ' 张' : ' 张导图')),
              h('span', { className: 'mml-sp' }),
              !wide ? h(ToolButton, { icon: 'plus', label: '新建导图', onClick: openCreate }) : null,
            ),
            toolbar,
          ),
        ),
        h('div', { className: 'mml-body' }, h('div', { className: 'mml-inner' }, content())),
      ),
    ),
    busy
      ? h('div', { className: 'mml-busy' }, h('span', { className: 'mml-spin' }), busy)
      : toast
        ? h('div', { className: 'mml-toast' + (toast.error ? ' is-err' : '') }, toast.text)
        : null,

    /* 窄屏左栏 = 底部抽屉 */
    drawer
      ? h(
          Sheet,
          { title: '导图库', onClose: () => setDrawer(false), guard: true },
          h('button', { type: 'button', className: 'mml-new', onClick: openCreate }, h(Icon, { name: 'plus', size: 15 }), '新建导图'),
          h('div', { className: 'mml-nav' }, nav),
          h(
            'div',
            { className: 'mml-sec' },
            h('span', null, '文件夹'),
            h('button', { type: 'button', className: 'mml-add', style: { opacity: 1 }, title: '新建文件夹', onClick: () => openFolderNew('') }, h(Icon, { name: 'plus', size: 13 })),
          ),
          h('div', null, tree),
        )
      : null,

    menu ? h(Menu, { x: menu.x, y: menu.y, items: menu.items, onClose: () => setMenu(null) }) : null,

    dialog && dialog.kind === 'create'
      ? h(
          Modal,
          {
            title: '新建导图',
            onClose: () => setDialog(null),
            footer: [
              h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
              h(ToolButton, { key: 's', label: '创建', onClick: submitCreate }),
            ],
          },
          h(
            'div',
            { className: 'mml-form' },
            h('label', { className: 'mml-lb' }, '标题'),
            h(TextField, { name: 'title', value: dialog.title, onChange: (v) => setDialog({ ...dialog, title: v }), placeholder: '例如：细胞的结构与功能', autoFocus: true, onEnter: submitCreate }),
            h('label', { className: 'mml-lb' }, '放在'),
            folderSelect(flatFolders, dialog.folderId, (v) => setDialog({ ...dialog, folderId: v }), MENU, compact),
          ),
        )
      : null,

    dialog && dialog.kind === 'rename'
      ? h(
          Modal,
          {
            title: '编辑导图',
            onClose: () => setDialog(null),
            footer: [
              h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
              h(ToolButton, { key: 's', label: '保存', onClick: submitRename }),
            ],
          },
          h(
            'div',
            { className: 'mml-form' },
            h('label', { className: 'mml-lb' }, '标题'),
            h(TextField, { name: 'title', value: dialog.title, onChange: (v) => setDialog({ ...dialog, title: v }), autoFocus: true, onEnter: submitRename }),
            h('label', { className: 'mml-lb' }, '放在'),
            folderSelect(flatFolders, dialog.folderId, (v) => setDialog({ ...dialog, folderId: v }), MENU, compact),
          ),
        )
      : null,

    dialog && (dialog.kind === 'folder-new' || dialog.kind === 'folder-rename')
      ? h(
          Modal,
          {
            title: dialog.kind === 'folder-new' ? '新建文件夹' : '重命名文件夹',
            onClose: () => setDialog(null),
            footer: [
              h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
              h(ToolButton, { key: 's', label: dialog.kind === 'folder-new' ? '创建' : '保存', onClick: dialog.kind === 'folder-new' ? submitFolderNew : submitFolderRename }),
            ],
          },
          h(
            'div',
            { className: 'mml-form' },
            h('label', { className: 'mml-lb' }, '名称'),
            h(TextField, {
              name: 'folder-name',
              value: dialog.name,
              onChange: (v) => setDialog({ ...dialog, name: v }),
              placeholder: '例如：高一生物',
              autoFocus: true,
              onEnter: dialog.kind === 'folder-new' ? submitFolderNew : submitFolderRename,
            }),
            dialog.kind === 'folder-new'
              ? h('div', { className: 'mml-hint' }, '位置：' + (dialog.parentId ? (folderById.get(dialog.parentId) || {}).name || '文件夹' : '全部导图') + '（可以嵌套）')
              : null,
          ),
        )
      : null,

    dialog && dialog.kind === 'move'
      ? h(
          Modal,
          {
            title: '移动到…',
            onClose: () => setDialog(null),
            footer: [
              h(ToolButton, { key: 'c', label: '取消', onClick: () => setDialog(null) }),
              h(ToolButton, { key: 's', label: '移动', onClick: submitMove }),
            ],
          },
          h(
            'div',
            { className: 'mml-form' },
            h('div', { className: 'mml-hint' }, (dialog.target.kind === 'folder' ? '文件夹「' + dialog.target.name + '」' : '导图「' + dialog.target.title + '」') + ' 会移到选中的位置。'),
            h(
              'div',
              { className: 'mml-picker' },
              h(
                'button',
                { type: 'button', className: 'mml-pick' + (!dialog.to ? ' is-on' : ''), onClick: () => setDialog({ ...dialog, to: '' }) },
                h(Icon, { name: 'home', size: 14, color: MUTED }),
                h('span', { className: 'mml-pn' }, '未分类（根目录）'),
              ),
              flatFolders
                .filter((folder) => dialog.target.kind !== 'folder' || (folder.id !== dialog.target.id && !isInside(folderById, folder.id, dialog.target.id)))
                .map((folder) =>
                  h(
                    'button',
                    {
                      key: folder.id,
                      type: 'button',
                      className: 'mml-pick' + (dialog.to === folder.id ? ' is-on' : ''),
                      onClick: () => setDialog({ ...dialog, to: folder.id }),
                      style: { paddingLeft: 9 + folder.depth * 14 },
                    },
                    h(Icon, { name: 'folder', size: 13, color: folderColor(folder.colorIdx).fg }),
                    h('span', { className: 'mml-pn' }, folder.name),
                    h('span', { className: 'mml-pc' }, (countOf.get(folder.id) || 0) + ' 张'),
                  ),
                ),
              !flatFolders.length ? h('div', { className: 'mml-hint', style: { padding: '10px 9px' } }, '还没有文件夹。先在左栏「文件夹」旁边点 ＋。') : null,
            ),
          ),
        )
      : null,

    confirm
      ? h(
          Modal,
          {
            title: confirm.kind === 'folder-delete' ? '删除文件夹' : confirm.kind === 'delete' ? '删除导图' : '彻底删除',
            onClose: () => setConfirm(null),
            footer: [
              h(ToolButton, { key: 'c', label: '取消', onClick: () => setConfirm(null) }),
              h(ToolButton, {
                key: 'o',
                label: confirm.kind === 'folder-delete' ? '删除文件夹' : confirm.kind === 'delete' ? '放进回收站' : '永久删除',
                danger: true,
                onClick: () => doDelete(confirm),
              }),
            ],
          },
          h(
            'div',
            { style: { fontSize: 13, lineHeight: 1.7 } },
            confirm.kind === 'folder-delete'
              ? '「' +
                (confirm.name || '') +
                '」这个文件夹会被删掉。里面的 ' +
                (confirm.maps || 0) +
                ' 张导图和 ' +
                (confirm.folders || 0) +
                ' 个子文件夹会移到上一级，导图本身不会删。'
              : confirm.kind === 'delete'
                ? '「' + (confirm.title || '') + '」会被放进回收站，可以恢复。'
                : '「' + (confirm.title || '') + '」会被永久删除，无法恢复。',
          ),
        )
      : null,
  )
}

/** 「放在」下拉：未分类 + 缩进的全部文件夹。 */
function folderSelect(flatFolders, value, onChange, menu, compact) {
  return h(
    'select',
    {
      value: value || '',
      onChange: (e) => onChange(e.target.value),
      style: {
        width: '100%',
        height: compact ? 40 : 34,
        borderRadius: 8,
        border: '1px solid ' + BORDER,
        background: menu.bg,
        color: menu.fg,
        colorScheme: menu.scheme,
        // 手机上 <16px 的输入控件会触发 iOS 自动放大整页
        fontSize: compact ? 16 : 13,
        padding: '0 8px',
        outline: 'none',
        cursor: 'pointer',
      },
    },
    h('option', { value: '' }, '未分类（根目录）'),
    flatFolders.map((folder) =>
      h('option', { key: folder.id, value: folder.id }, '\u3000'.repeat(folder.depth) + folder.name),
    ),
  )
}
