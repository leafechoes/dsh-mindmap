/** 材料 + 与这张图的专属 Agent 对话。 */
const React = require('react')
const h = React.createElement

import { listMaterials, importMaterial, removeMaterial, runAgent, agentStatus, agentChat, agentProgress, agentStop, agentHistory, agentHistoryBefore, agentSession, getModelChoice, setModelChoice as saveModelConfig } from './api.js'
import { Icon } from './ui.js'
import { useEnv } from './env/index.js'
import { figureForModel } from './raster.js'

const BORDER = 'rgba(127,127,140,.28)'
const TEXT = '#e8e9ee'
const MUTED = '#8b90a0'
/** 桌面侧栏宽度。画布要按这个值往左让（Editor → Canvas 的 agentInset），改一处就够。 */
export const AGENT_PANEL_WIDTH = 420

// 能导入的格式：**和 host/parse.js 的 MATERIAL_EXTS 保持一致**（那边是唯一的事实来源）。
// 不一致会出现"选择框能选、导进来报错"或者反过来。
const MATERIAL_EXTS = ['.md', '.markdown', '.txt', '.docx', '.doc', '.pptx', '.ppt', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif']
const MATERIAL_ACCEPT = MATERIAL_EXTS.join(',')
const MATERIAL_LABEL = 'md / txt / Word / PPT / PDF / 图片'
// 下一版再接：选择框里不出现，但用户选到了要明确告诉他「暂不支持」，别当成格式坏了
const VIDEO_EXTS = ['.mp4', '.mov', '.webm']
const VIDEO_UNSUPPORTED = '视频（mp4 / mov / webm）暂不支持，下个版本再做。'
/**
 * 思考等级的显示名。宿主公布的档位 id 是 off / low / high / max（别的适配器可能还有 medium），
 * 名称沿用 DSH 的语义；DeepSeek 模型的默认值固定是「标准」（high）。
 */
const EFFORT_LABEL = { off: '关闭', minimal: '极简', low: '快速', medium: '中等', high: '标准', max: '最强' }
const MODEL_HINT = '模型和思考等级与 DSH 的模型选择器同源；改动从下一轮开始生效。'

const KIND_LABEL = {
  md: 'Markdown',
  markdown: 'Markdown',
  txt: '文本',
  docx: 'Word',
  doc: 'Word',
  pptx: 'PPT',
  ppt: 'PPT',
  pdf: 'PDF',
  image: '图片',
  video: '视频',
}

/**
 * 面板自己的样式表。
 * 全部挂在 [data-mm-agent-panel] 下面，不会漏到宿主或画布上；
 * 用 class 而不是全内联，是为了拿到 :hover / :focus-within / 动画 / 滚动条这些内联给不了的状态。
 */
const PANEL_CSS = `
[data-mm-agent-panel] *{box-sizing:border-box}
[data-mm-agent-panel] ::-webkit-scrollbar{width:8px;height:8px}
[data-mm-agent-panel] ::-webkit-scrollbar-thumb{background:rgba(255,255,255,.10);border-radius:99px}
[data-mm-agent-panel] ::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.18)}
[data-mm-agent-panel] ::-webkit-scrollbar-track{background:transparent}
[data-mm-agent-panel] button{font-family:inherit}
[data-mm-agent-panel] textarea{font-family:inherit}

.mmp-head{display:flex;align-items:center;gap:10px;padding:14px 14px 10px;flex:0 0 auto}
.mmp-logo{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;color:#0c0e14;background:linear-gradient(135deg,#8fb4ff,#a78bfa);box-shadow:0 6px 16px rgba(122,162,255,.28);flex:0 0 auto}
.mmp-headtext{display:grid;gap:1px;min-width:0}
.mmp-title{font-size:14px;font-weight:700;letter-spacing:.2px}
.mmp-sub{font-size:10.5px;color:#7f8598}
.mmp-headright{margin-left:auto;display:flex;align-items:center;gap:6px}
.mmp-session{display:inline-flex;align-items:center;gap:5px;font-size:10.5px;color:#9aa0ad;padding:3px 8px;border-radius:99px;border:1px solid rgba(127,127,140,.22);background:rgba(255,255,255,.03);white-space:nowrap}
.mmp-session i{width:6px;height:6px;border-radius:99px;display:block;flex:0 0 auto}
.mmp-close{width:28px;height:28px;border-radius:8px;border:none;background:transparent;color:#8b90a0;display:grid;place-items:center;cursor:pointer;transition:.15s}
.mmp-close:hover{background:rgba(255,255,255,.07);color:#e8e9ee}

.mmp-tabs{display:flex;gap:3px;margin:4px 14px 0;padding:3px;background:rgba(0,0,0,.26);border:1px solid rgba(127,127,140,.16);border-radius:11px;flex:0 0 auto}
.mmp-tab{flex:1 1 0;min-width:0;border:none;background:transparent;color:#8f95a6;font-size:12px;padding:6px 4px;border-radius:8px;cursor:pointer;transition:.15s;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
.mmp-tab:hover{color:#d8dde8}
.mmp-tab[data-active="1"]{background:linear-gradient(180deg,rgba(122,162,255,.22),rgba(122,162,255,.10));color:#eaf1ff;font-weight:600;box-shadow:inset 0 1px 0 rgba(255,255,255,.07)}
.mmp-tabcount{font-size:9.5px;padding:0 6px;height:15px;line-height:15px;border-radius:99px;background:rgba(255,255,255,.09);color:#aab0bf}

.mmp-pane{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;padding-top:8px;padding-bottom:env(safe-area-inset-bottom,0px)}
.mmp-toolbar{display:flex;align-items:center;gap:10px;padding:2px 14px 6px;flex:0 0 auto}
.mmp-toolmeta{display:grid;gap:1px;min-width:0}
.mmp-toolmeta b{font-size:11.5px;font-weight:600;color:#c9ceda}
.mmp-hint{font-size:10.5px;color:#7b8192;line-height:1.5}
.mmp-scroll{overflow:auto;flex:1 1 auto;min-height:0;overscroll-behavior:contain}

.mmp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:9px;border:1px solid rgba(127,127,140,.24);background:rgba(255,255,255,.03);color:#d7dbe6;font-size:12px;cursor:pointer;transition:background .15s,border-color .15s,transform .06s,color .15s;white-space:nowrap}
.mmp-btn:hover:not(:disabled){background:rgba(255,255,255,.07);border-color:rgba(127,127,140,.4)}
.mmp-btn:active:not(:disabled){transform:translateY(.5px)}
.mmp-btn:disabled{opacity:.45;cursor:not-allowed}
.mmp-btn.primary{background:linear-gradient(180deg,rgba(122,162,255,.28),rgba(122,162,255,.16));border-color:rgba(122,162,255,.42);color:#eef4ff;font-weight:600}
.mmp-btn.primary:hover:not(:disabled){background:linear-gradient(180deg,rgba(122,162,255,.38),rgba(122,162,255,.22))}
.mmp-btn.ghost{background:transparent;border-color:rgba(127,127,140,.2);color:#9aa0ad;height:26px;padding:0 9px;font-size:11px}
.mmp-btn.ghost:hover:not(:disabled){color:#e8e9ee;background:rgba(255,255,255,.05)}
.mmp-btn.danger:hover:not(:disabled){color:#ff9d9d;border-color:rgba(240,101,101,.35);background:rgba(240,101,101,.08)}
.mmp-btn.sm{height:28px;font-size:11.5px;padding:0 10px}
.mmp-iconbtn{width:26px;height:26px;border-radius:8px;border:none;background:transparent;color:#7f8598;display:grid;place-items:center;cursor:pointer;transition:.15s;flex:0 0 auto}
.mmp-iconbtn:hover{background:rgba(255,255,255,.07);color:#e8e9ee}
.mmp-iconbtn.danger:hover{background:rgba(240,101,101,.12);color:#ff9d9d}

.mmp-card{position:relative;border:1px solid rgba(127,127,140,.16);border-radius:12px;padding:10px 12px 10px 14px;margin-bottom:9px;background:linear-gradient(180deg,rgba(255,255,255,.028),rgba(255,255,255,.008));transition:border-color .18s,background .18s}
.mmp-card:hover{border-color:rgba(127,127,140,.30)}
.mmp-card:before{content:"";position:absolute;left:0;top:11px;bottom:11px;width:3px;border-radius:99px;background:rgba(127,127,140,.25)}
.mmp-card[data-run="1"]:before{background:linear-gradient(180deg,#8fb4ff,#a78bfa);box-shadow:0 0 10px rgba(122,162,255,.5)}
.mmp-card[data-done="1"]:before{background:#4bbf7a}
.mmp-card[data-partial="1"]:before{background:#e0a33a}
.mmp-card-top{display:flex;align-items:center;gap:7px;min-width:0}
.mmp-kind{font-size:10px;color:#a9b0c0;padding:1px 7px;border-radius:99px;border:1px solid rgba(127,127,140,.24);background:rgba(255,255,255,.03);flex:0 0 auto}
.mmp-name{flex:1 1 auto;font-size:12.5px;font-weight:500;color:#e2e6ee;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mmp-meta{font-size:10.5px;color:#7b8192;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mmp-actions{display:flex;align-items:center;gap:8px;margin-top:9px}
.mmp-note{font-size:10.5px;color:#7b8192}
.mmp-note.run{color:#9ab6f5}
.mmp-note.ok{color:#7fcf9f}
.mmp-note.warn{color:#e0b45a}

.mmp-empty{margin:8px 0;padding:26px 18px;border:1px dashed rgba(127,127,140,.28);border-radius:14px;text-align:center;display:grid;gap:6px;justify-items:center;background:rgba(255,255,255,.015)}
.mmp-empty-icon{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:rgba(122,162,255,.12);color:#8fb4ff;margin-bottom:2px}
.mmp-empty-title{font-size:13px;font-weight:600;color:#dfe3ec}
.mmp-empty-sub{font-size:11.5px;color:#8b90a0;line-height:1.7}

.mmp-run{margin:0 0 10px;border:1px solid rgba(127,127,140,.18);border-radius:12px;background:rgba(0,0,0,.18);overflow:hidden}
.mmp-runhead{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid rgba(127,127,140,.12)}
.mmp-runhead b{font-size:11.5px;color:#dfe3ec;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mmp-phase{font-size:10px;color:#9ab6f5;padding:1px 7px;border-radius:99px;background:rgba(122,162,255,.12);white-space:nowrap;flex:0 0 auto}
.mmp-phase.ok{color:#7fcf9f;background:rgba(75,191,122,.12)}
.mmp-phase.err{color:#ff9d9d;background:rgba(240,101,101,.12)}
.mmp-runbody{padding:9px 12px 10px;display:grid;gap:4px}
.mmp-runreason{font-size:11px;color:#8b90a0;line-height:1.6;word-break:break-word}
.mmp-logs{max-height:140px;overflow:auto;display:grid;gap:3px;margin-top:4px;padding-left:2px}
.mmp-log{font-size:10.5px;color:#7b8192;line-height:1.55;display:flex;gap:6px}
.mmp-log:before{content:"";width:3px;height:3px;border-radius:99px;background:rgba(127,127,140,.6);margin-top:6px;flex:0 0 auto}
.mmp-bar{height:2px;background:rgba(122,162,255,.12);overflow:hidden}
.mmp-bar i{display:block;height:100%;width:38%;background:linear-gradient(90deg,transparent,#8fb4ff,#a78bfa,transparent);animation:mmpSlide 1.25s ease-in-out infinite}
@keyframes mmpSlide{0%{transform:translateX(-110%)}100%{transform:translateX(320%)}}

.mmp-alert{margin:0 0 10px;border:1px solid rgba(240,101,101,.28);border-radius:11px;background:rgba(240,101,101,.07);padding:9px 12px;display:flex;gap:8px;align-items:flex-start}
.mmp-alert svg{color:#ff9d9d;margin-top:1px;flex:0 0 auto}
.mmp-alert b{display:block;font-size:11.5px;color:#ffb4b4;margin-bottom:2px}
.mmp-alert div{font-size:11px;color:#e2b9b9;line-height:1.65;word-break:break-word}

.mmp-chat{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}
.mmp-thread{flex:1 1 auto;overflow:auto;padding:14px 14px 6px;display:flex;flex-direction:column;gap:14px;overscroll-behavior:contain}
.mmp-older{display:flex;align-items:center;gap:10px;padding:2px 0 4px}
.mmp-older span{flex:1 1 auto;height:1px;background:rgba(127,127,140,.16)}
.mmp-older button{border:1px solid rgba(127,127,140,.22);background:rgba(255,255,255,.03);color:#8fb4ff;font-size:11px;padding:3px 12px;border-radius:99px;cursor:pointer;transition:.15s}
.mmp-older button:hover:not(:disabled){background:rgba(122,162,255,.10);border-color:rgba(122,162,255,.35)}
.mmp-older button:disabled{opacity:.6;cursor:default}

.mmp-row{display:flex;gap:8px;align-items:flex-start}
.mmp-row.user{justify-content:flex-end}
.mmp-avatar{width:24px;height:24px;border-radius:8px;flex:0 0 auto;display:grid;place-items:center;color:#0c0e14;background:linear-gradient(135deg,#8fb4ff,#a78bfa);margin-top:2px;box-shadow:0 4px 10px rgba(122,162,255,.22)}
.mmp-stack{max-width:84%;display:grid;gap:4px;min-width:0}
.mmp-row.user .mmp-stack{justify-items:end}
.mmp-bubble{max-width:100%;padding:9px 12px;border-radius:13px;font-size:12.5px;line-height:1.75;white-space:pre-wrap;word-break:break-word}
.mmp-bubble.assistant{background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.055);border-top-left-radius:5px;color:#e2e6ee}
.mmp-bubble.user{background:linear-gradient(180deg,rgba(122,162,255,.20),rgba(122,162,255,.12));border:1px solid rgba(122,162,255,.28);border-top-right-radius:5px;color:#eef4ff}
.mmp-bubble.explain{background:rgba(240,180,41,.06);border:1px solid rgba(240,180,41,.22);color:#f0e2c4}
.mmp-explainhead{display:flex;align-items:center;gap:6px;margin-bottom:5px;font-size:10.5px;color:#e8c07a}
.mmp-badge{font-size:9.5px;padding:0 6px;border-radius:99px;border:1px solid rgba(240,180,41,.35);color:#e8c07a;white-space:nowrap}
.mmp-link{margin-top:6px;display:inline-block;border:none;background:none;padding:0;color:#8fb4ff;font-size:11px;cursor:pointer}
.mmp-link:hover{text-decoration:underline}
.mmp-actionsrow{display:flex;gap:6px;margin-top:2px}
.mmp-meta-line{font-size:9.5px;color:#6f7585;padding:0 2px}
.mmp-row.user .mmp-meta-line{text-align:right}

.mmp-explain-tag{display:flex;align-items:center;gap:7px;font-size:10.5px;color:#e8c07a;padding:0 2px}
.mmp-explain-tag .mmp-badge{border-color:rgba(240,180,41,.35)}
.mmp-explain-tag .mmp-explain-title{opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}

.mmp-thinking{border:1px solid rgba(127,127,140,.18);border-radius:12px;background:rgba(255,255,255,.02);padding:9px 12px;display:grid;gap:6px;width:100%}
.mmp-thinking.pending{width:fit-content;max-width:100%;border-radius:99px;padding:7px 12px}
.mmp-thinking-row{display:flex;align-items:center;gap:8px;font-size:11.5px;color:#a9b0c0;min-width:0}
.mmp-thinking-row .mmp-progress-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mmp-dots{display:inline-flex;gap:3px;flex:0 0 auto}
.mmp-dots i{width:4px;height:4px;border-radius:99px;background:#8fb4ff;animation:mmpPulse 1s ease-in-out infinite}
.mmp-dots i:nth-child(2){animation-delay:.15s}
.mmp-dots i:nth-child(3){animation-delay:.3s}
@keyframes mmpPulse{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-2px)}}
.mmp-thinking-sub{font-size:10.5px;color:#7b8192;line-height:1.6;white-space:pre-wrap;word-break:break-word}

.mmp-composer{border-top:1px solid rgba(127,127,140,.16);padding:10px 14px calc(12px + env(safe-area-inset-bottom,0px));display:grid;gap:7px;background:rgba(0,0,0,.12);flex:0 0 auto}
.mmp-focus{font-size:10.5px;color:#8b90a0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:6px}
.mmp-focus b{font-weight:600;color:#a9b0c0}
.mmp-inputwrap{display:flex;align-items:flex-end;gap:8px;padding:7px 7px 7px 11px;border:1px solid rgba(127,127,140,.26);border-radius:13px;background:rgba(0,0,0,.22);transition:border-color .15s,box-shadow .15s,background .15s}
.mmp-inputwrap:focus-within{border-color:rgba(122,162,255,.55);box-shadow:0 0 0 3px rgba(122,162,255,.12);background:rgba(0,0,0,.3)}
.mmp-inputwrap textarea{flex:1 1 auto;resize:none;border:none;outline:none;background:transparent;color:#e8e9ee;font-size:12.5px;line-height:1.65;padding:2px 0;max-height:120px}
.mmp-inputwrap textarea::placeholder{color:#6f7585}
.mmp-send{height:32px;min-width:56px;padding:0 12px;border-radius:9px;border:1px solid rgba(122,162,255,.4);background:linear-gradient(180deg,rgba(122,162,255,.34),rgba(122,162,255,.20));color:#f2f7ff;font-size:12px;font-weight:600;cursor:pointer;transition:.15s;flex:0 0 auto}
.mmp-send:hover:not(:disabled){background:linear-gradient(180deg,rgba(122,162,255,.44),rgba(122,162,255,.26))}
.mmp-send:disabled{opacity:.45;cursor:not-allowed}
.mmp-inputhint{font-size:9.5px;color:#666c7c;text-align:right;padding-right:2px}

/* 模型 + 思考等级：一行两个下拉，对话 / 材料两个页签共用同一套（别在两个页里各摆一份） */
.mmp-modelbar{display:flex;align-items:center;gap:8px;margin:8px 14px 0;padding:5px 8px 5px 10px;border:1px solid rgba(127,127,140,.14);border-radius:10px;background:linear-gradient(180deg,rgba(255,255,255,.035),rgba(255,255,255,.008));flex:0 0 auto}
.mmp-modelbar[data-busy="1"]{opacity:.72}
.mmp-mfield{display:flex;align-items:center;gap:6px;min-width:0}
.mmp-mfield.model{flex:1 1 auto}
.mmp-mfield.effort{flex:0 0 auto;border-left:1px solid rgba(127,127,140,.14);padding-left:8px}
.mmp-mlabel{font-size:10px;letter-spacing:.2px;color:#7f8598;white-space:nowrap;flex:0 0 auto}
.mmp-drop{position:relative;display:flex;min-width:0}
.mmp-mfield.model .mmp-drop{flex:1 1 auto}
.mmp-mfield.effort .mmp-drop{flex:0 0 auto}
.mmp-drop-btn{display:inline-flex;align-items:center;gap:6px;width:100%;min-width:0;height:24px;padding:0 6px;border-radius:7px;border:1px solid rgba(127,127,140,.2);background:rgba(0,0,0,.24);color:#c9ceda;font-size:11px;cursor:pointer;transition:border-color .15s,background .15s,color .15s;font-family:inherit}
.mmp-drop-btn:hover:not(:disabled),.mmp-drop-btn.is-open{border-color:rgba(122,162,255,.42);background:rgba(122,162,255,.09);color:#eaf1ff}
.mmp-drop-btn:focus-visible{outline:none;border-color:rgba(122,162,255,.55);box-shadow:0 0 0 2px rgba(122,162,255,.12)}
.mmp-drop-btn:disabled{opacity:.55;cursor:default}
.mmp-drop-btn svg{flex:0 0 auto;color:#8b90a0}
.mmp-drop-value{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.mmp-rtag{flex:0 0 auto;font-size:9.5px;padding:0 5px;border-radius:99px;background:rgba(127,127,140,.2);color:#9aa0ad;line-height:15px}
.mmp-release{flex:0 0 auto;font-size:9.5px;line-height:15px;padding:0 5px;border-radius:99px;background:rgba(122,162,255,.2);color:#aecbff;font-weight:600;letter-spacing:.3px}
.mmp-menu{position:absolute;top:calc(100% + 6px);left:0;z-index:60;min-width:100%;width:max-content;max-width:320px;max-height:280px;overflow:auto;padding:5px;border:1px solid rgba(127,127,140,.26);border-radius:11px;background:#1b1d24;box-shadow:0 16px 36px rgba(0,0,0,.55);overscroll-behavior:contain}
.mmp-drop[data-menu="right"] .mmp-menu{left:auto;right:0}
.mmp-mgroup{position:sticky;top:0;z-index:1;padding:6px 9px 4px;background:#1b1d24;font-size:10px;letter-spacing:.2px;color:#7f8598;white-space:nowrap}
.mmp-mitem{display:flex;align-items:center;gap:8px;width:100%;border:none;background:transparent;color:#e2e6ee;font-size:12px;line-height:1.4;text-align:left;padding:7px 9px;border-radius:7px;cursor:pointer;transition:background .12s,color .12s;font-family:inherit}
.mmp-mitem:hover,.mmp-mitem.is-active{background:rgba(255,255,255,.08);color:#fff}
.mmp-mitem.is-on{background:rgba(122,162,255,.13);color:#eef4ff}
.mmp-mitem.is-on.is-active{background:rgba(122,162,255,.2)}
.mmp-mitem svg{flex:0 0 auto;color:#8fb4ff}
.mmp-mname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 窄屏 / 触屏：下拉按钮和菜单行加高，手指点得中 */
[data-mm-sheet] .mmp-drop-btn{height:30px}
[data-mm-sheet] .mmp-mitem{padding:10px 9px;font-size:13px}

.mmp-sample{display:block;width:100%;text-align:left;border:1px solid rgba(127,127,140,.2);background:rgba(255,255,255,.02);color:#a9b0c0;font-size:11.5px;padding:7px 10px;border-radius:9px;cursor:pointer;transition:.15s}
.mmp-sample:hover{border-color:rgba(122,162,255,.35);background:rgba(122,162,255,.07);color:#dfe6f5}

@media (prefers-reduced-motion: reduce){[data-mm-agent-panel] *{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important}}
`

function fmtSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '')
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/** 一句话说清「它现在在干嘛」，外加已经等了多久（不显示秒数时用户分不清卡死还是慢）。 */
function progressText(data) {
  if (data && data.stopped) return '正在停止…'
  const seconds = Math.max(0, Math.round((Number(data && data.elapsedMs) || 0) / 1000))
  const label = (data && data.label) || '正在回复…'
  return seconds >= 2 ? label + ' ' + seconds + ' 秒' : label
}

/** 对话气泡右上角的时间。历史里的 `at` 可能是 ISO 也可能是时间戳，认不出来就不显示。 */
/** 宿主回的 phase 是英文枚举（reading / thinking / parsing / applying）或「第 3/12 片」，这里翻成人话。 */
const PHASE_LABEL = {
  starting: '准备中',
  reading: '读取材料',
  thinking: '模型生成',
  parsing: '解析结构',
  applying: '写入画布',
  done: '完成',
  error: '失败',
}

function phaseLabel(phase) {
  const text = String(phase || '').trim()
  return PHASE_LABEL[text] || text || '准备中'
}

function fmtTime(at) {
  if (!at) return ''
  const date = typeof at === 'number' ? new Date(at) : new Date(String(at))
  if (Number.isNaN(date.getTime())) return ''
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
}

/* ---------------------------------------------------- 模型与思考等级 */

/** 目录里的一个模型条目（provider + model）；找不到返回 null。 */
function modelEntryOf(catalog, provider, model) {
  const groups = (catalog && catalog.groups) || []
  const group = groups.find((item) => item.id === provider)
  if (group) {
    const hit = (group.models || []).find((item) => item.id === model)
    if (hit) return hit
  }
  // 目录去重后路由可能换了（同一模型从「账号」归到「API Key」）：这个模型在别的提供方里也要认出来
  for (const item of groups) {
    const hit = (item.models || []).find((entry) => entry.id === model)
    if (hit) return hit
  }
  return null
}

/** 这个模型支持的思考档（宿主没公布就是空数组——那种模型不显示「思考」这一栏）。 */
function effortsOf(catalog, provider, model) {
  const entry = modelEntryOf(catalog, provider, model)
  const list = entry && entry.reasoning && Array.isArray(entry.reasoning.efforts) ? entry.reasoning.efforts : []
  return list.filter((item) => item && item.id)
}

/** 默认档：DeepSeek 模型用「标准」（high），别的模型先用适配器公布的默认档。 */
function defaultEffortFor(catalog, provider, model) {
  const efforts = effortsOf(catalog, provider, model)
  const ids = efforts.map((item) => item.id)
  if (!ids.length) return ''
  const entry = modelEntryOf(catalog, provider, model)
  const deepseek = /deepseek/i.test(String(model || ''))
  const preferred = deepseek ? 'high' : entry && entry.reasoning && entry.reasoning.defaultEffort
  if (preferred && ids.includes(preferred)) return preferred
  if (ids.includes('high')) return 'high'
  return ids[0]
}

function effortLabel(effort) {
  const id = typeof effort === 'string' ? effort : effort && effort.id
  if (!id) return ''
  return EFFORT_LABEL[id] || (effort && effort.name) || id
}

/** 提供方的短名：同一个模型挂多条路由时拼在选项后面（DeepSeek 账号 / API Key 是两套配额）。 */
function providerShort(id, name) {
  if (id === 'deepseek-account') return '账号'
  if (id === 'deepseek-official') return 'API'
  return name || id
}

/** 菜单分组标题：跟 DSH 的写法一致（DeepSeek 账号 / DeepSeek），不用英文原串。 */
function providerTitle(id, name) {
  if (id === 'deepseek-account') return 'DeepSeek 账号'
  if (id === 'deepseek-official') return 'DeepSeek'
  return name || id
}

/**
 * DSH 的临时发布标：`@deepseek-ai/dsh-client-ui-deepseek-model-label-1017` 会对
 * deepseek-account / deepseek-official 下 id=deepseek-flash、name=DeepSeek-V4.1-Flash 的条目
 * 追加一颗「1017」Tag。**模型目录里的 name 本身不含 1017**，它只是那支插件贴的徽标；
 * 这里照同一条件补，等 DSH 摘掉那个临时插件时把这段一起删。
 */
function modelBadge(providerId, item) {
  if (providerId !== 'deepseek-account' && providerId !== 'deepseek-official') return ''
  if (!item || item.id !== 'deepseek-flash' || item.name !== 'DeepSeek-V4.1-Flash') return ''
  return '1017'
}

/**
 * 面板自己的下拉。
 *
 * 为什么不用原生 <select>：Windows 上它的弹出层不跟深色主题走——`<optgroup>` 的分组标题是浅色字、
 * 背景也不跟 `option` 的深色走，几乎看不见（用户截图报的 bug）。这里自绘一份：
 * 深色菜单、可按提供方分组（标题可读、吸顶）、选中项打勾；模型与思考等级共用。
 *
 * @param groups [{ key, label?, items: [{ value, label, hint? }] }]
 */
function SelectMenu({ value, label, tag, badge, groups, onPick, disabled, title, align }) {
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState('')
  const rootRef = React.useRef(null)
  const flat = React.useMemo(() => (groups || []).flatMap((group) => group.items || []), [groups])

  const openMenu = () => {
    const index = flat.findIndex((item) => item.value === value)
    setActive(index >= 0 ? value : (flat[0] && flat[0].value) || '')
    setOpen(true)
  }
  const close = () => setOpen(false)
  const pick = (next) => {
    if (!next) return
    close()
    if (next !== value) onPick(next)
  }

  // 点外面 / Esc 收起；Escape 用 window 监听，鼠标点完菜单项后焦点不在触发按钮上也有效
  React.useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (rootRef.current && e.target instanceof Node && rootRef.current.contains(e.target)) return
      close()
    }
    const onKey = (e) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  // ↑ ↓ 在菜单里移动，Enter 选中；打开状态下别让 Enter 再触发按钮的 click
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) {
        openMenu()
        return
      }
      const index = flat.findIndex((item) => item.value === active)
      const next = e.key === 'ArrowDown' ? Math.min(flat.length - 1, index + 1) : Math.max(0, index - 1)
      if (flat[next]) setActive(flat[next].value)
      return
    }
    if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault()
      pick(active)
    }
  }

  return h(
    'div',
    { ref: rootRef, className: 'mmp-drop', 'data-menu': align === 'right' ? 'right' : 'left' },
    h(
      'button',
      {
        type: 'button',
        className: 'mmp-drop-btn' + (open ? ' is-open' : ''),
        disabled,
        title: title || label,
        'aria-haspopup': 'listbox',
        'aria-expanded': open ? 'true' : 'false',
        onClick: () => (open ? close() : openMenu()),
        onKeyDown,
      },
      h('span', { className: 'mmp-drop-value' }, label || '—'),
      badge ? h('span', { className: 'mmp-release' }, badge) : null,
      tag ? h('span', { className: 'mmp-rtag' }, tag) : null,
      h(Icon, { name: 'chevDown', size: 12 }),
    ),
    open
      ? h(
          'div',
          { className: 'mmp-menu', role: 'listbox' },
          (groups || []).map((group) =>
            h(
              React.Fragment,
              { key: group.key },
              group.label ? h('div', { className: 'mmp-mgroup' }, group.label) : null,
              (group.items || []).map((item) =>
                h(
                  'button',
                  {
                    key: item.value,
                    type: 'button',
                    role: 'option',
                    'aria-selected': item.value === value ? 'true' : 'false',
                    tabIndex: -1,
                    className: 'mmp-mitem' + (item.value === value ? ' is-on' : '') + (item.value === active ? ' is-active' : ''),
                    title: item.hint || item.label,
                    onPointerEnter: () => setActive(item.value),
                    onClick: () => pick(item.value),
                  },
                  h('span', { className: 'mmp-mname' }, item.label),
                  item.badge ? h('span', { className: 'mmp-release' }, item.badge) : null,
                  item.value === value ? h(Icon, { name: 'check', size: 13 }) : null,
                ),
              ),
            ),
          ),
        )
      : null,
  )
}

export default function AgentPanel({ mapId, initialTab, historyVersion, pending, focusCards, onKeepExplain, onForgetExplain, onClose, onApplied, onTurnApplied }) {
  const env = useEnv()
  const compact = env.compact
  const [tab, setTab] = React.useState(initialTab === 'material' ? 'material' : 'chat')
  const [materials, setMaterials] = React.useState([])
  const [messages, setMessages] = React.useState([])
  const [input, setInput] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [sending, setSending] = React.useState(false)
  const [progress, setProgress] = React.useState(null)
  const [stopping, setStopping] = React.useState(false)
  const [error, setError] = React.useState('')
  const [run, setRun] = React.useState(null)
  // 模型与思考等级：目录来自宿主 llm 服务，选择按图存在 mindmap/model.json
  const [catalog, setCatalog] = React.useState(null)
  const [modelChoice, setModelChoice] = React.useState(null)
  const [modelBusy, setModelBusy] = React.useState(false)
  const [session, setSession] = React.useState(null)
  const [mode, setMode] = React.useState('')
  const [acting, setActing] = React.useState('')
  // 长消息默认只有「最新一条 AI 回复」展开，旧消息自动收起；
  // 这里只存用户手动改过的状态（id -> true/false），没动过就按默认算。
  const [openOverrides, setOpenOverrides] = React.useState(() => ({}))
  // 一共存了多少条（含「更早的」那些），用来决定要不要显示「载入更早」
  const [total, setTotal] = React.useState(0)
  const [olderBusy, setOlderBusy] = React.useState(false)
  const keepScroll = React.useRef(false)
  const fileRef = React.useRef(null)
  const timer = React.useRef(null)
  const scrollRef = React.useRef(null)

  const refresh = React.useCallback(() => {
    listMaterials(mapId)
      .then((data) => setMaterials(data.materials || []))
      .catch((e) => setError(String(e.message || e)))
    agentHistory(mapId)
      .then((data) => {
        const list = data.messages || []
        setMessages(list)
        setTotal(typeof data.total === 'number' ? data.total : list.length)
      })
      .catch(() => {})
    agentSession(mapId)
      .then((data) => {
        if (data && data.sessionId) setSession(data)
      })
      .catch(() => {})
  }, [mapId])

  React.useEffect(() => {
    refresh()
  }, [refresh])

  // 模型与思考等级：面板一打开就问一次（宿主侧有 30 秒缓存，列表接口不会每次打网络）
  React.useEffect(() => {
    let alive = true
    getModelChoice(mapId)
      .then((data) => {
        if (!alive) return
        setCatalog(data && data.catalog ? data.catalog : null)
        setModelChoice(data && data.choice ? data.choice : null)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [mapId])

  // 解释请求在 Editor 里跑，完成后靠这个版本号把历史重新拉一遍
  React.useEffect(() => {
    if (!historyVersion) return
    agentHistory(mapId)
      .then((data) => {
        const list = data.messages || []
        setMessages(list)
        setTotal(typeof data.total === 'number' ? data.total : list.length)
      })
      .catch(() => {})
  }, [historyVersion, mapId])

  React.useEffect(() => () => clearTimeout(timer.current), [])

  /**
   * 等回复的时候每 700ms 问一次宿主「它现在在干嘛」。
   * 建图那种活要几十秒，只写「正在回复…」用户分不清是慢还是卡死——
   * 宿主能读到会话里的 tool/call（读材料 / 写 8 张卡），照着念就够。
   */
  React.useEffect(() => {
    if (!sending) {
      setProgress(null)
      return undefined
    }
    let alive = true
    let next = null
    const tick = async () => {
      const data = await agentProgress(mapId).catch(() => null)
      if (!alive) return
      if (data) setProgress(data)
      next = setTimeout(tick, 700)
    }
    tick()
    return () => {
      alive = false
      if (next) clearTimeout(next)
    }
  }, [sending, mapId])

  // 新消息进来时贴到底部；「载入更早」是往上翻，不能把视口拽走
  React.useEffect(() => {
    if (keepScroll.current) {
      keepScroll.current = false
      return
    }
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, run])

  const loadOlder = async () => {
    if (olderBusy || messages.length === 0) return
    setOlderBusy(true)
    const el = scrollRef.current
    const fromBottom = el ? el.scrollHeight - el.scrollTop : 0
    try {
      const data = await agentHistoryBefore(mapId, messages[0].id, 60)
      const older = data.messages || []
      if (older.length) {
        keepScroll.current = true
        setMessages((prev) => older.concat(prev))
        setTotal(typeof data.total === 'number' ? data.total : total)
        requestAnimationFrame(() => {
          const node = scrollRef.current
          if (node) node.scrollTop = node.scrollHeight - fromBottom
        })
      } else {
        setTotal(messages.length)
      }
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setOlderBusy(false)
    }
  }

  const poll = React.useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      try {
        const data = await agentStatus(mapId)
        const current = data.run
        setRun(current)
        if (current && current.done) {
          if (current.phase === 'done') {
            onApplied && onApplied(current)
            // 材料页要知道「这份材料已生成」：刷一次材料清单（生成不写对话历史，别碰聊天）
            refresh()
          }
          return
        }
        if (current) poll()
      } catch (e) {
        setError(String(e.message || e))
      }
    }, 900)
  }, [mapId, onApplied, refresh])

  // 面板关掉再打开时如果这张图正在生成，接着显示进度（生成在宿主里跑，不会因为关面板停下）
  const pollRef = React.useRef(poll)
  pollRef.current = poll
  React.useEffect(() => {
    let alive = true
    agentStatus(mapId)
      .then((data) => {
        if (!alive) return
        const current = data && data.run
        if (current && !current.done) {
          setRun(current)
          pollRef.current()
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [mapId])

  const upload = async (files) => {
    setError('')
    for (const file of files) {
      // 先挡格式：选择框只是建议，拖拽和多选都能带进来别的
      const ext = ('.' + (String(file.name || '').split('.').pop() || '')).toLowerCase()
      if (VIDEO_EXTS.includes(ext)) {
        setError(file.name + '：' + VIDEO_UNSUPPORTED)
        continue
      }
      if (!MATERIAL_EXTS.includes(ext)) {
        setError(file.name + '：不支持这种格式。能导入的是：' + MATERIAL_LABEL)
        continue
      }
      setBusy('解析 ' + file.name + '…')
      try {
        const data = await readFileAsBase64(file)
        await importMaterial(mapId, file.name, data)
        refresh()
      } catch (e) {
        setError(file.name + '：' + String(e.message || e))
      }
    }
    setBusy('')
  }

  const send = async () => {
    const text = input.trim()
    if (!text || sending) return
    setInput('')
    setError('')
    setSending(true)
    setStopping(false)
    setMessages((prev) => [...prev, { id: 'tmp-' + Date.now(), role: 'user', text }])
    try {
      // 选中卡上是 AI 自绘的 SVG 时先栅格成 PNG（模型只收位图），再连「当前选中」一起发
      const svgs = (focusCards || []).map((card) => String(card.image || '')).filter((rel) => /\.svg$/i.test(rel))
      const images = svgs.length ? (await Promise.all(svgs.map((rel) => figureForModel(mapId, rel)))).filter(Boolean) : []
      // 带上当前选中：用户说「这张卡」时它才知道是哪张
      const res = await agentChat(mapId, text, (focusCards || []).map((card) => card.id), images)
      if (res && res.mode) setMode(res.mode)
      if (res && res.sessionId) setSession((prev) => ({ ...(prev || {}), sessionId: res.sessionId, turns: res.turns || 0, live: true }))
      if (!res.reply) {
        if (res && res.stopped) setError('已停止。已经写进导图的内容会保留。')
        else setError('Agent 没有回复' + (res && res.note ? '：' + res.note : ''))
      }
      const hist = await agentHistory(mapId)
      const list = hist.messages || []
      if (typeof hist.total === 'number') setTotal(hist.total)
      // 历史一条都没有时保留刚发的那条，别让用户看到自己消息被「清掉」
      setMessages((prev) => (list.length ? list : prev))
      // 它可能刚用工具改过这张图：让画布自己对一次 revision（本地有没落盘的改动时会跳过）
      if (res && res.revision) Promise.resolve(onTurnApplied && onTurnApplied(res)).catch(() => {})
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setSending(false)
      setStopping(false)
    }
  }

  // 停止：真的 cancel 这一轮（宿主收尾后上面那个 agentChat 会带着已经写出的部分回来）
  const stopRun = async () => {
    if (stopping) return
    setStopping(true)
    try {
      await agentStop(mapId)
    } catch (e) {
      setStopping(false)
      setError(String(e.message || e))
    }
  }

  /**
   * 按「这一份材料」生成导图：只把这一份的正文（和它的图）交给模型。
   * 生成的进度、日志都显示在材料页；**不切到对话页、不写对话历史**。
   */
  const generate = async (material) => {
    if (!material) return
    if (run && !run.done) return
    setError('')
    try {
      await runAgent(mapId, '', material.id)
      setRun({ phase: 'starting', logs: [], done: false, materialId: material.id })
      poll()
    } catch (e) {
      setError(String(e.message || e))
    }
  }

  const running = run && !run.done
  const logs = (run && run.logs) || []
  const runMaterial = run && run.materialId ? materials.find((m) => m.id === run.materialId) : null

  /** 保存模型 / 思考等级：先乐观更新，宿主拒绝就退回原值并报错（不假装切了）。 */
  const saveModelChoice = async (next) => {
    const before = modelChoice
    setModelChoice(next)
    setModelBusy(true)
    try {
      const data = await saveModelConfig(mapId, next)
      if (data && data.choice) setModelChoice(data.choice)
    } catch (e) {
      setModelChoice(before)
      setError(String(e.message || e))
    } finally {
      setModelBusy(false)
    }
  }

  const changeModel = (key) => {
    const cut = String(key || '').indexOf('|')
    if (cut < 0) return
    const provider = key.slice(0, cut)
    const model = key.slice(cut + 1)
    // 换模型时思考档跟着换成这个模型的默认档（DeepSeek 就是「标准」），不拿上一个模型的档位硬套
    saveModelChoice({ provider, model, effort: defaultEffortFor(catalog, provider, model) })
  }

  const changeEffort = (effort) => {
    if (!modelChoice) return
    saveModelChoice({ ...modelChoice, effort })
  }

  /**
   * 模型 + 思考等级那一行。对话页和材料页共用，位置在页签下面。
   * 目录拿不到（老宿主 / 请求失败）就整条不显示；拿到了但空，显示一句「暂无可用模型」。
   */
  const modelBar = () => {
    const groups = (catalog && catalog.groups) || []
    // 还没拿到目录（老宿主 / 请求失败）就整条不显示；拿到了但一个模型都没有，明说一句
    if (!catalog) return null
    if (!groups.length) {
      return h(
        'div',
        { className: 'mmp-modelbar', 'data-empty': '1' },
        h('span', { className: 'mmp-mlabel' }, '模型'),
        h('span', { className: 'mmp-hint', style: { padding: 0 } }, '暂无可用模型（检查 DSH 的模型设置或登录状态）'),
      )
    }
    if (!modelChoice) return null
    const provider = modelChoice.provider
    const model = modelChoice.model
    const key = provider + '|' + model
    const defaultProvider = (catalog.default && catalog.default.provider) || ''
    // 菜单按 DSH 的提供方顺序：DeepSeek 账号在前、DeepSeek 在后，其余保持目录顺序。
    // 每个模型的几条路由都留在各自分组里（配额 / 凭据是分开的），不再拼「· 账号」后缀——分组标题已经说清了。
    const rank = (id) => (id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2)
    const menuGroups = [...groups]
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map((group) => ({
        key: group.id,
        label: providerTitle(group.id, group.name),
        items: (group.models || []).map((item) => ({
          value: group.id + '|' + item.id,
          label: item.name || item.id,
          hint: item.description || '',
          badge: modelBadge(group.id, item),
          provider: group.id,
          model: item.id,
        })),
      }))
      .filter((group) => group.items.length)
    const flat = menuGroups.flatMap((group) => group.items)
    const modelCount = new Map()
    flat.forEach((item) => modelCount.set(item.model, (modelCount.get(item.model) || 0) + 1))
    const current = flat.find((item) => item.value === key) || flat.find((item) => item.model === model) || null
    const effectiveProvider = current ? current.provider : provider
    const displayValue = current ? current.value : key
    const displayLabel = current ? current.label : model + '（已不可用）'
    // 收起状态也标一下「这条不是默认路由」，免得看不出走的是账号那套
    const routeTag =
      current && modelCount.get(current.model) > 1 && effectiveProvider !== defaultProvider
        ? providerShort(effectiveProvider, (groups.find((group) => group.id === effectiveProvider) || {}).name || effectiveProvider)
        : ''

    const efforts = effortsOf(catalog, provider, model)
    const effortIds = efforts.map((item) => item.id)
    const selectedEffort = modelChoice.effort || defaultEffortFor(catalog, provider, model)
    const effortItems = efforts.map((item) => ({ value: item.id, label: effortLabel(item), hint: item.description || '' }))
    if (modelChoice.effort && !effortIds.includes(modelChoice.effort)) {
      effortItems.push({ value: modelChoice.effort, label: effortLabel(modelChoice.effort) + '（不支持）' })
    }
    return h(
      'div',
      {
        className: 'mmp-modelbar',
        'data-busy': modelBusy ? '1' : undefined,
        'data-agent-model': displayValue,
        'data-agent-effort': modelChoice.effort || '',
        title: MODEL_HINT,
      },
      h(
        'div',
        { className: 'mmp-mfield model' },
        h('span', { className: 'mmp-mlabel' }, '模型'),
        h(SelectMenu, {
          value: displayValue,
          label: displayLabel,
          badge: current ? current.badge : '',
          tag: routeTag,
          groups: menuGroups,
          disabled: modelBusy,
          title: MODEL_HINT,
          onPick: changeModel,
        }),
      ),
      efforts.length
        ? h(
            'div',
            { className: 'mmp-mfield effort' },
            h('span', { className: 'mmp-mlabel' }, '思考'),
            h(SelectMenu, {
              value: selectedEffort,
              label: effortLabel(selectedEffort) || '默认',
              groups: [{ key: 'effort', items: effortItems }],
              disabled: modelBusy,
              align: 'right',
              title: '思考等级：和 DSH 一样，按模型公布的支持档位来；DeepSeek 默认「标准」',
              onPick: changeEffort,
            }),
          )
        : null,
    )
  }

  // 输入框上方那一行：告诉用户「这句话会带上你选中的卡」。
  // 不然它突然知道你说的是哪张，反而显得莫名其妙。
  const focusText = (focusCards || []).length ? (focusCards || []).map((card) => '「' + String(card.title || '') + '」').join('、') : ''

  // 最新一条 AI 回复（用户消息不算）：长文默认展开它，之前的自动收起
  const latestReplyId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i] && messages[i].role !== 'user') return messages[i].id
    }
    return ''
  }, [messages])

  const toggleExpanded = (id) => {
    setOpenOverrides((prev) => {
      const current = prev[id] === undefined ? id === latestReplyId : prev[id]
      return { ...prev, [id]: !current }
    })
  }

  /**
   * 材料卡上的那颗按钮：生成导图 → 生成中… → 已生成。
   * 大材料一次建不完（MAX_CHAPTERS）时是「继续生成」，接着建不会重复（宿主会跳过已长出子卡的章）。
   */
  const materialAction = (m) => {
    const generated = Boolean(m.generatedAt)
    const mine = Boolean(running && run && run.materialId === m.id)
    const doneAll = generated && !m.generatedPartial
    const label = mine ? '生成中…' : doneAll ? '已生成' : generated ? '继续生成' : '生成导图'
    const disabled = Boolean(busy) || Boolean(running) || doneAll || !m.chars
    const title = doneAll
      ? '这份材料已经生成过导图，不重复生成'
      : !m.chars
        ? '这份材料没有可读正文（图片或扫描件），不能生成'
        : generated
          ? '继续建剩下的章节，不会重复'
          : '只参考这一份材料生成导图'
    const note = mine
      ? '进度见下方'
      : doneAll
        ? m.generatedCards
          ? m.generatedCards + ' 张卡'
          : '已完成'
        : generated
          ? '还有 ' + (m.generatedRemaining || 0) + ' 章'
          : !m.chars
            ? '没有可读正文'
            : ''
    const noteClass = mine ? 'run' : doneAll ? 'ok' : generated ? 'warn' : ''
    return h(
      'div',
      { className: 'mmp-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'mmp-btn sm ' + (mine ? '' : doneAll ? 'ghost' : 'primary'),
          title,
          onClick: () => generate(m),
          disabled,
          style: compact ? { height: 36 } : null,
        },
        h(Icon, { name: 'spark', size: 13 }),
        h('span', null, label),
      ),
      note ? h('span', { className: 'mmp-note ' + noteClass }, note) : null,
    )
  }

  const tabBtn = (id, label, count) =>
    h(
      'button',
      {
        key: id,
        type: 'button',
        className: 'mmp-tab',
        'data-active': tab === id ? '1' : undefined,
        onClick: () => setTab(id),
      },
      h('span', null, label),
      typeof count === 'number' && count > 0 ? h('span', { className: 'mmp-tabcount' }, count) : null,
    )

  const alertBox = () =>
    error
      ? h(
          'div',
          { className: 'mmp-alert' },
          h(Icon, { name: 'help', size: 14 }),
          h('div', null, h('b', null, '出错了'), h('div', null, error), h('div', { className: 'mmp-hint', style: { marginTop: 3 } }, '详细原因：data/logs/agent.log')),
        )
      : null

  const materialCard = (m) => {
    const meta = [
      m.pages ? m.pages + ' 页' : '',
      m.chars ? m.chars + ' 字' : '',
      m.truncated ? '已截断（只存了前 ' + m.chars + ' 字）' : !m.fullChars && m.chars >= 20000 ? '旧版导入（可能只有前 2 万字，重新导入可读全文）' : '',
      m.note,
      fmtSize(m.size),
    ]
      .filter(Boolean)
      .join(' · ')
    const mine = Boolean(running && run && run.materialId === m.id)
    return h(
      'div',
      {
        key: m.id,
        className: 'mmp-card',
        'data-run': mine ? '1' : undefined,
        'data-done': m.generatedAt && !m.generatedPartial ? '1' : undefined,
        'data-partial': m.generatedAt && m.generatedPartial ? '1' : undefined,
      },
      h(
        'div',
        { className: 'mmp-card-top' },
        h('span', { className: 'mmp-kind' }, KIND_LABEL[m.kind] || m.kind),
        h('span', { className: 'mmp-name', title: m.name }, m.name),
        h(
          'button',
          {
            type: 'button',
            className: 'mmp-iconbtn danger',
            title: '移除这份材料',
            onClick: async () => {
              try {
                const data = await removeMaterial(mapId, m.id)
                setMaterials(data.materials || [])
              } catch (e) {
                setError(String(e.message || e))
              }
            },
          },
          h(Icon, { name: 'trash', size: 13 }),
        ),
      ),
      meta ? h('div', { className: 'mmp-meta' }, meta) : null,
      materialAction(m),
    )
  }

  const runPanel = () => {
    if (!run) return null
    const failed = run.phase === 'error'
    const done = run.done && !failed
    return h(
      'div',
      { style: { padding: '0 14px' } },
      h(
        'div',
        { className: 'mmp-run' },
        running ? h('div', { className: 'mmp-bar' }, h('i')) : null,
        h(
          'div',
          { className: 'mmp-runhead' },
          h(Icon, { name: 'spark', size: 13, color: failed ? '#ff9d9d' : done ? '#7fcf9f' : '#9ab6f5' }),
          h('b', null, runMaterial ? runMaterial.name : '生成导图'),
          h('span', { className: 'mmp-phase ' + (failed ? 'err' : done ? 'ok' : '') }, failed ? '失败' : done ? '完成' : phaseLabel(run.phase)),
          h('div', { style: { flex: '1 1 auto' } }),
          h('button', { type: 'button', className: 'mmp-iconbtn', title: '收起生成详情', onClick: () => setRun(null) }, h(Icon, { name: 'close', size: 12 })),
        ),
        h(
          'div',
          { className: 'mmp-runbody' },
          done
            ? h(
                'div',
                { className: 'mmp-runreason' },
                '+' + (run.cards || 0) + ' 张卡 · ' + (run.edges || 0) + ' 条连线' + (run.reason ? ' · ' + run.reason : ''),
              )
            : run.reason
              ? h('div', { className: 'mmp-runreason' }, run.reason)
              : null,
          run.error ? h('div', { className: 'mmp-runreason', style: { color: '#ff9d9d' } }, run.error) : null,
          logs.length
            ? h(
                'div',
                { className: 'mmp-logs' },
                logs.map((item, index) => h('div', { key: index, className: 'mmp-log' }, item.message)),
              )
            : null,
        ),
      ),
    )
  }

  const materialEmpty = () =>
    h(
      'div',
      { className: 'mmp-empty' },
      h('div', { className: 'mmp-empty-icon' }, h(Icon, { name: 'folder', size: 18 })),
      h('div', { className: 'mmp-empty-title' }, '还没有材料'),
      h('div', { className: 'mmp-empty-sub' }, '导入教案、课件、笔记或 PDF；每份材料都能单独生成导图。'),
    )

  const messageRow = (m, index) => {
    const isUser = m.role === 'user'
    const isExplain = m.kind === 'explain'
    const text = String(m.text || '').slice(0, 4000)
    const long = text.length > 220
    const open = openOverrides[m.id] === undefined ? m.id === latestReplyId : Boolean(openOverrides[m.id])
    const body = long && !open ? text.slice(0, 220).replace(/\s+\S*$/, '') + '…' : text

    // 解释提问：不占一个气泡，做成一条小标题行
    if (isExplain && isUser) {
      return h(
        'div',
        { key: m.id, className: 'mmp-explain-tag' },
        h('span', { className: 'mmp-badge' }, '解释'),
        h('span', { className: 'mmp-explain-title' }, String(m.title || m.cardId || '')),
      )
    }

    return h(
      'div',
      { key: m.id, className: 'mmp-row ' + (isUser ? 'user' : 'assistant') },
      isUser ? null : h('div', { className: 'mmp-avatar' }, h(Icon, { name: 'spark', size: 12 })),
      h(
        'div',
        { className: 'mmp-stack' },
        h(
          'div',
          { className: 'mmp-bubble ' + (isUser ? 'user' : isExplain ? 'explain' : 'assistant') },
          isExplain ? h('div', { className: 'mmp-explainhead' }, 'AI 解释', m.kept ? h('span', { className: 'mmp-badge' }, '已收进讲解') : null) : null,
          body,
          long
            ? h('button', { type: 'button', className: 'mmp-link', onClick: () => toggleExpanded(m.id) }, open ? '收起' : '展开全文 · ' + text.length + ' 字')
            : null,
        ),
        m.at ? h('div', { className: 'mmp-meta-line' }, fmtTime(m.at)) : null,
        isExplain && !m.kept && (onKeepExplain || onForgetExplain)
          ? h(
              'div',
              { className: 'mmp-actionsrow' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'mmp-btn ghost',
                  disabled: Boolean(acting),
                  onClick: async () => {
                    if (!onKeepExplain) return
                    setActing(m.id)
                    try {
                      await onKeepExplain(m)
                    } finally {
                      setActing('')
                    }
                  },
                },
                acting === m.id ? '处理中…' : '收进讲解',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'mmp-btn ghost danger',
                  disabled: Boolean(acting),
                  onClick: async () => {
                    if (!onForgetExplain) return
                    setActing(m.id)
                    try {
                      await onForgetExplain(m)
                    } finally {
                      setActing('')
                    }
                  },
                },
                '删掉这条',
              ),
            )
          : null,
      ),
    )
  }

  const emptyChat = () =>
    h(
      'div',
      { className: 'mmp-empty', style: { marginTop: 8, justifyItems: 'stretch' } },
      h('div', { className: 'mmp-empty-icon', style: { margin: '0 auto 2px' } }, h(Icon, { name: 'spark', size: 18 })),
      h('div', { className: 'mmp-empty-title', style: { textAlign: 'center' } }, '问它点什么'),
      h('div', { className: 'mmp-empty-sub', style: { textAlign: 'center' } }, '它会读这张图的材料和当前选中的卡，然后直接改图。'),
      h(
        'div',
        { style: { marginTop: 6, display: 'grid', gap: 6 } },
        ['把第三节整理成两个分支', '这张卡是什么意思', '用材料里那张图补个例子'].map((sample) =>
          h('button', { key: sample, type: 'button', className: 'mmp-sample', onClick: () => setInput(sample) }, sample),
        ),
      ),
    )

  const thinkingRow = () =>
    h(
      'div',
      { className: 'mmp-thinking' },
      h(
        'div',
        { className: 'mmp-thinking-row' },
        h('span', { className: 'mmp-dots' }, h('i'), h('i'), h('i')),
        h('span', { className: 'mmp-progress-text', 'data-agent-progress': '1' }, progressText(progress)),
        h('div', { style: { flex: '1 1 auto' } }),
        h(
          'button',
          {
            type: 'button',
            className: 'mmp-btn ghost',
            title: '停止这一轮（已经写进导图的内容会保留）',
            disabled: Boolean(stopping),
            onClick: stopRun,
          },
          stopping ? '停止中…' : '停止',
        ),
      ),
      progress && progress.text ? h('div', { className: 'mmp-thinking-sub' }, '· ' + String(progress.text).slice(-90)) : null,
    )

  return h(
    'div',
    {
      'data-mm-agent-panel': '1',
      'data-mm-sheet': compact ? '1' : undefined,
      style: {
        position: 'absolute',
        right: 0,
        top: 0,
        bottom: 0,
        // 窄屏：铺满整个编辑区。420px 的侧栏在 390px 屏幕上会把画布挤没
        width: compact ? '100%' : AGENT_PANEL_WIDTH,
        // 桌面：编辑区比 420 还窄时（比如导图开在很窄的容器里）不能再按 420 往外顶——
        // 绝对定位右贴边时超出的部分是**左边**，一裁就把每行开头的字切掉了。
        maxWidth: '100%',
        zIndex: 45,
        display: 'flex',
        flexDirection: 'column',
        background: compact ? '#16171c' : 'linear-gradient(180deg,#181a21 0%,#141519 100%)',
        borderLeft: compact ? 'none' : '1px solid ' + BORDER,
        color: TEXT,
        font: '13px/1.6 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
        boxShadow: compact ? 'none' : '-12px 0 32px rgba(0,0,0,.35)',
        // 键盘弹起时输入区不要被挡：整列用 dvh 兜住（不支持 dvh 的老浏览器退回 100%）
        height: compact ? '100dvh' : undefined,
      },
    },
    h('style', null, PANEL_CSS),

    h(
      'div',
      { className: 'mmp-head' },
      h('div', { className: 'mmp-logo' }, h(Icon, { name: 'spark', size: 16 })),
      h('div', { className: 'mmp-headtext' }, h('div', { className: 'mmp-title' }, 'Agent'), h('div', { className: 'mmp-sub' }, '读材料 · 改这张图')),
      h(
        'div',
        { className: 'mmp-headright' },
        session && session.sessionId
          ? h(
              'span',
              {
                'data-agent-session': session.sessionId,
                'data-agent-mode': mode || 'session',
                'data-agent-turns': String(session.turns || 0),
                className: 'mmp-session',
                title:
                  (mode === 'fallback' ? '降级：一次性问答' : '真会话') + ' · 已聊 ' + (session.turns || 0) + ' 轮 · ' + session.sessionId,
              },
              h('i', { style: { background: mode === 'fallback' ? '#e0a33a' : '#4bbf7a' } }),
              mode === 'fallback' ? '降级' : '会话',
            )
          : null,
        h('button', { type: 'button', className: 'mmp-close', onClick: onClose, title: '收起面板' }, h(Icon, { name: 'close', size: 14 })),
      ),
    ),

    h('div', { className: 'mmp-tabs' }, tabBtn('chat', '对话'), tabBtn('material', '材料', materials.length)),

    modelBar(),

    tab === 'material'
      ? h(
          'div',
          { className: 'mmp-pane' },
          h(
            'div',
            { className: 'mmp-toolbar' },
            h(
              'button',
              {
                type: 'button',
                className: 'mmp-btn primary',
                disabled: Boolean(busy) || Boolean(running),
                onClick: () => fileRef.current && fileRef.current.click(),
                style: compact ? { height: 38 } : null,
              },
              h(Icon, { name: 'plus', size: 14 }),
              h('span', null, '导入材料'),
            ),
            h('input', {
              ref: fileRef,
              type: 'file',
              multiple: true,
              accept: MATERIAL_ACCEPT,
              style: { display: 'none' },
              onChange: (e) => {
                const files = [...(e.target.files || [])]
                e.target.value = ''
                if (files.length) upload(files)
              },
            }),
            h(
              'div',
              { className: 'mmp-toolmeta' },
              h('b', null, materials.length ? '已导入 ' + materials.length + ' 份' : '还没有材料'),
              h('div', { className: 'mmp-hint' }, MATERIAL_LABEL),
            ),
          ),
          h(
            'div',
            { className: 'mmp-hint', style: { padding: '0 14px 8px', display: 'flex', alignItems: 'center', gap: 8 } },
            '视频（mp4 / mov / webm）暂不支持',
            busy ? h('span', { style: { color: '#8fb4ff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, busy) : null,
            h('div', { style: { flex: '1 1 auto' } }),
            catalog && (catalog.groups || []).length ? h('span', { title: MODEL_HINT, style: { whiteSpace: 'nowrap' } }, '生成用上面的模型') : null,
          ),
          h(
            'div',
            { className: 'mmp-scroll', style: { padding: '2px 14px 10px' } },
            materials.length ? materials.map((m) => materialCard(m)) : materialEmpty(),
          ),
          runPanel(),
          error ? h('div', { style: { padding: '0 14px' } }, alertBox()) : null,
        )
      : h(
          'div',
          { className: 'mmp-chat' },
          h(
            'div',
            { ref: scrollRef, className: 'mmp-thread' },
            messages.length === 0
              ? emptyChat()
              : [
                  total > messages.length
                    ? h(
                        'div',
                        { key: 'load-older', className: 'mmp-older' },
                        h('span'),
                        h(
                          'button',
                          { type: 'button', onClick: loadOlder, disabled: olderBusy, title: '历史完整保存在这张图里，这里只是没一次全部铺开' },
                          olderBusy ? '载入中…' : '更早的 ' + (total - messages.length) + ' 条',
                        ),
                        h('span'),
                      )
                    : null,
                  ...messages.map((m, index) => messageRow(m, index)),
                ],
            pending && pending.status === 'running'
              ? h(
                  'div',
                  { className: 'mmp-thinking pending' },
                  h(
                    'div',
                    { className: 'mmp-thinking-row' },
                    h('span', { className: 'mmp-dots' }, h('i'), h('i'), h('i')),
                    h('span', null, '正在解释「' + String(pending.title || '这张卡').slice(0, 30) + '」'),
                  ),
                )
              : null,
            sending ? thinkingRow() : null,
          ),
          error ? h('div', { style: { padding: '0 14px 8px' } }, alertBox()) : null,
          h(
            'div',
            { className: 'mmp-composer' },
            focusText
              ? h(
                  'div',
                  {
                    'data-agent-focus': '1',
                    className: 'mmp-focus',
                    title: '这句会带上你当前选中的卡片，说「这张卡 / 它」时它就知道是哪张',
                  },
                  '当前选中：',
                  h('b', null, (focusCards || []).map((card) => '「' + String(card.title || '') + '」').join('、')),
                )
              : null,
            h(
              'div',
              { className: 'mmp-inputwrap' },
              h('textarea', {
                value: input,
                onChange: (e) => setInput(e.target.value),
                onKeyDown: (e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                },
                placeholder: '问点什么…',
                rows: 2,
                style: {
                  // 手机上 <16px 的输入框会触发 iOS 自动放大整页，而且缩不回去
                  fontSize: compact ? 16 : 12.5,
                },
              }),
              h(
                'button',
                { type: 'button', className: 'mmp-send', onClick: send, disabled: sending || !input.trim(), title: '发送（Enter）', style: compact ? { height: 38 } : null },
                sending ? '…' : '发送',
              ),
            ),
            h('div', { className: 'mmp-inputhint' }, 'Enter 发送 · Shift+Enter 换行'),
          ),
        ),
  )
}
