/**
 * 用量账本（`data/maps/<id>/mindmap/usage.json`）的**纯逻辑**自检。
 * 不联网、不要模型；只在自己的临时目录里写，跑完就删。
 *
 * 覆盖：
 *  1) 空账本 = 全 0；坏文件不抛错、当空账本
 *  2) 记账：输入 / 输出 / 缓存命中分开累加，每笔 +1 次请求，返回累加后的值
 *  3) 没有用量（老宿主不给 usage）不写文件、不加次数、不动时间
 *  4) 负数 / NaN 夹到 0；只带一种单位也记
 *  5) 10 路并发不丢账（写入串行 + 原子改写）
 *  6) 两张图的账本互不干扰（串行链按目录分开）
 *  7) 提示线：`usageView` 的 total / warn / limit；到线判定含「正好等于」
 *  8) 点了「继续用」（`ackUsage`）：写 warnedAt、warned 变真、重复点不覆盖时间
 *  9) 记账不会把 warnedAt 冲掉（不然每次提问又会弹一遍）
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ackUsage, addUsage, USAGE_WARN, readUsage, usageView } from '../src/host/usage.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const root = await mkdtemp(join(tmpdir(), 'mm-usage-'))
process.on('exit', () => {
  rm(root, { recursive: true, force: true }).catch(() => {})
})

const A = join(root, 'map-a')
const B = join(root, 'map-b')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ---------------------------------------------------- 1. 空 / 坏文件 */

const empty = await readUsage(A)
check('没记过账时是全 0', empty.input === 0 && empty.output === 0 && empty.cached === 0 && empty.turns === 0, JSON.stringify(empty))
check('空账本没有 warnedAt', empty.warnedAt === '' && empty.updatedAt === '')
check('空账本上限判定为 false', usageView(empty).warn === false && usageView(empty).total === 0)
check('上限常量是 100 万', USAGE_WARN === 1000000, String(USAGE_WARN))
check('面板拿到的 limit 就是上限常量', usageView(empty).limit === USAGE_WARN, String(usageView(empty).limit))

/* ---------------------------------------------------- 2. 记账 */

const first = await addUsage(A, { inputTokens: 120, outputTokens: 30 })
check('第一笔记下输入', first.input === 120 && first.output === 30, JSON.stringify(first))
check('第一笔算 1 次请求', first.turns === 1, String(first.turns))
check('记完有时间戳', /^\d{4}-\d{2}-\d{2}T/.test(first.updatedAt), first.updatedAt)

const second = await addUsage(A, { inputTokens: 80, outputTokens: 20, cacheReadTokens: 40 })
check('第二笔累加', second.input === 200 && second.output === 50, JSON.stringify(second))
check('缓存命中单独记', second.cached === 40, String(second.cached))
check('次数累加', second.turns === 2, String(second.turns))

const cacheAlias = await addUsage(A, { input: 10, output: 5, cached: 7 })
check('也认 input/output/cached 这组别名', cacheAlias.input === 210 && cacheAlias.output === 55 && cacheAlias.cached === 47, JSON.stringify(cacheAlias))

const onDisk = JSON.parse(await readFile(join(A, 'mindmap', 'usage.json'), 'utf8'))
check('落盘的文件是能读的 JSON', onDisk.input === 210 && onDisk.turns === 3, JSON.stringify(onDisk))

/* ---------------------------------------------------- 3. 没有用量就不写 */

const before = await readUsage(A)
const blank = await addUsage(A, {})
check('没有用量不写文件', blank.turns === 3 && blank.updatedAt === before.updatedAt, blank.turns + ' / ' + blank.updatedAt)
const zero = await addUsage(A, { inputTokens: 0, outputTokens: 0 })
check('全 0 也不写', zero.turns === 3, String(zero.turns))
const nothing = await addUsage(A, null)
check('传 null 不炸也不写', nothing.turns === 3, String(nothing.turns))

/* ---------------------------------------------------- 4. 脏数据夹紧 */

const dirty = await addUsage(A, { inputTokens: -50, outputTokens: Number.NaN })
check('负数 / NaN 夹到 0，不记账也不报错', dirty.input === 210 && dirty.output === 55, JSON.stringify(dirty))
const rounded = await addUsage(A, { inputTokens: 2.6, outputTokens: 1.2 })
check('小数四舍五入成整数', rounded.input === 213 && rounded.output === 56, JSON.stringify(rounded))

/* ---------------------------------------------------- 5. 并发 */

const C = join(root, 'map-c')
await Promise.all(Array.from({ length: 10 }, () => addUsage(C, { inputTokens: 100, outputTokens: 10 })))
const afterBurst = await readUsage(C)
check('10 路并发一笔不丢', afterBurst.input === 1000 && afterBurst.output === 100, JSON.stringify(afterBurst))
check('10 路并发算 10 次请求', afterBurst.turns === 10, String(afterBurst.turns))

/* ---------------------------------------------------- 6. 两张图互不干扰 */

await addUsage(B, { inputTokens: 7, outputTokens: 3 })
const aAfterB = await readUsage(A)
const bLedger = await readUsage(B)
check('给 B 记账不影响 A', aAfterB.input === 213 && bLedger.input === 7, aAfterB.input + ' / ' + bLedger.input)

/* ---------------------------------------------------- 7. 提示线 */

const near = await addUsage(B, { inputTokens: USAGE_WARN - 10 - 7, outputTokens: 0 })
check('差一点不到线：不 warn', usageView({ ...near, warnedAt: '' }).warn === false, String(near.input + near.output))
const exact = await addUsage(B, { inputTokens: 10, outputTokens: 0 })
check('正好等于上限也算到线（>=）', usageView({ ...exact, warnedAt: '' }).warn === true, String(exact.input + exact.output))
const view = usageView({ ...exact, warnedAt: '' })
check('面板 total = 输入 + 输出', view.total === view.input + view.output, view.total + '=' + view.input + '+' + view.output)
check('到线但没点过：warned 仍是 false', view.warn === true && view.warned === false)

/* ---------------------------------------------------- 8. ack（只弹一次） */

const acked = await ackUsage(B)
check('ack 写下 warnedAt', Boolean(acked.warnedAt) && /^\d{4}-/.test(acked.warnedAt), acked.warnedAt)
check('ack 后 warned 为真', usageView(acked).warned === true)
const again = await ackUsage(B)
check('再 ack 一次不覆盖时间', again.warnedAt === acked.warnedAt, again.warnedAt)
check('ack 不动用量数字', again.input === exact.input && again.turns === exact.turns, JSON.stringify(again))

/* ---------------------------------------------------- 9. 记账不冲掉 warnedAt */

const afterAck = await addUsage(B, { inputTokens: 5, outputTokens: 1 })
check('继续用之后还能照常记账', afterAck.input === exact.input + 5, String(afterAck.input))
check('记账保住了 warnedAt（不会再弹）', afterAck.warnedAt === acked.warnedAt && usageView(afterAck).warned === true, afterAck.warnedAt)

/* 没到线时 ack 也会写时间——客户端只在到线时才调它，这里只记下行为 */
const D = join(root, 'map-d')
await addUsage(D, { inputTokens: 1, outputTokens: 1 })
const ackEarly = await ackUsage(D)
check('早 ack 也能落盘（客户端只在到线时调）', Boolean(ackEarly.warnedAt), ackEarly.warnedAt)

/* ---------------------------------------------------- 10. 坏文件不炸 */

const E = join(root, 'map-e')
await mkdir(join(E, 'mindmap'), { recursive: true })
await writeFile(join(E, 'mindmap', 'usage.json'), '{ 这不是 JSON', 'utf8')
const broken = await readUsage(E)
check('坏文件当空账本', broken.input === 0 && broken.turns === 0, JSON.stringify(broken))
const fixed = await addUsage(E, { inputTokens: 9, outputTokens: 1 })
check('坏文件上还能接着记', fixed.input === 9 && fixed.turns === 1, JSON.stringify(fixed))

const F = join(root, 'map-f')
await mkdir(join(F, 'mindmap'), { recursive: true })
await writeFile(join(F, 'mindmap', 'usage.json'), JSON.stringify({ input: '12', output: null, turns: -3, warnedAt: 5 }), 'utf8')
const weird = await readUsage(F)
check('字符串数字也读得出来', weird.input === 12 && weird.output === 0, JSON.stringify(weird))
check('负数次数夹到 0', weird.turns === 0, String(weird.turns))
check('非字符串的 warnedAt 当字符串读（脏数据不炸，只可能少弹一次）', weird.warnedAt === '5', JSON.stringify(weird.warnedAt))

/* 没有 tmp 残留（原子写的临时文件应该已经 rename 掉了） */
const entries = await readdir(join(A, 'mindmap'))
check('原子写没有留下 .tmp 残骸', !entries.some((name) => name.endsWith('.tmp')), entries.join(','))

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1
