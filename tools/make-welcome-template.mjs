/**
 * 把一张现有的导图脱敏成「首次启动自带」的模板（templates/welcome/）。
 *
 * 用法：
 *   node tools/make-welcome-template.mjs [源图目录] [输出目录]
 *   默认：data/maps/mm_welcome01 → templates/welcome
 *
 * 会做三件事：
 *   1. 删掉「用过的痕迹」——对话抄本 / 会话簿记 / 用量 / 学习进度这些不在模板里，
 *      卡片上的复习状态（state）、折叠状态（collapsed）也一并清掉；
 *   2. 卡片 note 如果就是 AI 说过的话（和 chat.json 里的 assistant 消息逐字相同），
 *      当成 AI 痕迹删掉；自己写的 note 保留；
 *   3. 只复制被卡片真正引用的 assets，PDF 抽出来的页图、材料正文都不进模板。
 *
 * 模板里不写 revision 和 createdAt/updatedAt：首次启动由宿主 seedWelcome()
 * 重新算 revision 并打上真实时间（见 src/host/index.js）。
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = resolve(ROOT, process.argv[2] || 'data/maps/mm_welcome01')
const OUT = resolve(ROOT, process.argv[3] || 'templates/welcome')

const doc = JSON.parse(await readFile(join(SRC, 'map.dshmm'), 'utf8'))

// AI 说过的话：note 和其中一条 assistant 消息逐字相同，就当它是抄下来的解释
const aiTexts = new Set()
const chatFile = join(SRC, 'mindmap/chat.json')
if (existsSync(chatFile)) {
  const chat = JSON.parse(await readFile(chatFile, 'utf8'))
  for (const m of chat.messages || []) {
    if (m.role === 'assistant' && typeof m.text === 'string' && m.text.trim()) aiTexts.add(m.text.trim())
  }
}

const stats = { cards: 0, states: 0, collapsed: 0, aiNotes: 0, assets: 0, bytes: 0 }
const usedAssets = new Set()

for (const card of doc.cards || []) {
  stats.cards += 1
  if ('state' in card) {
    card.state = 'none'
    stats.states += 1
  }
  if ('collapsed' in card) {
    card.collapsed = false
    stats.collapsed += 1
  }
  if (typeof card.note === 'string' && aiTexts.has(card.note.trim())) {
    delete card.note
    stats.aiNotes += 1
  }
  if (typeof card.image === 'string') usedAssets.add(card.image)
  for (const key of Object.keys(card.imgSizes || {})) usedAssets.add(key)
  for (const m of String(card.text || '').matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) usedAssets.add(m[1])
}

// 只留本体里该有的字段；revision / 时间戳交给宿主种子逻辑生成
const outDoc = {
  version: doc.version || 1,
  id: doc.id,
  title: doc.title,
  view: doc.view || { x: 0, y: 0, zoom: 1 },
  theme: doc.theme,
  settings: doc.settings,
  cards: doc.cards,
  edges: doc.edges || [],
  paths: doc.paths || [],
}
if (!outDoc.theme) delete outDoc.theme
if (!outDoc.settings) delete outDoc.settings

await rm(OUT, { recursive: true, force: true })
await mkdir(join(OUT, 'assets'), { recursive: true })
await writeFile(join(OUT, 'map.dshmm'), JSON.stringify(outDoc, null, 2) + '\n', 'utf8')

// assets 只搬被引用的；引用不存在就报出来，别静默漏图
const missing = []
for (const rel of usedAssets) {
  const from = join(SRC, rel)
  const to = join(OUT, rel)
  if (!existsSync(from)) {
    missing.push(rel)
    continue
  }
  await mkdir(dirname(to), { recursive: true })
  await cp(from, to)
  stats.assets += 1
  stats.bytes += (await readFile(to)).length
}

// 模板目录里不该出现会话/材料/回收站这些东西
for (const dir of ['mindmap', 'materials']) {
  if (existsSync(join(OUT, dir))) await rm(join(OUT, dir), { recursive: true, force: true })
}

const files = (await readdir(OUT, { recursive: true })).sort()
console.log(JSON.stringify({ out: OUT, ...stats, missing, files }, null, 2))
