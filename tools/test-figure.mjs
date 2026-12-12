/**
 * 「图解卡」那一条派生判定的**纯逻辑**自检（不联网、不要模型、不碰 data/）。
 *
 * 为什么单测它：2026-12-13 之前「图解卡」是存下来的 `card.type='figure'`，
 * 图注改长以后类型不跟着变（方框里挤一段字），而且它有四个读取方各自判一遍。
 * 现在图占主位是**由内容推**出来的（`card.image` + 文字短到只够当图注），
 * 阈值只有 `cardModel.js` 一处。谁再把 type 当判据、或自己写一份 90 字，这里会挂。
 *
 * 覆盖：
 *  1) 阈值常量：90 字 / 2 行
 *  2) `isShortCaption`：空、纯空白、90/91 字、2/3 行、去首尾空白
 *  3) `isFigureCard`：有图无图、长图注退回正文卡、纯图片卡（没有文字也算）、null
 *  4) `card.type` 不再参与判定（旧数据里写着 figure 的长文字卡也要退回正文卡）
 *  5) 源码事实：阈值只在 cardModel.js 里定义；`=== 'figure'` 在 src 里 0 处；
 *     CardView / agent.js / sessionAgent 都从 cardModel.js 取这个判定
 *  6) `cardImageRels`：图解卡的主图、正文里内嵌的图、两张都有时的顺序、null/空卡
 *
 * 不覆盖：`cardImageBlocks`（要宿主 attachments，svg→同名 png 那一步）、
 * 编辑期冻结排法（在 CardView 里，见 tools/verify-figure.mjs）。
 */
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIGURE_LINES_MAX, FIGURE_TEXT_MAX, isFigureCard, isShortCaption } from '../src/client/cardModel.js'
import { cardImageRels } from '../src/host/sessionAgent.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

/* ---------------------------------------------------- 1. 阈值 */

check('图注上限 90 字', FIGURE_TEXT_MAX === 90, String(FIGURE_TEXT_MAX))
check('图注上限 2 行', FIGURE_LINES_MAX === 2, String(FIGURE_LINES_MAX))

/* ---------------------------------------------------- 2. isShortCaption */

check('空文字算短（纯图片卡）', isShortCaption('') === true)
check('纯空白算短', isShortCaption('   \n  ') === true)
check('null / undefined 算短', isShortCaption(null) === true && isShortCaption(undefined) === true)
check('正好 90 字算短', isShortCaption('字'.repeat(90)) === true)
check('91 字就不算', isShortCaption('字'.repeat(91)) === false)
check('首尾空白不占字数', isShortCaption('  ' + '字'.repeat(90) + '  ') === true)
check('两行算短', isShortCaption('第一行\n第二行') === true)
check('三行就不算', isShortCaption('一\n二\n三') === false)
check('90 字里带一个换行也算短', isShortCaption('字'.repeat(45) + '\n' + '字'.repeat(44)) === true)
check('91 字（含换行）不算', isShortCaption('字'.repeat(45) + '\n' + '字'.repeat(45)) === false)

/* ---------------------------------------------------- 3. isFigureCard */

const long = '这是一段正文，不是图注，所以它会被当成正文来排。'.repeat(5)
check('（夹具自检）长正文确实超过 90 字', long.length > FIGURE_TEXT_MAX, 'len=' + long.length)
check('有图 + 短图注 → 图占主位', isFigureCard({ image: 'assets/a.png', text: '一张抛物线示意图' }) === true)
check('有图 + 空文字 → 图占主位（纯图片卡）', isFigureCard({ image: 'assets/a.png', text: '' }) === true)
check('有图 + 缺 text → 也算纯图片卡', isFigureCard({ image: 'assets/a.png' }) === true)
check('没有图 → 永远不是图解卡', isFigureCard({ text: '短' }) === false)
check('image 是空串 → 不是图解卡', isFigureCard({ image: '', text: '短' }) === false)
check('有图 + 长图注 → 退回正文卡', isFigureCard({ image: 'assets/a.png', text: long }) === false)
check('有图 + 三行 → 退回正文卡', isFigureCard({ image: 'assets/a.png', text: '一\n二\n三' }) === false)
check('null / undefined 不炸', isFigureCard(null) === false && isFigureCard(undefined) === false)
check('空对象不是图解卡', isFigureCard({}) === false)

/* ---------------------------------------------------- 4. type 不再参与判定 */

check('旧数据 type:figure + 长文字 → 仍然是正文排法', isFigureCard({ image: 'assets/a.png', text: long, type: 'figure' }) === false)
check('type:card + 短图注 → 照样图占主位', isFigureCard({ image: 'assets/a.png', text: '短图注', type: 'card' }) === true)
check('type:figure 但没有图 → 不是图解卡', isFigureCard({ text: '短', type: 'figure' }) === false)

/* ---------------------------------------------------- 5. 源码事实 */

const files = []
const walk = async (dir) => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await walk(full)
    else if (entry.name.endsWith('.js')) files.push(full)
  }
}
await walk(join(ROOT, 'src'))
const sources = new Map()
for (const file of files) sources.set(file.replace(ROOT + '\\', '').replace(ROOT + '/', ''), await readFile(file, 'utf8'))
check('扫到了源码', sources.size > 30, 'files=' + sources.size)

const thresholdFiles = [...sources].filter(([, text]) => text.includes('FIGURE_TEXT_MAX')).map(([name]) => name)
check('90 字这条线只在 cardModel.js 里出现', thresholdFiles.length === 1 && /cardModel\.js$/.test(thresholdFiles[0]), thresholdFiles.join(','))

const typeReads = [...sources].filter(([, text]) => /===?\s*'figure'/.test(text)).map(([name]) => name)
check('没有一处再用 card.type === \'figure\' 做判断', typeReads.length === 0, typeReads.join(','))

const importers = ['src/client/CardView.js', 'src/host/agent.js', 'src/host/sessionAgent.js']
check(
  '三个读取方都从 cardModel.js 取判定',
  importers.every((name) => String(sources.get(name.replace(/\//g, '\\')) || sources.get(name) || '').includes('cardModel.js')),
  importers.join(' '),
)
check(
  'agent.js 只在写盘时提 figure（旧字段只写不读）',
  String(sources.get('src\\host\\agent.js') || '').includes("'figure'"),
)

/* ---------------------------------------------------- 6. cardImageRels */

check('null 卡 → 空', JSON.stringify(cardImageRels(null)) === '[]')
check('没有图的卡 → 空', JSON.stringify(cardImageRels({ text: '只有文字' })) === '[]')
check('图解卡的主图', JSON.stringify(cardImageRels({ image: 'assets/a.png', text: '图注' })) === '["assets/a.png"]')
check(
  '正文里内嵌的图',
  JSON.stringify(cardImageRels({ text: '前文\n\n![](assets/b.png)\n\n后文' })) === '["assets/b.png"]',
  JSON.stringify(cardImageRels({ text: '前文\n\n![](assets/b.png)\n\n后文' })),
)
check(
  '两张都有：主图在前、内嵌在后',
  JSON.stringify(cardImageRels({ image: 'assets/a.svg', text: '图注 ![](assets/b.png)' })) === '["assets/a.svg","assets/b.png"]',
  JSON.stringify(cardImageRels({ image: 'assets/a.svg', text: '图注 ![](assets/b.png)' })),
)
check(
  '多张内嵌图按出现顺序',
  JSON.stringify(cardImageRels({ text: '![](assets/1.png) 中 ![](assets/2.png) 后 ![](assets/3.png)' })) === '["assets/1.png","assets/2.png","assets/3.png"]',
  JSON.stringify(cardImageRels({ text: '![](assets/1.png) 中 ![](assets/2.png) 后 ![](assets/3.png)' })),
)
check(
  '同一张图出现两次会重复列出（宿主靠 figuresSent 去重）',
  cardImageRels({ image: 'assets/a.png', text: '![](assets/a.png)' }).length === 2,
  JSON.stringify(cardImageRels({ image: 'assets/a.png', text: '![](assets/a.png)' })),
)
check('奇怪的括号不炸', Array.isArray(cardImageRels({ text: '![](未闭合' })) && cardImageRels({ text: '![](未闭合' }).length === 0)
check('正文里的普通链接不算图', cardImageRels({ text: '[文档](assets/a.md)' }).length === 0)

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1
