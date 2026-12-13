/**
 * 材料那一层的**纯逻辑**自检（不联网、不要模型、不碰 data/，几秒跑完）。
 *
 * 覆盖：
 *  1) 格式白名单：`MATERIAL_EXTS` 是唯一事实来源；`.bmp` 已去掉；大小写不敏感；
 *     `parseMaterial` 在**读文件之前**就拒掉不支持的格式，报错里带得出能导入的清单
 *  2) 分节 `buildSections`：标题成节、开头段落成一节、没有标题时退回「全文」、pdf/pptx 的页码
 *  3) `sectionText` / `cutByParagraph`：按节取原文、按段落切片且每片都不超过上限
 *  4) 分章 `planChapters`：小节的合并上限、「第 3–10 页」合成章名、章的 from/to 连续覆盖全文
 *  5) 关键词 `keywordsOf`：丢虚词、按标点空格切、限个数
 *  6) 检索 `searchMaterials`：字面命中、三字滑窗兜底、空输入
 *  7) 相似度兜底 `similarSearch`：换个说法能对上、单个常用两字组不误伤、短词可用、空输入
 *  8) 解析不截断（2026-12-13 起取消上限：超 200 万字也整份存，truncated 恒为 false）
 *  9) 提示词契约：`MATERIAL_RULES` / `SYSTEM_PROMPT` 里写了三件工具与「没搜到别编」、【你正看着】
 *
 * 不覆盖：模型改写关键词那一级（`index.js` 的 `expandQueryTerms`，要真模型）、
 * docx / pptx / pdf 的解析（要 Python，见 tools/material_parse.py）。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildSections,
  cutByParagraph,
  gramsOf,
  keywordsOf,
  planChapters,
  searchMaterials,
  searchTwoTiers,
  sectionText,
  similarSearch,
} from '../src/host/sections.js'
import { isMaterialFile, MATERIAL_ACCEPT, MATERIAL_EXTS, MATERIAL_LABEL, parseMaterial } from '../src/host/parse.js'
import { MATERIAL_RULES, SYSTEM_PROMPT } from '../src/host/prompts.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const tmp = await mkdtemp(join(tmpdir(), 'mm-sections-'))
const cleanup = () => rm(tmp, { recursive: true, force: true }).catch(() => {})
process.on('exit', () => {
  cleanup()
})

/* ---------------------------------------------------- 1. 格式白名单 */

check('白名单里 13 种格式', MATERIAL_EXTS.length === 13, 'len=' + MATERIAL_EXTS.length)
check('文档类都在', ['.md', '.txt', '.docx', '.pptx', '.pdf'].every((e) => MATERIAL_EXTS.includes(e)), MATERIAL_EXTS.join(' '))
check('图片都在（不含 bmp）', ['.png', '.jpg', '.jpeg', '.webp', '.gif'].every((e) => MATERIAL_EXTS.includes(e)) && !MATERIAL_EXTS.includes('.bmp'))
check('视频暂不支持（下一版再接）', ['.mp4', '.mov', '.webm'].every((e) => !MATERIAL_EXTS.includes(e)))
check('accept 就是白名单拼起来的', MATERIAL_ACCEPT === MATERIAL_EXTS.join(','), MATERIAL_ACCEPT.slice(0, 40) + '…')
check('提示文案里点名每种材料', ['md', 'txt', 'Word', 'PPT', 'PDF', '图片'].every((w) => MATERIAL_LABEL.includes(w)), MATERIAL_LABEL)
check('文件选择框不吃 zip', !isMaterialFile('作业.zip') && !isMaterialFile('a.exe') && !isMaterialFile('x.psd'))
check('大小写不敏感', isMaterialFile('讲义.PDF') && isMaterialFile('图.JPG') && isMaterialFile('笔记.MD'))
check('没有扩展名的不吃', !isMaterialFile('README') && !isMaterialFile(''))

const rejected = await parseMaterial(join(tmp, 'nope.zip'), join(tmp, 'assets'), 'nope.zip').then(
  () => null,
  (e) => String(e.message || e),
)
check('解析器拒掉 zip', Boolean(rejected) && rejected.includes('能导入的是'), rejected)
check('拒的时候把可导入的清单说出来', Boolean(rejected) && rejected.includes(MATERIAL_LABEL), rejected && rejected.slice(0, 60))

/* ---------------------------------------------------- 2. 分节 */

const doc1 = '# 第一章\n正文一\n## 第一节\n正文二'
const sec1 = buildSections(doc1)
check('两个标题 → 两节', sec1.length === 2, JSON.stringify(sec1.map((s) => s.title)))
check('节标题去掉井号', sec1[0].title === '第一章' && sec1[0].level === 1, JSON.stringify(sec1[0]))
check('节号从 1 开始连号', sec1[0].i === 1 && sec1[1].i === 2)
check('第一节到第二节开头为止', sec1[0].to === sec1[1].from && sec1[0].from === 0, sec1[0].from + '-' + sec1[0].to)
check('最后一节到全文末尾', sec1[1].to === doc1.length, sec1[1].to + '/' + doc1.length)
check('chars 与 from/to 一致', sec1.every((s) => s.chars === s.to - s.from))

const withHead = buildSections('前言一段话\n# 标题\n内容')
check('标题前那段单独成「（开头）」', withHead.length === 2 && withHead[0].title === '（开头）' && withHead[0].level === 0, JSON.stringify(withHead.map((s) => s.title)))

const noHead = buildSections('只有正文，没有任何标题')
check('没有标题 → 一节「（全文）」', noHead.length === 1 && noHead[0].title === '（全文）' && noHead[0].chars === '只有正文，没有任何标题'.length, JSON.stringify(noHead[0]))
check('空材料 → 空表', buildSections('').length === 0 && buildSections(null).length === 0)

const paged = buildSections('## 第 3 页\n内容 A\n## 第 4 页\n内容 B')
check('pdf 的「第 N 页」抽出页码', paged[0].page === 3 && paged[1].page === 4, paged.map((s) => s.page).join(','))
check('普通标题没有页码字段', sec1.every((s) => s.page === undefined))

check('sectionText 取到那一节原文', sectionText(doc1, sec1[1]) === '## 第一节\n正文二', JSON.stringify(sectionText(doc1, sec1[1])))
check('sectionText 没有节时给全文', sectionText(doc1, null) === doc1)

/* ---------------------------------------------------- 3. 切片 */

const paras = ['甲'.repeat(40), '乙'.repeat(40), '丙'.repeat(40)]
const pieces = cutByParagraph(paras.join('\n\n'), 100)
check('三段 40 字切成两片', pieces.length === 2, 'len=' + pieces.length)
check('每片都不超过上限', pieces.every((p) => p.length <= 100), pieces.map((p) => p.length).join('/'))
check('切完不丢内容', pieces.join('').replace(/\n\n/g, '').length === 120, pieces.join('').replace(/\n\n/g, '').length)
check('没超过上限就原样返回', cutByParagraph('短文本', 100).length === 1)

const longLine = '丁'.repeat(250)
const hard = cutByParagraph(longLine, 100)
check('超长单行硬切', hard.length === 3 && hard.every((p) => p.length <= 100), hard.map((p) => p.length).join('/'))
check('硬切也不丢字', hard.join('').length === 250)
check('空文字 → 空数组', cutByParagraph('').length === 0)

/* ---------------------------------------------------- 4. 分章 */

const many = ['# 一', '甲'.repeat(60), '# 二', '乙'.repeat(60), '# 三', '丙'.repeat(60)].join('\n')
const chapters = planChapters(many, 120)
check('三节按 120 字上限分成三章', chapters.length === 3, 'len=' + chapters.length)
check('每章都不超过上限', chapters.every((c) => c.chars <= 120), chapters.map((c) => c.chars).join('/'))
check('章号从 1 连号', chapters.every((c, i) => c.i === i + 1))
check('章名取第一节的标题', chapters.map((c) => c.title).join('|') === '一|二|三', chapters.map((c) => c.title).join('|'))
check('章的正文是原文切片', chapters.every((c) => c.text === many.slice(c.from, c.to)))
check('各章首尾相接、覆盖全文', chapters[0].from === 0 && chapters[chapters.length - 1].to === many.length && chapters.every((c, i) => i === 0 || c.from === chapters[i - 1].to))

const merged = planChapters('# 一\n甲\n# 二\n乙', 12000)
check('上限很大时并成一章', merged.length === 1, 'len=' + merged.length)
check('并章后 to 跟着长', merged[0].to === merged[0].text.length + merged[0].from)

const pageChapters = planChapters('## 第 1 页\n内容一\n## 第 2 页\n内容二', 12000)
check('全是页码时合成「第 1–2 页」', pageChapters[0].title === '第 1–2 页', pageChapters[0].title)
check('合成章记最小页码', pageChapters[0].page === 1, String(pageChapters[0].page))
const onePage = planChapters('## 第 7 页\n只有一页', 12000)
check('只有一页时就是「第 7 页」', onePage[0].title === '第 7 页', onePage[0].title)

/* ---------------------------------------------------- 5. 关键词 */

check('按空格切、丢虚词', JSON.stringify(keywordsOf('顶点式 怎么 用')) === '["顶点式"]', JSON.stringify(keywordsOf('顶点式 怎么 用')))
check('按标点切', JSON.stringify(keywordsOf('二次函数，求最值。')) === '["二次函数","求最值"]', JSON.stringify(keywordsOf('二次函数，求最值。')))
check('限个数', keywordsOf('甲甲 乙乙 丙丙 丁丁 戊戊 己己', 3).length === 3)
check('单个字不要', keywordsOf('a 的 中 学').every((w) => w.length >= 2), JSON.stringify(keywordsOf('a 的 中 学')))
check('重词只留一次', keywordsOf('函数 函数 函数').length === 1)
check('空输入 → 空表', keywordsOf('').length === 0 && keywordsOf('？？？').length === 0)

/* ---------------------------------------------------- 6. 字面检索 */

const items = [
  { name: 'a.md', text: '第一段先讲背景。\n\n二次函数的顶点式是 y=a(x-h)²+k，顶点坐标 (h,k)。\n\n这一段讲别的东西。' },
  { name: 'b.md', text: '化学：光合作用的暗反应在叶绿体基质里进行。' },
]
const lit = searchMaterials(items, ['顶点式'])
check('字面命中一处', lit.hits === 1, 'hits=' + lit.hits)
check('摘录里带原文', lit.text.includes('y=a(x-h)²+k'), lit.text.slice(0, 40))
check('摘录标明出处', lit.text.includes('a.md'))
check('摘录前后有省略号', lit.text.includes('…'), lit.text.slice(0, 20))
check('命中不超过 limit', searchMaterials(items, ['二次函数', '顶点', '背景'], { limit: 1 }).hits === 1)
check('多个关键词各出一处', searchMaterials(items, ['背景', '光合作用']).hits === 2, 'hits=' + searchMaterials(items, ['背景', '光合作用']).hits)

const fuzzy = searchMaterials([{ name: 'c.md', text: '二次函数的对称轴是 x=-b/2a，顶点在对称轴上。' }], ['对称轴怎么找'])
check('整句搜不到时用三字滑窗兜底', fuzzy.hits === 1 && fuzzy.text.includes('按关键字模糊定位'), fuzzy.text.slice(0, 40))

check('没有材料 → 空', searchMaterials([], ['任意']).hits === 0 && searchMaterials([], ['任意']).text === '')
check('没有关键词 → 空', searchMaterials(items, []).hits === 0 && searchMaterials(items, ['  ']).hits === 0)
check('空 name/text 的条目被跳过', searchMaterials([{ name: 'x', text: '' }, null], ['任意']).hits === 0)

/* ---------------------------------------------------- 7. 相似度兜底 */

check('gramsOf：中文两字一组', JSON.stringify(gramsOf('顶点')) === '["顶点"]' || gramsOf('顶点').includes('顶点'), JSON.stringify(gramsOf('顶点')))
check('gramsOf：英文按词', gramsOf('vertex formula').includes('vertex') && gramsOf('vertex formula').includes('formula'), JSON.stringify(gramsOf('vertex formula')))
check('gramsOf：空 → 空', gramsOf('').length === 0 && gramsOf(null).length === 0)

const synText = '本节的要点：最值的求法有三步——配方、看开口、比较端点。'
const syn = similarSearch([{ name: 'syn.md', text: synText }], ['求最值的方法'])
check('换个说法（词序不同）也对得上', syn.hits === 1, 'hits=' + syn.hits)
check('相似度的摘录带百分比说明', syn.text.includes('按相似度定位') && syn.text.includes('两字组'), syn.text.slice(0, 50))
check('相似度摘录带出处', syn.text.includes('syn.md'))

const offText = '光合作用的暗反应在叶绿体基质里进行，需要 ATP 和 NADPH。'
const off = similarSearch([{ name: 'off.md', text: offText }], ['求最值的方法'])
check('不相干的不误伤', off.hits === 0 && off.text === '', 'hits=' + off.hits)

const weak = similarSearch([{ name: 'w.md', text: '这里只谈函数，其余都是铺垫，篇幅还很长。' }], ['二次函数的图像与性质'])
check('只重合一个两字组不算命中', weak.hits === 0, 'hits=' + weak.hits)

const twoGrams = similarSearch([{ name: 't.md', text: '这一段只提了一次函数，后面都是别的内容。' }], ['二次函数的图像与性质'])
check('重合两个两字组（约 22%）就算命中——这道门故意开得松', twoGrams.hits === 1, 'hits=' + twoGrams.hits)

const shortQuery = similarSearch([{ name: 's.md', text: '这里讲最值的定义。' }], ['最值'])
check('很短的关键词自己能命中', shortQuery.hits === 1, 'hits=' + shortQuery.hits)

check('相似度：空材料 → 空', similarSearch([], ['最值']).hits === 0)
check('相似度：空关键词 → 空', similarSearch([{ name: 'x', text: '正文' }], []).hits === 0)
check('相似度：limit 生效', similarSearch([
  { name: '1.md', text: '最值的求法讲了三步，第一步配方。' },
  { name: '2.md', text: '最值的求法还有第二种：换元。' },
  { name: '3.md', text: '最值的求法要注意端点。' },
], ['求最值的方法'], { limit: 2 }).hits <= 2)

/* ---------------------------------------------------- 7.5 两级检索与「命中在第几级」 */

const tierItems = [
  { name: 'a.md', text: '二次函数的顶点式是 y=a(x-h)²+k。' },
  { name: 'b.md', text: '本节的要点：最值的求法有三步——配方、看开口、比较端点。' },
]

const tier1 = searchTwoTiers(tierItems, ['顶点式'])
check('关键词命中 → tier=keyword', tier1.tier === 'keyword' && tier1.hits >= 1, tier1.tier + '/' + tier1.hits)

const tierFuzzy = searchTwoTiers([{ name: 'f.md', text: '二次函数的对称轴是 x=-b/2a。' }], ['对称轴怎么找'])
check('三字滑窗也算第一级（tier=keyword）', tierFuzzy.tier === 'keyword' && tierFuzzy.text.includes('按关键字模糊定位'), tierFuzzy.tier)

// 这一条要「一个字面词都搜不到、三字滑窗也落空，但两字组能对上」：
// 所以正文不能含「求最值 / 最值的 / 值的方法 / 的方法」这四个三字片段，只留「最值」「方法」两个两字组。
const tierSimilarOnly = [{ name: 's.md', text: '最值问题的一般方法：先配方，再比较端点。' }]
const tier2 = searchTwoTiers(tierSimilarOnly, ['求最值的方法'])
check('第一级没中、相似度命中 → tier=similar', tier2.tier === 'similar' && tier2.hits >= 1, tier2.tier + '/' + tier2.hits)
check('tier=similar 时摘录带相似度说明', tier2.text.includes('按相似度定位'))

const tier0 = searchTwoTiers([{ name: 'c.md', text: '光合作用的暗反应在叶绿体基质里进行。' }], ['勾股定理的证明'])
check('两级都空 → tier=none 且没有摘录', tier0.tier === 'none' && tier0.hits === 0 && tier0.text === '', tier0.tier)

const tierEmpty = searchTwoTiers([], ['顶点式'])
check('没有材料 → tier=none（不会去调模型）', tierEmpty.tier === 'none' && tierEmpty.hits === 0)

const tierMixed = searchTwoTiers([tierItems[1], tierItems[0]], ['顶点式'])
check('第一级优先：两条材料都可能命中时先走关键词', tierMixed.tier === 'keyword', tierMixed.tier)
check('tier 只有 keyword / similar / none 三种', ['keyword', 'similar', 'none'].includes(tier1.tier) && ['keyword', 'similar', 'none'].includes(tier2.tier) && ['keyword', 'similar', 'none'].includes(tier0.tier))

/* ---------------------------------------------------- 8. 解析不再截断 */

const short = join(tmp, 'short.md')
await writeFile(short, '# 小材料\n两行字', 'utf8')
const parsed = await parseMaterial(short, join(tmp, 'assets'), 'short.md')
check('md 直读：正文对上', parsed.text === '# 小材料\n两行字', JSON.stringify(parsed.text))
check('md 直读：没截断', parsed.truncated === false && parsed.chars === parsed.text.length, parsed.chars + '/' + parsed.text.length)
check('md 直读：kind 是 md', parsed.kind === 'md', parsed.kind)
check('解析器只回正文（分节由导入时算）', parsed.sections === undefined && buildSections(parsed.text).length === 1)

const big = join(tmp, 'big.md')
await writeFile(big, 'a'.repeat(2000010), 'utf8')
const parsedBig = await parseMaterial(big, join(tmp, 'assets'), 'big.md')
// 2026-12-13：材料上限取消（用户要求）——以前 200 万字防呆会截，现在整份都存
check('超 200 万字也不再截断', parsedBig.text.length === 2000010 && parsedBig.truncated === false, parsedBig.text.length + '/' + parsedBig.chars)
check('取消截断后 chars 与原文一致', parsedBig.chars === 2000010, String(parsedBig.chars))
check('取消截断后 note 里没有「已截断」', !parsedBig.note.includes('已截断'), parsedBig.note)

/* ---------------------------------------------------- 9. 提示词契约 */

const rules = String(MATERIAL_RULES)
check('规则里写了三件材料工具', ['material_list', 'material_search', 'material_read'].every((t) => rules.includes(t)))
check('规则里写「没搜到别假装材料里写过」', rules.includes('没有命中') && rules.includes('不要假装'))
check('规则里写材料从不整份进上下文', rules.includes('从来不整份塞进上下文'))
const sys = String(SYSTEM_PROMPT)
check('系统提示里有【你正看着】', sys.includes('【你正看着】'))
check('系统提示交代了「这张卡」怎么解', sys.includes('这张卡') && sys.includes('反问'))
check('系统提示提到翻页 / 搜索取卡', sys.includes('offset') || sys.includes('翻页'))

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1
