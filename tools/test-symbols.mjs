/**
 * 符号库验收：每一条都必须能被 KaTeX（含 mhchem）渲染出来，且不留 katex-error。
 *
 * 同时把「重新设计」时定下的规矩钉住，防止以后又退回旧样子（513 条 / 11 个学科分组 / 跨组重复）：
 *  - 按符号类别分 10 组（不是按学科：学科分组必然重复）；
 *  - 一个符号全库只出现一次，名字也唯一；
 *  - 只收键盘打不出的符号与记号，整条公式不进库（latex 长度上限 40）；
 *  - 名字必须带中文，方便搜索与 tooltip。
 */
import katex from 'katex'
import 'katex/contrib/mhchem'

import { SYMBOL_GROUPS, searchSymbols, symbolSnippet } from '../src/client/symbols.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const WANT_GROUPS = ['greek', 'operator', 'relation', 'arrow', 'setlogic', 'analysis', 'struct', 'notation', 'unit', 'chem']
const MAX_LATEX = 40

let total = 0
const byGroup = []
const broken = []
const latexOwner = new Map()
const nameOwner = new Map()

for (const group of SYMBOL_GROUPS) {
  let ok = 0
  for (const item of group.items) {
    total += 1
    const who = group.name + '/' + item.name
    if (latexOwner.has(item.latex)) broken.push(who + '：与 ' + latexOwner.get(item.latex) + ' 重复 ' + item.latex)
    latexOwner.set(item.latex, who)
    if (nameOwner.has(item.name)) broken.push(who + '：名字与 ' + nameOwner.get(item.name) + ' 重复')
    nameOwner.set(item.name, who)
    if (/[\u4e00-\u9fa5]/.test(item.latex)) broken.push(who + '：公式体里有汉字')
    if (!/[\u4e00-\u9fa5]/.test(item.name)) broken.push(who + '：名字没有中文')
    if (String(item.latex).length > MAX_LATEX) broken.push(who + '：太长，像是整条公式（' + String(item.latex).length + '）')
    // 缺字形的符号 KaTeX 不报错、只 console.warn，这里当失败处理（否则画出来是空白）
    const warns = []
    const rawWarn = console.warn
    console.warn = (...args) => warns.push(args.join(' '))
    try {
      const html = katex.renderToString(item.latex, {
        displayMode: false,
        throwOnError: true,
        strict: 'ignore',
        output: 'html',
      })
      if (!html || html.includes('katex-error')) broken.push(who + '：空输出或报错')
      else if (warns.length) broken.push(who + '：缺字形 ' + warns.join(' ').slice(0, 60))
      else ok += 1
    } catch (error) {
      broken.push(who + '：' + String(error.message || error).slice(0, 120))
    } finally {
      console.warn = rawWarn
    }
  }
  byGroup.push([group.name, ok, group.items.length])
  check('分组「' + group.name + '」全部可渲染', ok === group.items.length, ok + '/' + group.items.length)
}

check('分组是 10 个符号类别且顺序固定', SYMBOL_GROUPS.map((g) => g.id).join(',') === WANT_GROUPS.join(','), SYMBOL_GROUPS.map((g) => g.id).join(','))
check('总共不少于 240 个符号', total >= 240, 'total=' + total)
check('没有渲染失败的条目（含缺字形、重复、超长）', broken.length === 0, broken.slice(0, 6).join(' | '))
check('没有跨组重复的符号', [...latexOwner.keys()].length === total, '唯一 latex=' + latexOwner.size + '/' + total)
check('每个分组至少 12 个（不是边角料的小组）', SYMBOL_GROUPS.every((g) => g.items.length >= 12), byGroup.map((g) => g[0] + ':' + g[2]).join(' '))
check('没有整条公式混进来', SYMBOL_GROUPS.every((g) => g.items.every((i) => String(i.latex).length <= MAX_LATEX)))
check('名字都有中文可读说明', SYMBOL_GROUPS.every((g) => g.items.every((i) => /[\u4e00-\u9fa5]/.test(String(i.name)))))
check('片段带 $ 包裹', symbolSnippet(SYMBOL_GROUPS[0].items[0]) === '$' + SYMBOL_GROUPS[0].items[0].latex + '$')
check('搜索能命中中文名（偏导）', searchSymbols('偏导').length >= 1, 'hits=' + searchSymbols('偏导').length)
check('搜索能命中符号名（空集）', searchSymbols('空集').length === 1, 'hits=' + searchSymbols('空集').length)
check('搜索 latex 也能命中（alpha）', searchSymbols('alpha').some((x) => x.item.latex === '\\alpha'), 'hits=' + searchSymbols('alpha').length)
check('搜索写法（\\partial）也能命中', searchSymbols('\\partial').length >= 1, 'hits=' + searchSymbols('\\partial').length)
check('搜索空串返回空', searchSymbols('   ').length === 0)

console.log('\n分组：' + byGroup.map((g) => g[0] + ' ' + g[2]).join(' / ') + '  合计 ' + total)
const passed = results.filter(Boolean).length
console.log(passed + '/' + results.length + ' 通过')
process.exit(passed === results.length ? 0 : 1)
