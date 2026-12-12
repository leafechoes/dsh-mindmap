/**
 * 一次性数据迁移（2026-12-11，配合「四档显示层级」）：清掉已经没人读的 card.depth。
 *
 * 顺便把老的 settings.learnMode（overview / detail / derive）换成新档位 id，
 * 让「文件里存的」和「读的时候归一化出来的」是同一个值（否则每次打开都要在内存里换算）。
 *
 * 用法：
 *   node tools/clean-depth.mjs                 # dry-run，只打印会改什么
 *   node tools/clean-depth.mjs --apply         # 落盘（先备份到 data/backups/clean-depth-<时间>/）
 *   node tools/clean-depth.mjs --apply --backup=D:\某个目录
 *
 * revision 必须重算：宿主 packDoc 用的是 sha1(JSON.stringify(core)).slice(0,16)，
 * 这里照抄；否则客户端手里拿着旧 revision，下一次保存会误判成冲突。
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeMode } from '../src/client/learn.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MAPS = join(ROOT, 'data', 'maps')

const argv = process.argv.slice(2)
const apply = argv.includes('--apply')
const stamp = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}
const backupArg = argv.find((a) => a.startsWith('--backup='))
const BACKUP = backupArg ? resolve(backupArg.slice('--backup='.length)) : join(ROOT, 'data', 'backups', 'clean-depth-' + stamp())

const hash = (core) => createHash('sha1').update(JSON.stringify(core)).digest('hex').slice(0, 16)
const line = (s) => console.log((apply ? '' : '[dry] ') + s)

const dirs = existsSync(MAPS) ? (await readdir(MAPS, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name) : []
let changed = 0
let touchedCards = 0
let touchedModes = 0
let failed = 0

for (const id of dirs) {
  const file = join(MAPS, id, 'map.dshmm')
  if (!existsSync(file)) continue
  let doc
  try {
    doc = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    failed += 1
    console.log(`SKIP ${id}: 读不了（${String(error.message || error)}）`)
    continue
  }

  const cards = Array.isArray(doc.cards) ? doc.cards : []
  const hadDepth = cards.filter((c) => c && Object.prototype.hasOwnProperty.call(c, 'depth')).length
  let modeFrom = null
  let modeTo = null
  if (doc.settings && typeof doc.settings.learnMode === 'string') {
    const next = normalizeMode(doc.settings.learnMode)
    if (next !== doc.settings.learnMode) {
      modeFrom = doc.settings.learnMode
      modeTo = next
    }
  }
  if (!hadDepth && !modeTo) {
    line(`${id}: 干净（${cards.length} 张卡），跳过`)
    continue
  }

  for (const card of cards) {
    if (card && Object.prototype.hasOwnProperty.call(card, 'depth')) delete card.depth
  }
  if (modeTo) doc.settings.learnMode = modeTo

  const { revision: oldRevision, ...core } = doc
  doc.revision = hash(core)
  line(`${id}: 删 depth ${hadDepth}/${cards.length} 张${modeTo ? `；learnMode ${modeFrom} → ${modeTo}` : ''}；revision ${oldRevision} → ${doc.revision}`)

  changed += 1
  touchedCards += hadDepth
  if (modeTo) touchedModes += 1

  if (!apply) continue

  await mkdir(BACKUP, { recursive: true })
  await copyFile(file, join(BACKUP, id + '.dshmm'))
  const tmp = file + '.tmp'
  await writeFile(tmp, JSON.stringify(doc, null, 2), 'utf8')
  await rename(tmp, file)

  // 写完自检：字段真的没了、revision 与内容一致
  const back = JSON.parse(await readFile(file, 'utf8'))
  const left = (back.cards || []).filter((c) => c && Object.prototype.hasOwnProperty.call(c, 'depth')).length
  const { revision: _r, ...backCore } = back
  if (left !== 0 || back.revision !== hash(backCore)) {
    failed += 1
    console.log(`FAIL ${id}: 自检不通过（剩 ${left} 个 depth，revision ${back.revision}）`)
  }
}

console.log('')
line(`扫描 ${dirs.length} 个目录，需要迁移 ${changed} 张图、${touchedCards} 个 depth 字段、${touchedModes} 个 learnMode；失败 ${failed}`)
if (apply) console.log('备份目录：' + BACKUP)
else console.log('这是 dry-run；确认无误后加 --apply 才写盘')
if (failed) process.exitCode = 1
