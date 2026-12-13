/**
 * 题解 / 解答支线 / 出题 的**纯逻辑**自检（不联网、不要模型、几秒跑完）。
 *
 * 覆盖：
 *  1) 标签改名：`题解` 在类型组里、`题目` 不在；图例顺序（五种类型在前、易错最后）；宿主的 `CARD_TAGS` 同步
 *  2) 支线第 5 种「解答」：单箭头实线、颜色＝题解标签色；种类名表 / 列表；未知 type 回落默认种类
 *  3) 题解对的落盘形状（`/quiz/keep` 与 AI 建图共用 `applyPlan`）：
 *     题目卡挂锚点、答案卡零主干边、只有一条 type:'answer' 的支线、图写进正文、临时字段不落盘
 *  4) 自动排版：五种样式下答案卡都会借题目卡的位置（不是独立的根），且两两不重叠
 *  5) `solveRole`：题目 / 答案 / 只打了标签 / 无关卡片
 *  6) `quizInstruction`：上下文、材料、难度约束、JSON 契约；空上下文不炸
 *
 * 不覆盖：`/quiz/start` 本身（要真模型），见 tools/verify-solve.mjs 的注释。
 */
import { applyPlan, applyCardUpdates, buildContext, CARD_TAGS } from '../src/host/agent.js'
import { BRANCH_TYPES, BRANCH_LIST, branchTypeOf, edgeChipText, isTrunkEdge } from '../src/client/edges.js'
import { solveRole, quizInstruction } from '../src/host/prompts.js'
import { layoutCards, LAYOUT_STYLES } from '../src/client/layouts.js'
import { TAG_COLORS, TAG_SINGLE, TAG_EXTRA } from '../src/client/theme.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

/* ---------------------------------------------------- 1. 标签改名 */

check('类型组里有「题解」', TAG_SINGLE.includes('题解'), JSON.stringify(TAG_SINGLE))
check('类型组里没有「题目」', !TAG_SINGLE.includes('题目'))
check('题解颜色没变（#e46bb0）', TAG_COLORS['题解'] === '#e46bb0', TAG_COLORS['题解'])
check('老名字「题目」不再有颜色', TAG_COLORS['题目'] === undefined)

const legendOrder = Object.keys(TAG_COLORS)
check('图例里题解排在易错前面', legendOrder.indexOf('题解') >= 0 && legendOrder.indexOf('题解') < legendOrder.indexOf(TAG_EXTRA), legendOrder.join('/'))
check('易错仍是图例最后一项', legendOrder[legendOrder.length - 1] === TAG_EXTRA, legendOrder[legendOrder.length - 1])
check('五种类型都在图例里', TAG_SINGLE.every((name) => legendOrder.includes(name)), legendOrder.join('/'))

check('宿主白名单里是「题解」', CARD_TAGS.includes('题解'), JSON.stringify(CARD_TAGS))
check('宿主白名单里没有「题目」', !CARD_TAGS.includes('题目'))

const tagUpdates = applyCardUpdates([{ id: 'c1', level: 0, text: '例 3 求根', tags: [], collapsed: false }], [{ id: 'c1', tags: ['题解'] }])
const tagged = tagUpdates.cards.find((c) => c.id === 'c1')
check('mindmap_update 能写「题解」', JSON.stringify(tagged.tags) === '["题解"]', JSON.stringify(tagged.tags))

const legacyTag = applyCardUpdates([{ id: 'c1', level: 0, text: 'x', tags: [], collapsed: false }], [{ id: 'c1', tags: ['题目'] }])
check('「题目」进不了白名单（改名后不识别）', JSON.stringify(legacyTag.cards[0].tags) === '[]', JSON.stringify(legacyTag.cards[0].tags))

/* ---------------------------------------------------- 2. 支线第 5 种 */

check('支线正好五种', BRANCH_TYPES.length === 5, 'len=' + BRANCH_TYPES.length)
const answerType = BRANCH_TYPES.find((t) => t.id === 'answer')
check('有 answer 这一种，名字是「解答」', Boolean(answerType) && answerType.name === '解答', answerType && answerType.name)
check('解答是单箭头', answerType && answerType.arrow === 'single', answerType && answerType.arrow)
check('解答是实线', answerType && answerType.dash === null, String(answerType && answerType.dash))
check('解答颜色＝题解标签色', answerType && answerType.color === TAG_COLORS['题解'], answerType && answerType.color)
check('种类清单里有「解答」', BRANCH_LIST.includes('解答'), BRANCH_LIST)

const answerEdge = { id: 'e1', from: 'q', to: 'a', kind: 'branch', type: 'answer', dir: 'fwd' }
check('branchTypeOf 认出解答', branchTypeOf(answerEdge).id === 'answer')
check('解答支线不是主干', isTrunkEdge(answerEdge) === false)
check('线上标注是「→ 解答」', edgeChipText(answerEdge) === '→ 解答', edgeChipText(answerEdge))
const flipAnswer = { ...answerEdge, dir: 'back' }
check('朝向翻过来标注跟着变', edgeChipText(flipAnswer) === '← 解答', edgeChipText(flipAnswer))
check('未知 type 回落默认种类（关联）', branchTypeOf({ id: 'e2', from: 'a', to: 'b', kind: 'branch', type: 'nope' }).id === 'relate')

/* ---------------------------------------------------- 3. 题解对的落盘形状 */

const doc = {
  version: 1,
  id: 'mm_test',
  title: '题解自检',
  cards: [
    { id: 'root', level: 1, type: 'card', x: 0, y: 0, w: 300, h: 64, text: '# 二次函数', tags: [], createdBy: 'user' },
    { id: 'kp', level: 2, type: 'card', x: 420, y: 0, w: 300, h: 64, text: '## 顶点式', tags: ['公式'], createdBy: 'user' },
  ],
  edges: [{ id: 'e0', from: 'root', to: 'kp', kind: 'tree', label: null }],
}

const question = '例 3 已知抛物线顶点为 (2,3)，且过点 (0,7)，求解析式。'
const answerText = '设 y=a(x-2)²+3\n代入 (0,7) 得 a=1\n所以 y=(x-2)²+3'
const keepPlan = {
  mode: 'merge',
  attachTo: 'kp',
  cards: [
    { key: 'quiz-q', text: question + '\n\n![](assets/gen-q.svg)', tags: ['题解'], parent: null },
    { key: 'quiz-a', text: answerText, tags: ['题解'], parent: 'none' },
  ],
  edges: [{ from: 'quiz-q', to: 'quiz-a', kind: 'branch', type: 'answer' }],
  reason: '出题',
}
const applied = applyPlan({ ...doc, cards: doc.cards.map((c) => ({ ...c })), edges: doc.edges.map((e) => ({ ...e })) }, keepPlan, { context: buildContext(doc) })
const q = applied.cards.find((c) => c.text.includes('求解析式'))
const a = applied.cards.find((c) => c.text.includes('设 y=a'))

check('题目卡落盘', Boolean(q))
check('答案卡落盘', Boolean(a))
check('两张卡都打「题解」', q && a && JSON.stringify(q.tags) === '["题解"]' && JSON.stringify(a.tags) === '["题解"]', JSON.stringify([q && q.tags, a && a.tags]))
check('题目卡挂在知识点下面（主干）', Boolean(q) && applied.edges.some((e) => e.kind === 'tree' && e.from === 'kp' && e.to === q.id))
check('答案卡没有主干边', Boolean(a) && !applied.edges.some((e) => e.kind === 'tree' && e.to === a.id))
const answerEdges = applied.edges.filter((e) => e.kind === 'branch')
check('只有一条解答支线', answerEdges.length === 1, JSON.stringify(answerEdges.map((e) => e.type)))
check('支线方向是 题目 → 答案', answerEdges.length === 1 && answerEdges[0].from === q.id && answerEdges[0].to === a.id)
check('支线种类写进文件（type:"answer"）', answerEdges.length === 1 && answerEdges[0].type === 'answer', JSON.stringify(answerEdges[0]))
check('图写进题目卡正文（不走 figure）', Boolean(q) && q.text.includes('![](assets/gen-q.svg)') && q.type === 'card', q && q.type)
check('临时字段不落盘', Boolean(a) && !Object.keys(a).some((k) => k.startsWith('_')), a && Object.keys(a).filter((k) => k.startsWith('_')).join(','))
check('估算位置：答案在题目右边一列', Boolean(q && a) && a.x > q.x, q && a ? q.x + ' → ' + a.x : '')

/* 其它种类 / 老格式也照旧 */
const mixed = applyPlan({ cards: [], edges: [] }, {
  mode: 'new',
  cards: [
    { key: 'k1', text: '起点' },
    { key: 'k2', text: '推导出来的' },
    { key: 'k3', text: '随便相关' },
  ],
  edges: [
    { from: 'k1', to: 'k2', kind: 'branch', type: 'derive' },
    { from: 'k1', to: 'k3', kind: 'related' },
  ],
})
check('其它支线种类照旧落 type', mixed.edges.some((e) => e.kind === 'branch' && e.type === 'derive'), JSON.stringify(mixed.edges.map((e) => e.type)))
check('只有 kind:"related" 的老格式仍写 related', mixed.edges.some((e) => e.kind === 'related' && !e.type), JSON.stringify(mixed.edges.map((e) => e.kind)))

/* ---------------------------------------------------- 4. 自动排版：答案卡借题目卡的位置 */

const layoutCards_ = [
  { id: 'r', level: 1, type: 'card', x: 0, y: 0, w: 260, h: 56, text: '# 根' },
  { id: 'k1', level: 2, type: 'card', x: 420, y: -120, w: 260, h: 56, text: '## 知识点一' },
  { id: 'k2', level: 2, type: 'card', x: 420, y: 60, w: 260, h: 56, text: '## 知识点二' },
  { id: 'k3', level: 2, type: 'card', x: 420, y: 240, w: 260, h: 56, text: '## 知识点三' },
  { id: 'q1', level: 0, type: 'card', x: 840, y: -120, w: 300, h: 90, text: '例 1 求顶点' },
  { id: 'a1', level: 0, type: 'card', x: 1180, y: -120, w: 300, h: 90, text: '配方得顶点' },
]
const layoutEdges = [
  { id: 't1', from: 'r', to: 'k1', kind: 'tree', label: null },
  { id: 't2', from: 'r', to: 'k2', kind: 'tree', label: null },
  { id: 't3', from: 'r', to: 'k3', kind: 'tree', label: null },
  { id: 't4', from: 'k1', to: 'q1', kind: 'tree', label: null },
  { id: 'b1', from: 'q1', to: 'a1', kind: 'branch', type: 'answer' },
]
const sizes = new Map(layoutCards_.map((c) => [c.id, { w: c.w, h: c.h }]))
const overlaps = (p, q2) => {
  const A = { x: p.x, y: p.y, w: sizes.get(p.id).w, h: sizes.get(p.id).h }
  const B = { x: q2.x, y: q2.y, w: sizes.get(q2.id).w, h: sizes.get(q2.id).h }
  return A.x < B.x + B.w - 1 && B.x < A.x + A.w - 1 && A.y < B.y + B.h - 1 && B.y < A.y + A.h - 1
}
for (const style of LAYOUT_STYLES) {
  const pos = layoutCards(style.id, layoutCards_.map((c) => ({ ...c })), layoutEdges, sizes)
  const all = layoutCards_.every((c) => pos.has(c.id) && Number.isFinite(pos.get(c.id).x) && Number.isFinite(pos.get(c.id).y))
  check('排版 ' + style.id + '：每张卡都有坐标', all)
  let bad = ''
  for (let i = 0; i < layoutCards_.length; i += 1) {
    for (let j = i + 1; j < layoutCards_.length; j += 1) {
      const p = { id: layoutCards_[i].id, ...pos.get(layoutCards_[i].id) }
      const q2 = { id: layoutCards_[j].id, ...pos.get(layoutCards_[j].id) }
      if (overlaps(p, q2)) bad = p.id + '×' + q2.id
    }
  }
  check('排版 ' + style.id + '：卡片两两不重叠', bad === '', bad)
}
// 「向右展开」里答案卡会借题目卡的位置切成子卡；没有那条解答支线时它不借位
const rightPos = layoutCards('right', layoutCards_.map((c) => ({ ...c })), layoutEdges, sizes)
check('向右展开：答案卡不是独立的根（排在根右边）', rightPos.get('a1').x > 0, 'x=' + rightPos.get('a1').x)
check('向右展开：答案卡在题目卡右边一列', rightPos.get('a1').x > rightPos.get('q1').x, rightPos.get('q1').x + ' → ' + rightPos.get('a1').x)
const orphanPos = layoutCards('right', layoutCards_.map((c) => ({ ...c })), layoutEdges.filter((e) => e.id !== 'b1'), sizes)
// 2026-12-13 起：没有连线的散卡不再被「当成一根从头排」（那样会把它从原地搬走），
// 而是留在自己原来的位置（a1 的 x 就是夹具里的 1180，整张图的最小 x 是根卡的 0）
check('没有解答支线时它不借题目的位置（留在原地）', orphanPos.get('a1').x === layoutCards_.find((c) => c.id === 'a1').x, 'x=' + orphanPos.get('a1').x)

/* ---------------------------------------------------- 5. solveRole */

const pairCards = [
  { id: 'q1', text: '例 1 求顶点', tags: ['题解'] },
  { id: 'a1', text: '配方得顶点', tags: ['题解'] },
  { id: 'lonely', text: '只有标签没有答案', tags: ['题解'] },
  { id: 'plain', text: '普通卡', tags: [] },
]
const pairEdges = [{ id: 'b1', from: 'q1', to: 'a1', kind: 'branch', type: 'answer' }]
check('题目卡 → question', solveRole(pairCards[0], pairEdges).role === 'question', JSON.stringify(solveRole(pairCards[0], pairEdges)))
check('答案卡 → answer', solveRole(pairCards[1], pairEdges).role === 'answer', JSON.stringify(solveRole(pairCards[1], pairEdges)))
check('题目卡带出答案卡 id', solveRole(pairCards[0], pairEdges).otherId === 'a1')
check('答案卡带出题目卡 id', solveRole(pairCards[1], pairEdges).otherId === 'q1')
check('只打标签没配对 → tagged', solveRole(pairCards[2], pairEdges).role === 'tagged', JSON.stringify(solveRole(pairCards[2], pairEdges)))
check('无关卡片 → null', solveRole(pairCards[3], pairEdges) === null)
check('空卡片不炸', solveRole(null, pairEdges) === null)
check('主干边不算解答关系', solveRole({ id: 'q1', tags: [] }, [{ id: 'x', from: 'q1', to: 'a1', kind: 'tree' }]) === null)

/* ---------------------------------------------------- 6. quizInstruction */

const instruction = quizInstruction({
  docTitle: '二次函数',
  card: { id: 'kp', text: '## 顶点式 y=a(x-h)²+k', tags: ['公式'] },
  group: [{ id: 'q1', relation: '主干 · 子卡', text: '例 1 求顶点坐标' }],
  relations: '主干：kp → q1',
  materialText: '材料原话：顶点式 y=a(x-h)²+k',
})
check('指令里带卡片正文', instruction.includes('顶点式 y=a(x-h)²+k'))
check('指令里带周围知识与关系名', instruction.includes('主干 · 子卡') && instruction.includes('例 1 求顶点坐标'))
check('指令里带关系清单', instruction.includes('主干：kp → q1'))
check('指令里带材料', instruction.includes('材料原话'))
check('指令要求正常难度', instruction.includes('难度正常'))
check('指令要求只考上下文', instruction.includes('只考上面这些卡片讲到的'))
check('指令给出 JSON 契约', instruction.includes('"question"') && instruction.includes('"answer"') && instruction.includes('"figure"'))
check('指令说明不需要图就写 null', instruction.includes('figure 写 null') || instruction.includes('写 null'))
check('指令限制 SVG 内容（禁脚本/外链）', instruction.includes('script') && instruction.includes('foreignObject'))
check('指令要求题干自足', instruction.includes('如图'))

const noMaterial = quizInstruction({ docTitle: '空图', card: { id: 'x', text: '只有一张卡', tags: ['概念'] }, group: [], relations: '' })
check('没有材料时明确说明', noMaterial.includes('没有导入材料'))
check('没有邻居时也给出占位', noMaterial.includes('周围没有别的卡'))
check('缺参数不抛错', typeof noMaterial === 'string' && noMaterial.length > 0)

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1
