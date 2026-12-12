/** applyPlan 的标题层级与落图语义（P2 管线与会话 Agent 共用）+ applyCardUpdates（mindmap_update）。 */
import { applyPlan, applyCardUpdates, buildContext } from '../src/host/agent.js'
import { updateCards } from '../src/host/sessionAgent.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const doc = {
  version: 1,
  id: 'mm_test',
  title: '测试图',
  cards: [{ id: 'root', level: 1, type: 'card', x: 0, y: 0, w: 320, h: 64, text: '# 测试图', createdBy: 'user' }],
  edges: [],
}

const plan = {
  mode: 'merge',
  cards: [
    { key: 'a', parent: 'root', text: '## 只写井号的标题卡' },
    { key: 'b', parent: 'a', text: '普通卡正文', level: 0 },
    { key: 'c', parent: 'b', text: '### 显式井号 + level=0 冲突', level: 0 },
  ],
  edges: [],
}

const applied = applyPlan(structuredClone(doc), plan, { context: buildContext(doc) })
const byText = (needle) => applied.cards.find((c) => c.text.includes(needle))

const a = byText('只写井号的标题卡')
check('level inferred from ## when omitted', a && a.level === 2, 'level=' + (a && a.level))
check('heading text keeps its hashes', a && a.text.startsWith('## '), JSON.stringify(a && a.text))

const b = byText('普通卡正文')
check('plain card stays level 0', b && b.level === 0, 'level=' + (b && b.level))

const c = byText('显式井号')
check('explicit level 0 strips hashes', c && c.level === 0 && !c.text.startsWith('#'), JSON.stringify(c && c.text))

check('one tree edge per card with a parent', applied.stats.edges === 3, 'edges=' + applied.stats.edges)
const ids = new Set(applied.cards.map((card) => card.id))
check(
  'edges land on new cards and may start at an existing one',
  applied.edges.every((e) => ids.has(e.to) && (ids.has(e.from) || e.from === 'root')),
)

const layout = applied.cards.find((card) => card.id === a.id)
const deeper = applied.cards.find((card) => card.id === b.id)
check('child is placed right of its parent', deeper.x > layout.x, `${layout.x} → ${deeper.x}`)

const newRoot = applyPlan(structuredClone(doc), { mode: 'new', cards: [{ key: 'x', text: '另起一套' }] }, { context: buildContext(doc) })
check('mode new ignores attachTo', newRoot.mode === 'new' && newRoot.attachTo === null, JSON.stringify(newRoot.attachTo))

/* ---------------------------------------------------- applyCardUpdates（改已有卡） */

const baseCards = [
  { id: 'c1', level: 2, type: 'card', text: '## 光合作用', tags: ['概念'], collapsed: false },
  { id: 'c2', level: 0, type: 'card', text: '叶绿体里进行', tags: [], collapsed: false },
]

const u1 = applyCardUpdates(baseCards, [{ id: 'c1', level: 9 }])
const c1 = u1.cards.find((c) => c.id === 'c1')
check('级别夹到 0..3（正文是第 4 层，不靠 level 表达）', c1.level === 3 && c1.text === '### 光合作用', `level=${c1.level} text=${c1.text}`)
check('改级别记进 updated', u1.updated.length === 1 && u1.updated[0].fields.includes('级别'), JSON.stringify(u1.updated[0]))

const uDepth = applyCardUpdates(baseCards, [{ id: 'c2', depth: 3 }])
check('depth 不再进白名单（传了也不改）', uDepth.updated.length === 0 && !('depth' in uDepth.cards.find((c) => c.id === 'c2')), JSON.stringify(uDepth.skipped))

const u2 = applyCardUpdates(baseCards, [{ id: 'nope', text: 'x' }])
check('未知 id 进 skipped', u2.skipped.length === 1 && u2.skipped[0].reason.includes('没有这张卡'), JSON.stringify(u2.skipped[0]))

const u3 = applyCardUpdates(baseCards, [{ id: 'c2', text: '### 叶绿体' }])
const c3 = u3.cards.find((c) => c.id === 'c2')
check('改正文时按井号推级别', c3.level === 3 && c3.text === '### 叶绿体', `level=${c3.level} text=${c3.text}`)

const u4 = applyCardUpdates(baseCards, [{ id: 'c2', level: 2 }])
const c4 = u4.cards.find((c) => c.id === 'c2')
check('只改级别时同步正文井号', c4.level === 2 && c4.text === '## 叶绿体里进行', JSON.stringify(c4.text))

const u5 = applyCardUpdates(baseCards, [{ id: 'c2', tags: ['公式', '公式', '乱写', '例子'] }])
const c5 = u5.cards.find((c) => c.id === 'c2')
check('标签只留白名单并去重', JSON.stringify(c5.tags) === JSON.stringify(['公式', '例子']), JSON.stringify(c5.tags))

const u6 = applyCardUpdates(baseCards, [{ id: 'c2', text: '   ' }])
check('正文不许改成空', u6.updated.length === 0 && u6.skipped[0].reason.includes('不能改成空'), JSON.stringify(u6.skipped))

const u7 = applyCardUpdates(baseCards, [{ id: 'c2', text: '叶绿体里进行' }])
check('值没变化就不写', u7.updated.length === 0 && u7.skipped[0].reason === '值没变化', JSON.stringify(u7.skipped))

const u8 = applyCardUpdates(baseCards, [
  { id: 'c2', tags: ['公式'] },
  { id: 'c2', tags: ['例子'] },
])
check('同批同 id 只算最后一条', u8.updated.length === 1 && JSON.stringify(u8.cards.find((c) => c.id === 'c2').tags) === JSON.stringify(['例子']))

check('不改传进来的数组', JSON.stringify(baseCards[1].tags) === '[]', JSON.stringify(baseCards[1].tags))

const fakeHost = {
  applyCardUpdatesToMap: async (_id, updates) => {
    const result = applyCardUpdates(baseCards, updates)
    return { revision: 'rev1', updated: result.updated, skipped: result.skipped }
  },
}
const toolResult = await updateCards(fakeHost, 'mm_x', { cards: [{ id: 'c2', tags: ['公式'] }] })
check('工具结果带数量与 revision', toolResult.updated === 1 && toolResult.revision === 'rev1', JSON.stringify(toolResult).slice(0, 80))
check('工具结果里能看到改了哪些字段', toolResult.text.includes('标签'), toolResult.text)

const tooMany = await updateCards(fakeHost, 'mm_x', {
  cards: Array.from({ length: 25 }, (_, i) => ({ id: 'c' + i, text: 'x' + i })),
})
check('超过 20 张会提示分批', tooMany.text.includes('一次最多改 20 张'), tooMany.text)

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1
