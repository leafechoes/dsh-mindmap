/** 学习视角纯逻辑的单测（不依赖浏览器）。 */
import { DEFAULT_MODE, MODES, buildPath, depthLimit, dueCards, formatDue, learningView, masteryStats, normalizeMode, rankOf, scheduleReview, visibleEdges } from '../src/client/learn.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

// 层级由 level 推出来：1/2/3 = 一/二/三级标题，正文卡 = 第 4 层
const cards = [
  { id: 'r', level: 1, y: 0 },
  { id: 'a', level: 2, y: 100 },
  { id: 'a1', level: 3, y: 100 },
  { id: 'a2', level: 0, y: 200 },
  { id: 'b', level: 1, y: 300, collapsed: true },
  { id: 'b1', level: 0, y: 300, state: 'review' },
  { id: 'b2', level: 0, y: 400, state: 'mastered' },
  { id: 'c', level: 0, y: 500, state: 'doubt' },
]
const edges = [
  { from: 'r', to: 'a', kind: 'tree' },
  { from: 'a', to: 'a1', kind: 'tree' },
  { from: 'a1', to: 'a2', kind: 'tree' },
  { from: 'r', to: 'b', kind: 'tree' },
  { from: 'b', to: 'b1', kind: 'tree' },
  { from: 'b1', to: 'b2', kind: 'tree' },
  { from: 'a', to: 'c', kind: 'related' },
]

check('四档的 id 与名字', MODES.map((m) => m.id + ':' + m.label).join(',') === 'skeleton:一级,outline:二级,deep:三级,full:全文')
check('默认档是全文', DEFAULT_MODE === 'full' && normalizeMode(undefined) === 'full')
check('老档位迁移（overview→一级，detail/derive→全文）', normalizeMode('overview') === 'skeleton' && normalizeMode('detail') === 'full' && normalizeMode('derive') === 'full')
check('乱写的档位落到全文', normalizeMode('whatever') === 'full')

check('层级由 level 推出（正文=4，4–6 级标题并到 3 级）', rankOf({ level: 0 }) === 4 && rankOf({}) === 4 && rankOf({ level: 2 }) === 2 && rankOf({ level: 5 }) === 3)

check('depth limit per mode', depthLimit('skeleton') === 1 && depthLimit('outline') === 2 && depthLimit('deep') === 3 && depthLimit('full') === 4)

const skeleton = learningView(cards, edges, { mode: 'skeleton' })
check(
  'skeleton keeps only level 1',
  !skeleton.visible.has('a') && !skeleton.visible.has('a1') && !skeleton.visible.has('a2') && skeleton.visible.has('r') && skeleton.visible.has('b'),
  [...skeleton.visible].join(','),
)

const outline = learningView(cards, edges, { mode: 'outline' })
check('outline adds level 2 but not 3', outline.visible.has('a') && !outline.visible.has('a1'))

const deep = learningView(cards, edges, { mode: 'deep' })
check('deep shows level 3', deep.visible.has('a1'))

const full = learningView(cards, edges, { mode: 'full' })
check('full shows body cards (level 0)', full.visible.has('a2') && full.visible.has('c'))

check('collapsed card hides its whole subtree', full.visible.has('b') && !full.visible.has('b1') && !full.visible.has('b2'))
check('collapse count reports points', full.collapseCount.get('b') === 2, String(full.collapseCount.get('b')))

check('outline hint counts hidden children', outline.detailCount.get('a') === 1, String(outline.detailCount.get('a') || 0))

const shown = visibleEdges(edges, full.visible)
check('edges with hidden endpoint dropped', shown.every((e) => full.visible.has(e.from) && full.visible.has(e.to)) && shown.length === 5, 'edges=' + shown.length)

const path = buildPath(cards, edges, { mode: 'full' })
check('path starts at root and skips collapsed subtree', path[0] === 'r' && !path.includes('b1'), path.join('>'))
check('path covers every visible card once', new Set(path).size === path.length && path.length === full.visible.size, 'len=' + path.length)

const stats = masteryStats(cards)
check('mastery stats', stats.mastered === 1 && stats.review === 1 && stats.doubt === 1 && stats.none === 1, JSON.stringify(stats))

/* ---------------------------------------------------------------- 路径顺序 */

const diffPath = buildPath(cards, edges, { mode: 'full', order: 'mastery' })
check('mastery order puts the doubtful card first', diffPath[0] === 'c', diffPath.join('>'))
check('mastery order keeps tree order within a tier', diffPath.indexOf('r') < diffPath.indexOf('a2') && diffPath.indexOf('a') < diffPath.indexOf('a1'), diffPath.join('>'))
check('mastery order still covers every visible card', new Set(diffPath).size === full.visible.size && diffPath.length === full.visible.size)

const mCards = [
  { id: 'mn', level: 0, y: 0, state: 'none' },
  { id: 'md', level: 0, y: 100, state: 'doubt' },
  { id: 'mm', level: 0, y: 200, state: 'mastered' },
  { id: 'mo', level: 0, y: 300, state: 'review', review: { due: 1_600_000_000_000 } },
  { id: 'mf', level: 0, y: 400, state: 'review', review: { due: 1_800_000_000_000 } },
]
const mPath = buildPath(mCards, [], { mode: 'full', order: 'mastery' })
check('mastery: doubt（含旧 review）→ 没评过 → 已掌握', mPath.join('>') === 'md>mo>mf>mn>mm', mPath.join('>'))

const depCards = [
  { id: 'x', level: 0, y: 0, text: '基础' },
  { id: 'y', level: 0, y: 100, text: '进阶' },
  { id: 'z', level: 0, y: 200, text: '应用' },
]
const depEdges = [
  { from: 'x', to: 'y', kind: 'related', label: '依赖' },
  { from: 'y', to: 'z', kind: 'related', label: '前置' },
]
const depPath = buildPath(depCards, depEdges, { mode: 'full', order: 'dependency' })
check('dependency order follows prerequisite labels', depPath.join('>') === 'x>y>z', depPath.join('>'))

const loosePath = buildPath(depCards, depEdges, { mode: 'full', order: 'tree' })
check('tree order stays by position when no hierarchy', loosePath.length === 3)

/* ---------------------------------------------------------------- 间隔重复 */

const T0 = 1_700_000_000_000
const first = scheduleReview(null, 'mastered', T0)
check('first mastered → 1 day', first.interval === 1 && first.due === T0 + 86400000, JSON.stringify(first))

const second = scheduleReview(first, 'mastered', T0 + 86400000)
check('second mastered grows interval', second.interval > first.interval && second.due > T0 + 86400000, 'interval=' + second.interval)

const hard = scheduleReview(second, 'review', T0)
check('review verdict halves interval and lowers ease', hard.interval < second.interval && hard.ease < second.ease, JSON.stringify(hard))

const doubt = scheduleReview(second, 'doubt', T0)
check('doubt schedules in ~10 minutes', doubt.interval === 0 && doubt.due === T0 + 600000, JSON.stringify(doubt))

const dueNow = dueCards(
  [
    { id: 'a', state: 'mastered', review: { due: T0 - 1000 } },
    { id: 'b', state: 'review', review: { due: T0 + 86400000 } },
    { id: 'c', state: 'none' },
    { id: 'd', state: 'doubt' },
  ],
  T0,
)
check('due list honours due time and legacy rows', dueNow.map((c) => c.id).join('') === 'ad', dueNow.map((c) => c.id).join(','))

check('formatDue reads naturally', formatDue(T0 + 600000, T0).includes('10 分钟') && formatDue(T0 + 3 * 86400000, T0).includes('3 天'), formatDue(T0 + 600000, T0) + ' / ' + formatDue(T0 + 3 * 86400000, T0))

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1

