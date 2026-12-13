/**
 * dsh-mindmap — Host half.
 *
 * 职责：把「导图 = 一个文件」这件事做实。
 *   data/index.json                      导图索引
 *   data/maps/<id>/map.dshmm             导图本体（UTF-8 JSON）
 *   data/maps/<id>/assets/               卡片图片、图解
 *   data/maps/<id>/materials/            导入材料（P2 用）
 *   data/maps/<id>/mindmap/              该图 Agent 的独立工作区（P2 用）
 *   data/trash/                          回收站
 *
 * 客户端只能读 Remote（宿主没有通用写 Remote），所以这里自带一条
 * 同源 HTTP 通道：/dsh-mindmap/api。所有写请求要求自定义头，防跨站表单。
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, rm, readdir, stat, copyFile, appendFile, cp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve, extname, basename, sep, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMaterial, cropImage, isMaterialFile, MATERIAL_LABEL, VIDEO_EXTS, VIDEO_UNSUPPORTED } from './parse.js'
import { buildSections, cutByParagraph, keywordsOf, planChapters, searchTwoTiers } from './sections.js'
import { ackUsage, addUsage, readUsage, usageView } from './usage.js'
import { applyPlan, applyCardUpdates, buildContext, buildPrompt, createRunStore, parsePlan, streamText } from './agent.js'
import { appendChat, chatTotal, listChat, listChatBefore, patchChat, removeChatPair } from './chatStore.js'
import { createSessionAgents, cardImageRels } from './sessionAgent.js'
import { chooseMode, effortIds, pickEffort, bumpEffort, SINGLE_SHOT_CHARS } from './genPlan.js'
import { buildCatalog, defaultEffortFor, findModel, effortsOf, resolveChoice, writeChoice } from './modelChoice.js'
import { placeNewTrees, isParentEdge } from './treePlace.js'
import { explainInstruction, learningInstruction, oneShotChatPrompt, oneShotExplainPrompt, auditInstruction, quizInstruction } from './prompts.js'
import { masteryStats } from '../client/learn.js'
import { BRANCH_NAMES } from '../client/edges.js'
import { normalizeDoc as normalizeDrawing } from '../client/draw/model.js'
import { probeCtx, serviceOf, summarize } from './dsh/capability.js'
import { applyUpdate, checkUpdate, currentState, loadState, reconcile } from './update.js'

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DATA = join(PKG_ROOT, 'data')
const MAPS = join(DATA, 'maps')
const TRASH = join(DATA, 'trash')
const INDEX = join(DATA, 'index.json')
/** 首次启动自带的示例图：模板随包发布，脱敏过（没有会话、材料、复习状态）。 */
const WELCOME = join(PKG_ROOT, 'templates', 'welcome')
const WELCOME_ID = 'mm_welcome01'
const STATIC = join(PKG_ROOT, 'lib')
const API = '/dsh-mindmap/api'
const STATIC_PATH = '/dsh-mindmap/static'
/**
 * 请求体上限。材料是 base64 塞进 JSON 里提交的，所以这个值实际决定了「能导入多大的文件」
 * （base64 会把体积放大到 4/3：旧的 32MB ≈ 最大 24MB 的文件，而 importMaterial 里那个
 * 「80MB」根本轮不到——先撞的是这里）。
 * 2026-12-13 用户要求取消提交材料的上限：默认放到 512MB；
 * `DSH_MINDMAP_MAX_BODY_MB=0` 表示完全不设上限（只剩内存和浏览器/HTTP 栈的限制）。
 */
const MAX_BODY_MB_RAW = String(process.env.DSH_MINDMAP_MAX_BODY_MB ?? '').trim()
const MAX_BODY_MB_ASKED = Number(MAX_BODY_MB_RAW)
const MAX_BODY_MB = MAX_BODY_MB_RAW !== '' && Number.isFinite(MAX_BODY_MB_ASKED) ? Math.max(0, MAX_BODY_MB_ASKED) : 512
const MAX_BODY = MAX_BODY_MB * 1024 * 1024
const MAX_BODY_LABEL = MAX_BODY ? MAX_BODY_MB + 'MB' : '不限'

const SIX = { concept: '概念', formula: '公式', derivation: '推导', example: '例子', pitfall: '易错' }
export const inject = ['webServer']

/* ---------------------------------------------------------------- 基础工具 */

let queue = Promise.resolve()
let HOST_CTX = null
/** 启动时探测到的 DSH 能力（只读快照）。给日志、GET /api/dsh 和排障用。 */
let DSH_CAPS = null
function serial(fn) {
  const next = queue.then(fn, fn)
  queue = next.catch(() => {})
  return next
}

function newId() {
  return 'mm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function hashDoc(core) {
  return createHash('sha1').update(JSON.stringify(core)).digest('hex').slice(0, 16)
}

function normalizeDoc(raw, fallbackId, fallbackTitle) {
  const now = new Date().toISOString()
  const core = {
    version: 1,
    id: String(raw?.id || fallbackId || newId()),
    title: String(raw?.title || fallbackTitle || '未命名导图').slice(0, 200),
    view: raw?.view && typeof raw.view === 'object' ? raw.view : { x: 0, y: 0, zoom: 1 },
    theme: raw?.theme && typeof raw.theme === 'object' ? raw.theme : undefined,
    settings: raw?.settings && typeof raw.settings === 'object' ? raw.settings : undefined,
    cards: Array.isArray(raw?.cards) ? raw.cards : [],
    edges: Array.isArray(raw?.edges) ? raw.edges : [],
    paths: Array.isArray(raw?.paths) ? raw.paths : [],
    createdAt: raw?.createdAt || now,
    updatedAt: now,
  }
  if (core.theme === undefined) delete core.theme
  if (core.settings === undefined) delete core.settings
  return { core, revision: hashDoc(core) }
}

function packDoc(core) {
  return { ...core, revision: hashDoc(core) }
}

/**
 * 第一次装好（`data/index.json` 还不存在）时，把模板里的「欢迎使用」示例图复制进库。
 *
 * 只在「从没用过这个插件」这一刻发生一次：库里已经有图、或者用户把这张图删了，
 * 都不会再自动塞回来（判据就是 index.json 在不在）。
 */
async function seedWelcome() {
  if (!existsSync(WELCOME)) return false
  const dir = join(MAPS, WELCOME_ID)
  const file = join(dir, 'map.dshmm')
  const now = new Date().toISOString()
  // 上次复制到一半就退出（文件在、index 没写）：把这张图直接收进索引，不重复复制
  if (existsSync(file)) {
    const raw = JSON.parse(await readFile(file, 'utf8'))
    const title = String(raw?.title || '欢迎使用')
    await writeIndex({
      version: 2,
      folders: [],
      maps: [{ id: WELCOME_ID, title, group: '', folderId: '', createdAt: raw?.createdAt || now, updatedAt: raw?.updatedAt || now, archived: false }],
      trash: [],
    })
    return true
  }
  await mkdir(MAPS, { recursive: true })
  await cp(WELCOME, dir, { recursive: true })
  await mkdir(join(dir, 'assets'), { recursive: true })
  await mkdir(join(dir, 'materials'), { recursive: true })
  await mkdir(join(dir, 'mindmap'), { recursive: true })
  const raw = JSON.parse(await readFile(file, 'utf8'))
  const { core } = normalizeDoc({ ...raw, id: WELCOME_ID, createdAt: now }, WELCOME_ID, '欢迎使用')
  await writeDocFile(WELCOME_ID, packDoc(core))
  await writeIndex({
    version: 2,
    folders: [],
    maps: [{ id: WELCOME_ID, title: core.title, group: '', folderId: '', createdAt: now, updatedAt: now, archived: false }],
    trash: [],
  })
  return true
}

let seedTask = null
async function ensureDirs() {
  await mkdir(MAPS, { recursive: true })
  await mkdir(TRASH, { recursive: true })
  if (existsSync(INDEX)) return
  seedTask = seedTask || seedWelcome().catch(() => false)
  await seedTask
  if (!existsSync(INDEX)) await writeFile(INDEX, JSON.stringify({ version: 2, folders: [], maps: [], trash: [] }, null, 2), 'utf8')
}

/**
 * 文件夹（`index.json` v2 的 `folders`）。
 *
 * 旧的 `map.group` 只是一个 40 字的字符串，只在列表里当小标题；这一版换成真正的文件夹：
 * 可嵌套、可改名/删除/拖拽。`group` 字段继续写（老版本插件和导出还认它），
 * 但界面只读 `folderId`。老数据在 readIndex 里就地推导、**不额外写盘**：
 * 第一次有写操作时自然落成 v2（tmp + rename 原子写）。
 */
function isFolderId(id) {
  return /^f_[a-z0-9]+$/.test(String(id || ''))
}

/** 老数据没有 id：同名 group 必须每次都推出同一个文件夹 id，否则每读一次就多一个空文件夹。 */
function folderIdForName(name) {
  return 'f_' + createHash('sha1').update('group:' + name).digest('hex').slice(0, 8)
}

function cleanFolderName(name) {
  const text = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40)
  if (!text) throw new Error('文件夹名不能为空')
  return text
}

/**
 * 把磁盘上的 folders + maps 收拾成能渲染的形状：
 *  - 老 `group` 字符串 → 根文件夹（同名合并）；
 *  - `parentId` 指向不存在的文件夹、或链条成环 → 提回根目录（宁可少一层，也不能让列表渲染不出来）。
 */
function normalizeIndex(parsed) {
  const now = new Date().toISOString()
  const folders = []
  const byId = new Map()
  for (const item of Array.isArray(parsed.folders) ? parsed.folders : []) {
    if (!item || !isFolderId(item.id) || byId.has(item.id)) continue
    const colorIdx = Number(item.colorIdx)
    const folder = {
      id: item.id,
      name: String(item.name || '').replace(/\s+/g, ' ').trim().slice(0, 40) || '未命名文件夹',
      parentId: isFolderId(item.parentId) ? item.parentId : '',
      colorIdx: Number.isFinite(colorIdx) ? Math.abs(Math.trunc(colorIdx)) % 8 : folders.length % 8,
      createdAt: item.createdAt || now,
    }
    folders.push(folder)
    byId.set(folder.id, folder)
  }

  const maps = (Array.isArray(parsed.maps) ? parsed.maps : []).map((map) => ({ ...map }))
  for (const map of maps) {
    // 已经有 folderId（新数据）：只做有效性校验，空字符串是合法的「未分类」。
    // 不能回落到 group —— 否则把图移出文件夹后，旧 group 会把它又挪回去。
    if (Object.prototype.hasOwnProperty.call(map, 'folderId')) {
      if (!isFolderId(map.folderId) || !byId.has(map.folderId)) map.folderId = ''
      continue
    }
    const name = String(map.group || '').replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!name) {
      map.folderId = ''
      continue
    }
    let folder = folders.find((f) => !f.parentId && f.name === name)
    if (!folder) {
      const id = folderIdForName(name)
      folder = byId.get(id) || { id, name, parentId: '', colorIdx: folders.length % 8, createdAt: map.createdAt || now }
      if (!byId.has(folder.id)) {
        folders.push(folder)
        byId.set(folder.id, folder)
      }
    }
    map.folderId = folder.id
  }

  for (const folder of folders) {
    if (folder.parentId && !byId.has(folder.parentId)) folder.parentId = ''
    let cursor = folder.parentId ? byId.get(folder.parentId) : null
    let hops = 0
    while (cursor && hops < 64) {
      if (cursor.id === folder.id) {
        folder.parentId = ''
        break
      }
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null
      hops += 1
    }
    if (hops >= 64) folder.parentId = ''
  }

  return {
    version: 2,
    folders,
    maps,
    trash: Array.isArray(parsed.trash) ? parsed.trash : [],
  }
}

async function readIndex() {
  await ensureDirs()
  try {
    const raw = await readFile(INDEX, 'utf8')
    return normalizeIndex(JSON.parse(raw))
  } catch {
    return { version: 2, folders: [], maps: [], trash: [] }
  }
}

async function writeIndex(index) {
  const tmp = INDEX + '.tmp'
  await writeFile(tmp, JSON.stringify(index, null, 2), 'utf8')
  await rename(tmp, INDEX)
}

function mapDir(id) {
  if (!/^mm_[a-z0-9]+$/.test(String(id || ''))) throw new Error('导图 id 不合法')
  return join(MAPS, id)
}

async function readDocFile(id) {
  const file = join(mapDir(id), 'map.dshmm')
  const raw = await readFile(file, 'utf8')
  return JSON.parse(raw)
}

async function writeDocFile(id, doc) {
  const dir = mapDir(id)
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'map.dshmm')
  const tmp = file + '.tmp'
  await writeFile(tmp, JSON.stringify(doc, null, 2), 'utf8')
  await rename(tmp, file)
}

/* ---------------------------------------------------------------- 业务操作 */

async function listMaps() {
  const index = await readIndex()
  await ensureDirs()
  const maps = []
  for (const entry of index.maps) {
    let cardCount = 0
    let stats = null
    try {
      const doc = await readDocFile(entry.id)
      cardCount = Array.isArray(doc.cards) ? doc.cards.length : 0
      // 库卡片上的复习进度：已会 / 待复习 / 有疑问 / 今天到期
      stats = masteryStats(doc.cards || [])
    } catch {
      /* 文件丢了也不该让列表崩 */
    }
    maps.push({ ...entry, folderId: entry.folderId || '', cardCount, stats })
  }
  return { maps, trash: index.trash, folders: index.folders }
}

async function createMap(title, folderId, group) {
  return serial(async () => {
    const index = await readIndex()
    const id = newId()
    const dir = mapDir(id)
    const target = isFolderId(folderId) && index.folders.some((f) => f.id === folderId) ? folderId : ''
    await mkdir(join(dir, 'assets'), { recursive: true })
    await mkdir(join(dir, 'materials'), { recursive: true })
    await mkdir(join(dir, 'mindmap'), { recursive: true })
    const name = String(title || '未命名导图').slice(0, 120)
    const now = new Date().toISOString()
    const core = {
      version: 1,
      id,
      title: name,
      view: { x: 0, y: 0, zoom: 1 },
      theme: {
        preset: 'black-grid',
        bg: '#0d0d0f',
        grid: '#232329',
        gridSize: 32,
        gridVisible: true,
        accent: '#7aa2ff',
        panel: '#14151a',
        heading: {
          1: { bg: '#182238', border: '#7aa2ff' },
          2: { bg: '#171c28', border: '#5b76c0' },
          3: { bg: '#161a24', border: '#46527a' },
        },
      },
      settings: { learnMode: 'full', legendVisible: true, figuresEnabled: true },
      cards: [
        {
          id: 'c' + Date.now().toString(36),
          level: 1,
          type: 'card',
          x: 0,
          y: 0,
          w: 320,
          h: 64,
          autoSize: true,
          text: '# ' + name,
          tags: [],
          state: 'none',
          collapsed: false,
          image: null,
          source: null,
          createdBy: 'user',
        },
      ],
      edges: [],
      paths: [],
      createdAt: now,
      updatedAt: now,
    }
    const doc = packDoc(core)
    await writeDocFile(id, doc)
    index.maps.unshift({
      id,
      title: name,
      // group 保留给老版本/导出看：没有文件夹时它还是那张图的分组名
      group: target ? '' : String(group || '').slice(0, 40),
      folderId: target,
      createdAt: now,
      updatedAt: now,
      archived: false,
    })
    await writeIndex(index)
    return { id, title: name, folderId: target, doc }
  })
}

async function renameMap(id, title, folderId, group) {
  return serial(async () => {
    const index = await readIndex()
    const entry = index.maps.find((m) => m.id === id)
    const doc = await readDocFile(id)
    const nextTitle = title === undefined || title === null ? doc.title : String(title).slice(0, 120)
    doc.title = nextTitle
    doc.updatedAt = new Date().toISOString()
    if (entry) {
      entry.title = nextTitle
      // folderId 传了就以它为准（'' 也是有效值：移出文件夹）；没传就只改名字
      if (folderId !== undefined) {
        entry.folderId = isFolderId(folderId) && index.folders.some((f) => f.id === folderId) ? folderId : ''
        if (!entry.folderId && group !== undefined) entry.group = String(group || '').slice(0, 40)
        else entry.group = ''
      } else if (group !== undefined) {
        entry.group = String(group || '').slice(0, 40)
      }
      entry.updatedAt = doc.updatedAt
    }
    await writeDocFile(id, packDoc(doc))
    await writeIndex(index)
    // Agent 名称与导图名同步：会话标题钉成新名字
    if (SESSION_AGENTS) await SESSION_AGENTS.syncTitle(id).catch(() => {})
    return { id, title: nextTitle, doc }
  })
}

async function copyDir(src, dest) {
  await mkdir(dest, { recursive: true })
  for (const entry of await readdir(src, { withFileTypes: true })) {
    const from = join(src, entry.name)
    const to = join(dest, entry.name)
    if (entry.isDirectory()) await copyDir(from, to)
    else if (entry.isFile()) await copyFile(from, to)
  }
}

async function copyMap(id) {
  return serial(async () => {
    const index = await readIndex()
    const source = index.maps.find((m) => m.id === id)
    if (!source) throw new Error('导图不存在')
    const nextId = newId()
    const doc = await readDocFile(id)
    const title = source.title + ' 副本'
    const dir = mapDir(nextId)
    await mkdir(dir, { recursive: true })
    await copyDir(join(mapDir(id), 'assets'), join(dir, 'assets'))
    await mkdir(join(dir, 'materials'), { recursive: true })
    await mkdir(join(dir, 'mindmap'), { recursive: true })
    const nextDoc = packDoc({
      ...doc,
      id: nextId,
      title,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    await writeDocFile(nextId, nextDoc)
    index.maps.unshift({
      id: nextId,
      title,
      group: source.group || '',
      folderId: source.folderId || '',
      createdAt: nextDoc.createdAt,
      updatedAt: nextDoc.updatedAt,
      archived: false,
    })
    await writeIndex(index)
    return { id: nextId, title }
  })
}

/** 删图时停掉这条会话并在列表里归档它（历史仍留在宿主里）。 */
async function dropMapSession(id) {
  try {
    await SESSION_AGENTS?.retire(id)
  } catch (error) {
    logLine(`停会话失败 ${id}：` + String(error?.message || error))
  }
}

async function deleteMap(id) {
  return serial(async () => {
    // 先把这张图的会话 Agent 停掉，否则它还在往即将被移走的目录里写
    await dropMapSession(id)
    const index = await readIndex()
    const slot = index.maps.findIndex((m) => m.id === id)
    if (slot < 0) throw new Error('导图不存在')
    const entry = index.maps[slot]
    index.maps.splice(slot, 1)
    const dirName = id + '__' + Date.now()
    await mkdir(TRASH, { recursive: true })
    await rename(mapDir(id), join(TRASH, dirName))
    index.trash.unshift({ id, title: entry.title, folderId: entry.folderId || '', deletedAt: new Date().toISOString(), dir: dirName })
    await writeIndex(index)
    return { ok: true }
  })
}

async function restoreMap(id) {
  return serial(async () => {
    const index = await readIndex()
    const slot = index.trash.findIndex((t) => t.id === id)
    if (slot < 0) throw new Error('回收站里没有这张导图')
    const entry = index.trash[slot]
    const target = mapDir(id)
    if (existsSync(target)) throw new Error('同名目录已存在，无法恢复')
    await rename(join(TRASH, entry.dir), target)
    index.trash.splice(slot, 1)
    // 原文件夹还在就放回去，没了就落根目录（不因为文件夹被删过就让图「消失」）
    const folderId = isFolderId(entry.folderId) && index.folders.some((f) => f.id === entry.folderId) ? entry.folderId : ''
    index.maps.unshift({ id, title: entry.title, group: '', folderId, createdAt: entry.deletedAt, updatedAt: entry.deletedAt, archived: false })
    await writeIndex(index)
    return { ok: true, id, folderId }
  })
}

async function purgeMap(id) {
  return serial(async () => {
    await dropMapSession(id)
    const index = await readIndex()
    const slot = index.trash.findIndex((t) => t.id === id)
    if (slot < 0) return { ok: true }
    const [entry] = index.trash.splice(slot, 1)
    await rm(join(TRASH, entry.dir), { recursive: true, force: true })
    await writeIndex(index)
    return { ok: true }
  })
}

/* ---------------------------------------------------------------- 文件夹 */

/** 文件夹 id：`f_` + base36，和导图 id 一样只吃小写字母数字（写进 URL/文件名都安全）。 */
function newFolderId() {
  return 'f_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
}

function folderExists(index, id) {
  return isFolderId(id) && index.folders.some((f) => f.id === id)
}

async function createFolder(name, parentId) {
  return serial(async () => {
    const index = await readIndex()
    const parent = folderExists(index, parentId) ? parentId : ''
    const folder = {
      id: newFolderId(),
      name: cleanFolderName(name),
      parentId: parent,
      colorIdx: index.folders.length % 8,
      createdAt: new Date().toISOString(),
    }
    index.folders.push(folder)
    await writeIndex(index)
    return { folder, folders: index.folders }
  })
}

async function renameFolder(id, name) {
  return serial(async () => {
    const index = await readIndex()
    const folder = index.folders.find((f) => f.id === id)
    if (!folder) throw new Error('文件夹不存在')
    folder.name = cleanFolderName(name)
    await writeIndex(index)
    return { folder, folders: index.folders }
  })
}

/**
 * 删除文件夹 = **解散**它：里面的图和子文件夹上移到它的父级，一张图都不删。
 * 真正删图只能走「删除导图」（进回收站，还能恢复）；这里不提供「连图一起删」，
 * 免得一次误点把几十张图一起送进回收站。
 */
async function deleteFolder(id) {
  return serial(async () => {
    const index = await readIndex()
    const folder = index.folders.find((f) => f.id === id)
    if (!folder) throw new Error('文件夹不存在')
    const parent = folder.parentId || ''
    index.folders = index.folders.filter((f) => f.id !== id)
    let childFolders = 0
    for (const item of index.folders) {
      if (item.parentId !== id) continue
      item.parentId = parent
      childFolders += 1
    }
    let movedMaps = 0
    for (const map of index.maps) {
      if (map.folderId !== id) continue
      map.folderId = parent
      movedMaps += 1
    }
    await writeIndex(index)
    return { ok: true, movedMaps, childFolders, folder, folders: index.folders }
  })
}

async function moveFolder(id, parentId) {
  return serial(async () => {
    const index = await readIndex()
    const folder = index.folders.find((f) => f.id === id)
    if (!folder) throw new Error('文件夹不存在')
    const next = folderExists(index, parentId) ? parentId : ''
    if (next) {
      // 不能塞进自己或自己的子孙里（否则整棵子树从树上掉下来，再也点不到）
      let cursor = index.folders.find((f) => f.id === next)
      let hops = 0
      while (cursor && hops < 64) {
        if (cursor.id === id) throw new Error('不能把文件夹移到它自己里面')
        cursor = cursor.parentId ? index.folders.find((f) => f.id === cursor.parentId) : null
        hops += 1
      }
    }
    folder.parentId = next
    await writeIndex(index)
    return { ok: true, folder, folders: index.folders }
  })
}

/** 挪一张图（拖拽 / 「移动到…」都用它）。'' = 未分类。 */
async function moveMap(id, folderId) {
  return serial(async () => {
    const index = await readIndex()
    const entry = index.maps.find((m) => m.id === id)
    if (!entry) throw new Error('导图不存在')
    entry.folderId = folderExists(index, folderId) ? folderId : ''
    // 老字段一起清掉：留着旧 group，装回老版本时这张图会被归回原来那个分组
    entry.group = ''
    await writeIndex(index)
    return { ok: true, id, folderId: entry.folderId }
  })
}

async function readMap(id) {
  const doc = await readDocFile(id)
  return { doc }
}

async function saveMap(id, incoming) {
  return serial(async () => {
    const current = await readDocFile(id)
    if (incoming?.revision && incoming.revision !== current.revision) {
      return { ok: false, conflict: true, revision: current.revision, doc: current }
    }
    await maybeSnapshot(id, JSON.stringify(current, null, 2))
    const { core } = normalizeDoc(incoming, id, current.title)
    core.id = id
    core.createdAt = current.createdAt || core.createdAt
    if (!incoming?.title) core.title = current.title
    const doc = packDoc(core)
    await writeDocFile(id, doc)
    const index = await readIndex()
    const entry = index.maps.find((m) => m.id === id)
    if (entry) {
      entry.updatedAt = core.updatedAt
      entry.title = core.title
      await writeIndex(index)
    }
    return { ok: true, revision: doc.revision, updatedAt: core.updatedAt }
  })
}

/**
 * 「这次写入之后排多大范围」——AI 生成 / 加卡写完图都要按真实尺寸排一次，
 * 但排整张图还是只排新树，取决于它写进来的东西是「另开的树」还是「并进现有体系」：
 *
 *   另开的树（`mode:"new"`，且一条边都没连到旧卡）→ 只排这一批新树（客户端把它们
 *   整块摆到已有内容右边 / 下面，旧卡一个字节不动）；
 *   并进现有体系（`mode:"merge"`，或有边连到旧卡）→ 整张图重排。
 *
 * 返回 null = 整张图；返回 id 数组 = 只排这些卡所在的树。
 */
function relayoutScope(applied, oldCards) {
  if (applied.mode !== 'new') return null
  const oldIds = new Set((oldCards || []).map((card) => card.id))
  // 只认「主干 / 解答」这种父子边：一条 related 支线连到旧卡只是关联，不代表并进了那棵树
  const touchesOld = (applied.edges || []).some(
    (edge) => isParentEdge(edge) && (oldIds.has(edge.from) || oldIds.has(edge.to)),
  )
  if (touchesOld) return null
  return applied.cards.map((card) => card.id)
}

/**
 * Agent 改图入口：在同一个串行锁里读→改→写，与用户保存共享 revision 语义。
 * 冲突重试 3 次（正常路径下这里不会被触发，因为写都已经排队了）。
 */
async function applyPlanToMap(id, plan, options = {}) {
  return serial(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id)
      const seen = current.revision
      const applied = applyPlan(current, plan, { context: buildContext(current), images: options.images || [] })
      // 新长出来的树摆到已有内容右边 / 下面（和排版同一套规则）：只动新卡，旧卡不动
      placeNewTrees(current.cards || [], applied.cards, applied.edges, current.settings?.layoutStyle)
      // 新卡位置只是估算：让客户端拿到真实尺寸后再排一次（排完会自己关掉）。
      // 排整张图还是只排这批新树，见 relayoutScope；`relayout:false` 用于「一张卡贴上去，
      // 别为了它重排整张图」这类调用（出题、逐片生成）。
      const settings = { ...(current.settings || {}) }
      if (options.relayout !== false && applied.cards.length > 0) {
        const scope = relayoutScope(applied, current.cards)
        settings.autoLayout = true
        if (scope && scope.length) settings.autoLayoutIds = scope
        else delete settings.autoLayoutIds
      }
      const next = {
        ...current,
        cards: [...(current.cards || []), ...applied.cards],
        edges: [...(current.edges || []), ...applied.edges],
        settings,
        updatedAt: new Date().toISOString(),
      }
      delete next.revision
      const doc = packDoc(normalizeDoc(next, id, current.title).core)
      const again = await readDocFile(id)
      if (again.revision !== seen) continue
      await maybeSnapshot(id, JSON.stringify(current, null, 2))
      await writeDocFile(id, doc)
      const index = await readIndex()
      const entry = index.maps.find((m) => m.id === id)
      if (entry) {
        entry.updatedAt = doc.updatedAt
        await writeIndex(index)
      }
      return {
        revision: doc.revision,
        cards: applied.stats.cards,
        edges: applied.stats.edges,
        // 模型给的超过单次上限时，如实告诉调用方少写了多少张（以前是静默截断）
        droppedCards: applied.stats.droppedCards || 0,
        droppedEdges: applied.stats.droppedEdges || 0,
        ids: applied.cards.map((card) => card.id),
        reason: applied.reason,
        mode: applied.mode,
        attachTo: applied.attachTo,
      }
    }
    throw new Error('导图连续 3 次被别的写入抢先，先让用户停一下再试')
  })
}

/**
 * 只改「排一次版」这一个意图（不碰卡片）。
 *
 * 逐片生成是一片一片写盘的，每片都触发整图重排既慢又会在生成过程中把画面甩来甩去，
 * 所以那批写入统一用 `relayout:false`，等全部写完再由这里置一次：整张图排一次。
 */
async function requestRelayout(id) {
  return serial(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id)
      const seen = current.revision
      if (!(current.cards || []).length) return false
      const settings = { ...(current.settings || {}), autoLayout: true }
      delete settings.autoLayoutIds
      const next = { ...current, settings, updatedAt: new Date().toISOString() }
      delete next.revision
      const doc = packDoc(normalizeDoc(next, id, current.title).core)
      const again = await readDocFile(id)
      if (again.revision !== seen) continue
      await writeDocFile(id, doc)
      const index = await readIndex()
      const entry = index.maps.find((m) => m.id === id)
      if (entry) {
        entry.updatedAt = doc.updatedAt
        await writeIndex(index)
      }
      return doc.revision
    }
    return ''
  })
}

/**
 * Agent 改已有卡片的入口（mindmap_update）：跟 applyPlanToMap 一样在串行锁里读→改→写。
 * 只改卡片字段，不动结构与位置；正文/级别变了客户端会重新量高（不触发整图重排）。
 */
async function applyCardUpdatesToMap(id, updates) {
  return serial(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id)
      const seen = current.revision
      const result = applyCardUpdates(current.cards || [], updates)
      if (!result.updated.length) {
        return { revision: current.revision, updated: [], skipped: result.skipped }
      }
      const next = {
        ...current,
        cards: result.cards,
        updatedAt: new Date().toISOString(),
      }
      delete next.revision
      const doc = packDoc(normalizeDoc(next, id, current.title).core)
      const again = await readDocFile(id)
      if (again.revision !== seen) continue
      await maybeSnapshot(id, JSON.stringify(current, null, 2))
      await writeDocFile(id, doc)
      const index = await readIndex()
      const entry = index.maps.find((m) => m.id === id)
      if (entry) {
        entry.updatedAt = doc.updatedAt
        await writeIndex(index)
      }
      return { revision: doc.revision, updated: result.updated, skipped: result.skipped }
    }
    throw new Error('导图连续 3 次被别的写入抢先，先让用户停一下再试')
  })
}

/**
 * 把一段讲解挂到卡片的 `note` 上——**衍生内容，不改正文、不新建子卡**。
 * 卡片下方那个「讲解」框显示的就是它；同一张卡收第二次是追加，不是覆盖。
 */
async function appendCardNote(id, cardId, text) {
  return serial(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id)
      const seen = current.revision
      const card = (current.cards || []).find((c) => c.id === cardId)
      if (!card) throw new Error('这张卡片已经不在了')
      const piece = String(text || '').trim()
      if (!piece) throw new Error('讲解是空的')
      const before = String(card.note || '').trim()
      card.note = (before ? before + '\n\n——\n\n' : '') + piece.slice(0, 6000)
      const next = { ...current, updatedAt: new Date().toISOString() }
      delete next.revision
      const doc = packDoc(normalizeDoc(next, id, current.title).core)
      const again = await readDocFile(id)
      if (again.revision !== seen) continue
      await maybeSnapshot(id, JSON.stringify(current, null, 2))
      await writeDocFile(id, doc)
      const index = await readIndex()
      const entry = index.maps.find((m) => m.id === id)
      if (entry) {
        entry.updatedAt = doc.updatedAt
        await writeIndex(index)
      }
      return { revision: doc.revision, cardId }
    }
    throw new Error('导图连续 3 次被别的写入抢先，先让用户停一下再试')
  })
}

/** 清空某张卡的讲解框（只动 note，不动正文与结构）。 */
async function clearCardNote(id, cardId) {
  return serial(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id)
      const seen = current.revision
      const card = (current.cards || []).find((c) => c.id === cardId)
      if (!card) throw new Error('这张卡片已经不在了')
      if (!card.note) return { revision: current.revision }
      delete card.note
      const next = { ...current, updatedAt: new Date().toISOString() }
      delete next.revision
      const doc = packDoc(normalizeDoc(next, id, current.title).core)
      const again = await readDocFile(id)
      if (again.revision !== seen) continue
      await writeDocFile(id, doc)
      const index = await readIndex()
      const entry = index.maps.find((m) => m.id === id)
      if (entry) {
        entry.updatedAt = doc.updatedAt
        await writeIndex(index)
      }
      return { revision: doc.revision }
    }
    throw new Error('导图连续 3 次被别的写入抢先，先让用户停一下再试')
  })
}

const LOGS = join(DATA, 'logs')
const LOG_FILE = join(LOGS, 'agent.log')
const LOG_MAX = 512 * 1024

/** 会话/工具/降级的失败都落一行盘，用户在界面上看到的错也能对上号。 */
async function writeLog(message) {
  try {
    await mkdir(LOGS, { recursive: true })
    const line = new Date().toISOString() + ' ' + String(message).replace(/\s+/g, ' ').slice(0, 1000) + '\n'
    await appendFile(LOG_FILE, line, 'utf8')
    const info = await stat(LOG_FILE)
    if (info.size > LOG_MAX) await writeFile(LOG_FILE, '', 'utf8')
  } catch {
    /* 日志失败不影响主流程 */
  }
}

function logLine(message) {
  console.warn('[dsh-mindmap] ' + message)
  writeLog(message).catch(() => {})
}

let SESSION_AGENTS = null
function sessionAgents() {
  SESSION_AGENTS ??= createSessionAgents({
    ctx: () => HOST_CTX,
    log: logLine,
    mapDir,
    workspaceDir: () => join(DATA, 'mindmap'),
    dataDir: () => DATA,
    readDoc: readDocFile,
    applyPlanToMap,
    applyCardUpdatesToMap,
    listMaterials: loadMaterials,
    readMaterial: (id, material) => readMaterialText(mapDir(id), material),
    modelChoice: (id) => modelChoiceFor(id),
    materialImages: (id) => listMaterialImages(id),
    cropFigure: (id, rel, crop) => cropFigure(id, rel, crop),
    saveGeneratedAsset: (id, markup) => saveGeneratedAsset(id, markup),
  })
  return SESSION_AGENTS
}

/**
 * 启动时把工作区收拢成一个：
 *   · 确保「思维导图」工作区存在（data/mindmap/）；
 *   · 把每张图已有的会话挂进去；
 *   · 删掉早期按图拆出来的旧工作区登记（只撤登记，不动目录与会话）。
 */
async function repairWorkspacesOnBoot() {
  try {
    const registry = HOST_CTX?.get?.('workspaceRegistry')
    if (!registry || typeof registry.create !== 'function') return
    const agents = sessionAgents()
    await agents.ensureWorkspace()

    const index = await readIndex()
    const keep = []
    for (const entry of index.maps) {
      const file = join(mapDir(entry.id), 'mindmap', 'agent.json')
      if (!existsSync(file)) continue
      try {
        const binding = JSON.parse(await readFile(file, 'utf8'))
        if (binding.sessionId) keep.push(binding.sessionId)
        await agents.repairWorkspace(entry.id)
      } catch (error) {
        logLine(`补挂会话失败 ${entry.id}：` + String(error?.message || error))
      }
    }
    try {
      const pruned = await agents.pruneWorkspace(keep)
      if (pruned > 0) logLine(`摘掉 ${pruned} 条已不存在的会话`)
    } catch (error) {
      logLine('清理幽灵会话失败：' + String(error?.message || error))
    }

    // 清掉旧版本留下的「一图一工作区」
    for (const workspace of registry.list()) {
      if (!String(workspace.path || '').startsWith(MAPS + sep)) continue
      try {
        await registry.delete(workspace.id)
        logLine(`移除旧工作区 ${workspace.title}`)
      } catch (error) {
        logLine(`移除旧工作区失败 ${workspace.path}：` + String(error?.message || error))
      }
    }
  } catch (error) {
    logLine('工作区整理失败：' + String(error?.message || error))
  }
}

async function saveAsset(id, name, base64) {
  const dir = join(mapDir(id), 'assets')
  await mkdir(dir, { recursive: true })
  const ext = (extname(String(name || '') || '.png') || '.png').toLowerCase().replace(/[^.a-z0-9]/g, '')
  const safe = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + ext
  const bytes = Buffer.from(String(base64 || ''), 'base64')
  if (!bytes.length) throw new Error('空图片')
  if (bytes.length > 24 * 1024 * 1024) throw new Error('图片超过 24MB')
  await writeFile(join(dir, safe), bytes)
  return { path: 'assets/' + safe, size: bytes.length }
}

async function readAsset(id, rel) {
  const base = mapDir(id)
  const clean = String(rel || '').replace(/\\/g, '/')
  if (!/^assets\/[A-Za-z0-9._-]+$/.test(clean)) throw new Error('资源路径不合法')
  const file = resolve(base, clean)
  if (!file.startsWith(resolve(base) + sep)) throw new Error('资源路径越界')
  const bytes = await readFile(file)
  return { bytes, type: mimeOf(file) }
}

function mimeOf(file) {
  const ext = extname(file).toLowerCase()
  return (
    {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.woff2': 'font/woff2',
      '.woff': 'font/woff',
      '.ttf': 'font/ttf',
      '.css': 'text/css; charset=utf-8',
    }[ext] || 'application/octet-stream'
  )
}

/* ---------------------------------------------------------------- 材料与 Agent */

const RUNS = new Map()

async function loadMaterials(id) {
  const file = join(mapDir(id), 'mindmap', 'materials.json')
  try {
    const raw = await readFile(file, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed.materials) ? parsed.materials : []
  } catch {
    return []
  }
}

async function saveMaterials(id, materials) {
  const dir = join(mapDir(id), 'mindmap')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'materials.json'), JSON.stringify({ version: 1, materials }, null, 2), 'utf8')
}

/**
 * 记下「这份材料已经生成过导图」。
 *  · generatedAt → 材料卡上的按钮变「已生成」，同一份材料不再重复生成；
 *  · generatedPartial + generatedRemaining → 大材料一次建不完（MAX_CHAPTERS 上限），按钮变「继续生成」，
 *    接着建时 runChunkedBuild 会跳过已经长出子卡的章，不会重复。
 * 只有生成真的走完（phase=done）才会调到这里；失败不记，用户可以直接重试。
 */
async function markMaterialGenerated(id, materialId, info) {
  if (!materialId) return
  try {
    const list = await loadMaterials(id)
    const item = list.find((entry) => entry.id === materialId)
    if (!item) return
    item.generatedAt = new Date().toISOString()
    item.generatedCards = Number(info && info.cards) || 0
    item.generatedPartial = Boolean(info && info.partial)
    item.generatedRemaining = Number(info && info.remaining) || 0
    await saveMaterials(id, list)
  } catch {
    /* 记不上不影响已经建好的图 */
  }
}

/**
 * 这张图现在用哪个模型 / 想多深（`mindmap/model.json`）。
 * 没有存过就按宿主默认模型 + DeepSeek 的「标准」档算；目录读不到时 provider/model 为空，
 * 调用方沿用宿主默认（别硬编一个不存在的模型）。
 */
async function modelChoiceFor(id) {
  return resolveChoice(HOST_CTX, join(mapDir(id), 'mindmap'))
}

async function importMaterial(id, name, base64) {
  // 格式白名单先拦：文件选择框只是"建议"，直接把接口打的、拖进来的都要挡住
  // 视频单独说清楚「暂不支持」，别让它看起来像格式坏了
  if (VIDEO_EXTS.includes(extname(String(name || '')).toLowerCase())) throw new Error(VIDEO_UNSUPPORTED)
  if (!isMaterialFile(name)) {
    const ext = String(name || '').split('.').pop() || ''
    throw new Error('不支持 .' + ext + ' 格式。能导入的是：' + MATERIAL_LABEL)
  }
  const dir = mapDir(id)
  const assets = join(dir, 'assets')
  const tmpDir = join(dir, 'mindmap', 'tmp')
  await mkdir(tmpDir, { recursive: true })
  await mkdir(assets, { recursive: true })
  // 截断只截主名、把扩展名留住：扩展名一起被截掉时临时文件就「没有格式」，
  // 解析器和 python 侧都认不出来（长文件名的材料以前会因此报「不支持这种格式」）
  const rawName = String(name || 'material')
  const rawExt = extname(rawName).toLowerCase()
  const stemSource = rawExt ? rawName.slice(0, -rawExt.length) : rawName
  const stem = stemSource.replace(/[^\w\u4e00-\u9fa5.-]/g, '_').slice(0, Math.max(8, 80 - rawExt.length))
  const safe = stem + rawExt
  const tmpFile = join(tmpDir, Date.now().toString(36) + '-' + safe)
  const bytes = Buffer.from(String(base64 || ''), 'base64')
  if (!bytes.length) throw new Error('空文件')
  // 文件的真正上限就是请求体上限（base64 放大 4/3，这里比 body 更宽松，只是兜底报错文案）
  if (MAX_BODY && bytes.length > MAX_BODY) {
    throw new Error('文件太大（' + (bytes.length / 1024 / 1024).toFixed(1) + 'MB），当前请求体上限 ' + MAX_BODY_LABEL + '；要更大就设 DSH_MINDMAP_MAX_BODY_MB=0')
  }
  await writeFile(tmpFile, bytes)
  let parsed
  try {
    // 传原始文件名：safe 截到 80 字时可能把扩展名截掉，parseMaterial 要靠它分派格式
    parsed = await parseMaterial(tmpFile, assets, String(name || safe))
  } finally {
    rm(tmpFile, { force: true }).catch(() => {})
  }

  let textFile = null
  if (parsed.text && parsed.text.trim()) {
    const mdName = Date.now().toString(36) + '-' + safe.replace(/\.[^.]+$/, '') + '.md'
    await mkdir(join(dir, 'materials'), { recursive: true })
    await writeFile(join(dir, 'materials', mdName), parsed.text, 'utf8')
    textFile = join('materials', mdName)
  }

  const materials = await loadMaterials(id)
  const body = String(parsed.text || '')
  const record = {
    id: 'mat_' + Date.now().toString(36),
    name: safe,
    kind: parsed.kind,
    size: bytes.length,
    // chars 是**实际存下来的**字数，fullChars 是原文字数：两个不一致才说明被截断了
    chars: body.length,
    fullChars: Number(parsed.chars) || body.length,
    truncated: Boolean(parsed.truncated),
    pages: Number(parsed.pages) || 0,
    // 章节表：读材料、建图分片、检索定位都靠它（纯函数算，不问模型）。
    // 上限只是防呆：以前 400 节，一份 500 页的讲义就会让第 400 节以后的内容「目录里看不见」；
    // 材料不再截断之后这个数得跟着放大（4000 节 ≈ 几千页，材料清单也就多几百 KB）。
    sections: buildSections(body).slice(0, 4000),
    note: parsed.note || '',
    textFile,
    images: (parsed.images || []).map((img) => ({ rel: img.rel, mime: img.mime, at: img.at || null })),
    importedAt: new Date().toISOString(),
  }
  materials.push(record)
  await saveMaterials(id, materials)
  return record
}

function buildImageBlocks(ctx, images) {
  return images
}

/**
 * 材料图库：**所有材料里的图压成一个 1..N 的编号表**。
 * 会话 Agent 的 `mindmap_apply.figure` 用的就是这个编号，`material_read` 列的也是它——
 * 两处必须同一个顺序（按材料导入顺序、材料内按解析顺序）。
 */
async function listMaterialImages(id) {
  const materials = await loadMaterials(id)
  const out = []
  for (const material of materials) {
    for (const img of material.images || []) {
      const slide = /(?:slide|page)(\d+)/i.exec(String(img.rel || ''))
      const size = await imageSizeOf(join(mapDir(id), img.rel))
      out.push({
        rel: img.rel,
        mime: img.mime || '',
        source: material.name,
        materialId: material.id,
        page: slide ? '第 ' + slide[1] + ' 页' : '',
        width: size?.width || 0,
        height: size?.height || 0,
      })
    }
  }
  return out
}

const IMAGE_SIZES = new Map()

/** 从文件头读图片尺寸（PNG / JPEG / GIF / SVG），读不出来返回 null。资产是不可变的，按路径缓存。 */
async function imageSizeOf(file) {
  if (IMAGE_SIZES.has(file)) return IMAGE_SIZES.get(file)
  let buf
  try {
    buf = await readFile(file)
  } catch {
    IMAGE_SIZES.set(file, null)
    return null
  }
  const size = sizeFromBuffer(buf)
  IMAGE_SIZES.set(file, size)
  return size
}

function sizeFromBuffer(buf) {
  if (!buf || buf.length < 16) return null
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    }
    if (buf.toString('ascii', 0, 3) === 'GIF') {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i += 1
          continue
        }
        const marker = buf[i + 1]
        // SOF0..SOF15 里带尺寸，除掉 C4/C8/CC（那是别的段）
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
        }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2
          continue
        }
        const length = buf.readUInt16BE(i + 2)
        if (length < 2) break
        i += 2 + length
      }
      return null
    }
    const head = buf.toString('utf8', 0, Math.min(buf.length, 2048))
    if (/<svg[\s>]/i.test(head)) {
      const viewBox = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(head)
      if (viewBox) return { width: Math.round(Number(viewBox[1])), height: Math.round(Number(viewBox[2])) }
      const w = /<svg[^>]*\bwidth\s*=\s*["'](\d+)/i.exec(head)
      const h = /<svg[^>]*\bheight\s*=\s*["'](\d+)/i.exec(head)
      if (w && h) return { width: Number(w[1]), height: Number(h[1]) }
    }
  } catch {
    return null
  }
  return null
}

/**
 * 裁图：从材料图里取一块，落成**新资产**，卡片 image 直接指向它——
 * 客户端、导出、HTML 导出全都不用改，看到的就已经是裁好的。
 */
async function cropFigure(id, rel, crop) {
  const root = mapDir(id)
  const src = join(root, String(rel || ''))
  if (!rel || !existsSync(src)) throw new Error('找不到原图：' + rel)
  const name = 'crop-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5) + '.png'
  const dst = join(root, 'assets', name)
  const size = await cropImage(src, dst, crop)
  return { rel: 'assets/' + name, mime: 'image/png', source: '材料图（裁剪）', materialId: '', page: '', ...size }
}

const GEN_SVG_LIMIT = 24000

/**
 * Agent 自己画的图：把 svg 标记落成 assets/gen-*.svg，返回图库条目。
 * 只收纯图形——<script>/<foreignObject>/事件属性一律拒（虽然是 <img> 渲染、脚本不会跑，
 * 但让模型能把任意 HTML 写进资产也是没必要的口子）。
 */
async function saveGeneratedAsset(id, markup) {
  const svg = String(markup || '').trim()
  if (!svg || svg.length > GEN_SVG_LIMIT) throw new Error('svg 为空或超过 ' + GEN_SVG_LIMIT + ' 字符')
  if (!/<svg[\s>]/i.test(svg) || !/<\/svg>/i.test(svg)) throw new Error('svg 必须是完整的 <svg>…</svg> 标记')
  if (/<script|<foreignObject|javascript:|on[a-z]+\s*=/i.test(svg)) throw new Error('svg 里不允许脚本、外链或事件属性')
  const name = 'gen-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + '.svg'
  const dir = join(mapDir(id), 'assets')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, name), svg, 'utf8')
  return { rel: 'assets/' + name, mime: 'image/svg+xml', source: 'AI 自绘', materialId: '', page: '' }
}

/* ---------------------------------------------------------------- AI 学习进度 */

/**
 * 学习进度落在 `mindmap/learn.json`，按「路径指纹」存，一张图可以有多条路径。
 *
 * 只存「讲到第几站」——「懂了/有疑问」不在这里，那是卡片自己的 `card.state`，
 * 已经跟着导图保存了。两处各存一份就会出现「导图里改过、进度还是旧的」。
 */
const LEARN_FILE = join('mindmap', 'learn.json')
const LEARN_PATHS_KEEP = 12

async function readLearnStore(id) {
  try {
    const parsed = JSON.parse(await readFile(join(mapDir(id), LEARN_FILE), 'utf8'))
    return parsed && typeof parsed === 'object' && parsed.paths && typeof parsed.paths === 'object'
      ? parsed
      : { version: 1, paths: {} }
  } catch {
    return { version: 1, paths: {} }
  }
}

async function getLearnProgress(id, key) {
  if (!key) return null
  const store = await readLearnStore(id)
  const hit = store.paths[String(key)]
  return hit && Array.isArray(hit.ids) ? hit : null
}

async function setLearnProgress(id, payload) {
  const key = String(payload?.key || '').slice(0, 40)
  if (!key) return { ok: false }
  const ids = Array.isArray(payload?.ids) ? payload.ids.map(String).slice(0, 200) : []
  if (!ids.length) return { ok: false }
  const store = await readLearnStore(id)
  store.paths[key] = {
    ids,
    index: Math.max(0, Math.trunc(Number(payload?.index) || 0)),
    at: String(payload?.at || ''),
    updatedAt: new Date().toISOString(),
  }
  // 只留最近若干条：路径指纹会随编辑变化，旧的不清理会越积越多
  const kept = Object.entries(store.paths)
    .sort((a, b) => String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || '')))
    .slice(0, LEARN_PATHS_KEEP)
  store.paths = Object.fromEntries(kept)
  const file = join(mapDir(id), LEARN_FILE)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(store, null, 2), 'utf8')
  return { ok: true }
}

/* ---------------------------------------------------------------- 整图体检 */

/**
 * 体检 = 拿着图和材料做一次校对，**只出清单、不改图**。
 *
 * 为什么分块：一次把 60 张卡塞给模型，它会开始编问题。按主干子树切成 ≤16 张的块，
 * 每块单独问一次，问题才落得实。块数上限 12，超出的整块跳过并在结果里说明。
 * 为什么没材料就不查「知识错」：那是拿模型当裁判，最不可靠，也最容易吓到人。
 */
const AUDITS = new Map()
const AUDIT_CHUNK_MAX = 16
// 体检按主干子树切块，单块 ≤16 张。上限只做防呆（48 块 ≈ 768 张），
// 不再是 12 块——以前 190 张以上的图后半段根本不体检，界面只写一句"超出部分跳过"。
const AUDIT_CHUNK_LIMIT = 48
// 一次体检里最多为多少块「换说法」再搜（见 run.expandUsed）：材料与图对不上时，
// 块块都搜不到会让 48 块各多一次小请求，封顶兜住成本。
const AUDIT_EXPAND_LIMIT = 6
const AUDIT_TEXT_MAX = 10000
const AUDIT_KINDS = new Set(['mismatch', 'contradiction', 'relation', 'missing', 'duplicate', 'structure', 'unsure'])
const AUDIT_LABELS = {
  mismatch: '与材料不符',
  contradiction: '前后矛盾',
  relation: '关系连错',
  missing: '缺前置',
  duplicate: '重复',
  structure: '结构',
  unsure: '拿不准',
}

function auditIsTrunk(edge) {
  return edge.kind !== 'related' && edge.kind !== 'branch'
}

function auditTitle(card) {
  return String(card?.text || '')
    .replace(/^#{1,6}\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30) || '(空)'
}

/** 按主干子树切块；一棵子树超过 16 张就按下一级拆开，最多拆四层。 */
function auditChunks(doc) {
  const cards = Array.isArray(doc.cards) ? doc.cards : []
  const edges = Array.isArray(doc.edges) ? doc.edges : []
  const byId = new Map(cards.map((card) => [card.id, card]))
  const kids = new Map()
  const hasParent = new Set()
  for (const edge of edges) {
    if (!auditIsTrunk(edge)) continue
    if (!kids.has(edge.from)) kids.set(edge.from, [])
    kids.get(edge.from).push(edge.to)
    hasParent.add(edge.to)
  }
  const subtree = (rootId) => {
    const out = []
    const seen = new Set()
    const walk = (id) => {
      if (!id || seen.has(id) || out.length > 200) return
      seen.add(id)
      out.push(id)
      for (const kid of kids.get(id) || []) walk(kid)
    }
    walk(rootId)
    return out
  }
  const chunks = []
  const emit = (id, depth, trail) => {
    const ids = subtree(id)
    if (!ids.length) return
    const children = kids.get(id) || []
    if (ids.length <= AUDIT_CHUNK_MAX || depth >= 3 || !children.length) {
      chunks.push({ ids, label: auditTitle(byId.get(id)), hint: trail.join(' › ') })
      return
    }
    for (const kid of children) emit(kid, depth + 1, [...trail, auditTitle(byId.get(id))])
  }
  for (const root of cards) {
    if (hasParent.has(root.id)) continue
    emit(root.id, 0, [])
  }
  const covered = new Set(chunks.flatMap((chunk) => chunk.ids))
  const rest = cards.filter((card) => !covered.has(card.id)).map((card) => card.id)
  if (rest.length) chunks.push({ ids: rest.slice(0, AUDIT_CHUNK_MAX), label: '其余卡片', hint: '' })
  return chunks
}

/** 这一块相关的连线，主干和支线都列（支线种类一定要写出来，关系连错就靠它判断）。 */
function auditRelations(doc, ids) {
  const cards = Array.isArray(doc.cards) ? doc.cards : []
  const byId = new Map(cards.map((card) => [card.id, card]))
  const inside = new Set(ids)
  const name = (id) => `${id}（${auditTitle(byId.get(id))}）`
  const lines = []
  for (const edge of Array.isArray(doc.edges) ? doc.edges : []) {
    if (!inside.has(edge.from) && !inside.has(edge.to)) continue
    if (auditIsTrunk(edge)) {
      lines.push(`主干：${name(edge.from)} → ${name(edge.to)}`)
    } else {
      const kind = BRANCH_NAMES[edge.type] || '支线'
      lines.push(`支线（${kind}）：${name(edge.from)} → ${name(edge.to)}${edge.label ? '（标注：' + edge.label + '）' : ''}`)
    }
    if (lines.length >= 30) break
  }
  return lines.join('\n')
}

/** 把这张图所有材料的正文读出来（检索 / 兜底共用，别每个函数各读一遍）。 */
async function materialItems(id, materials) {
  const list = []
  for (const material of Array.isArray(materials) ? materials : []) {
    if (!material.textFile) continue
    try {
      list.push({ name: material.name, text: await readFile(join(mapDir(id), material.textFile), 'utf8') })
    } catch {
      /* 读不到就跳过 */
    }
  }
  return list
}

/**
 * 检索的完整链路：**字面 → 相似度（两字组）→ 换说法（一次小模型调用）**。
 *
 * 中文里同一件事常有好几种说法（「顶点」/「极值点」、「求最值的方法」/「最值的求法」），
 * 光靠 indexOf 会漏。前两级在 `sections.js` 的 `searchTwoTiers`（纯函数、可单测），
 * 第三级让模型把问题改写成教材用词再搜一次——**只有前两级都没命中才会发生**，
 * 所以四路（对话 / 解释 / 体检 / 出题）全开也不会在正常命中时多花一次请求。
 *
 * 全程记一行日志（命中在第几级）：这是判断「要不要上嵌入」的唯一依据，
 * 别凭感觉调阈值。
 */
async function searchMaterialsSmart(id, materials, queries, options = {}) {
  const asked = (Array.isArray(queries) ? queries : [queries]).map((item) => String(item || '').trim()).filter(Boolean)
  const items = await materialItems(id, materials)
  if (!items.length) return { text: '', hits: 0, queries: asked, tier: 'empty' }
  const first = searchTwoTiers(items, asked, options)
  if (first.tier !== 'none') {
    // 第一级（关键词，含三字滑窗）就中的是常态，不记；记下来的都是「第一级没中」的样本
    if (first.tier !== 'keyword') writeLog('[search] 相似度命中：' + asked.join('、') + '（' + first.hits + ' 段）')
    return first
  }
  if (!options.expand) {
    writeLog('[search] 没命中（这条链路没开扩词）：' + asked.join('、'))
    return first
  }
  const terms = await expandQueryTerms(id, asked.join(' '))
  if (terms.length) {
    const second = searchTwoTiers(items, terms, options)
    if (second.tier !== 'none') {
      writeLog('[search] 换说法后命中：' + asked.join('、') + ' → ' + terms.join('、'))
      return { ...second, tier: 'expanded', queries: terms }
    }
  }
  writeLog('[search] 三级都空：' + asked.join('、') + (terms.length ? ' / 改写词：' + terms.join('、') : ''))
  return first
}

/** 把一句话改写成若干个「教材里更可能这么写」的检索词，一行一个。 */
async function expandQueryTerms(id, text) {
  const source = String(text || '').trim().slice(0, 200)
  if (!source) return []
  const selection = await modelChoiceFor(id)
  try {
    const result = await countedStream(id, {
      provider: selection.provider,
      model: selection.model,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text:
                '把下面这句话里的知识点，换成 4–6 个更可能出现在中文教材 / 讲义里的检索词。\n' +
                '要求：同义词、正式术语、常见别名都可以；一行一个；不要编号、不要解释、不要引号。\n\n' +
                source,
            },
          ],
        },
      ],
      maxTokens: 200,
      reasoningEffort: await lowestEffort(selection),
    })
    return String(result.text || '')
      .split('\n')
      .map((line) => line.replace(/^[\s\-*\d.、）)]+/, '').trim())
      .filter((line) => line.length >= 2 && line.length <= 24)
      .slice(0, 6)
  } catch {
    return []
  }
}

/** 把检索结果写成一段提示词片段（含"没命中"和"根本没材料"两种）。 */
function materialBlock(found, queries, hasMaterials) {
  const asked = (queries || []).map((item) => '「' + item + '」').join('、') || '关键词'
  if (!hasMaterials) {
    return '【材料】这张图没有导入材料。只依据导图里的卡片和通用知识回答，补充的部分标「（补充）」，拿不准就说拿不准。'
  }
  if (!found || !found.text) {
    return [
      '【材料检索】用 ' + asked + ' 在材料里**没有命中**。',
      '这次不要假装材料里写过这项内容；只依据导图里的卡片和通用知识回答，',
      '并且明确说清哪部分是（补充）、哪部分拿不准。',
    ].join('\n')
  }
  return '【材料检索】用 ' + asked + ' 命中 ' + found.hits + ' 段原文（引用时以它为准）：\n' + found.text
}

async function startAudit(id) {
  const running = AUDITS.get(id)
  if (running && !running.finished) throw new Error('这张图正在体检，等它跑完再点')
  const doc = await readDocFile(id)
  const cards = Array.isArray(doc.cards) ? doc.cards : []
  if (!cards.length) throw new Error('这张图还没有卡片')
  let chunks = auditChunks(doc)
  if (!chunks.length) throw new Error('没有可检查的内容')
  const skipped = Math.max(0, chunks.length - AUDIT_CHUNK_LIMIT)
  chunks = chunks.slice(0, AUDIT_CHUNK_LIMIT)

  const materials = await loadMaterials(id)
  const byId = new Map(cards.map((card) => [card.id, card]))
  const selection = await modelChoiceFor(id)
  const effort = await lowestEffort(selection)
  const run = {
    runId: 'audit_' + Date.now().toString(36),
    phase: 'running',
    total: chunks.length,
    progress: 0,
    findings: [],
    skipped,
    hasMaterials: Array.isArray(materials) && materials.some((item) => item.textFile),
    // 「换说法」的预算：材料跟这张图对不上时，48 块会块块都搜不到，
    // 不封顶就是 48 次额外请求（约 1.5 分钟 + 48×200 token）。封 6 次足够兜住
    // 「个别块搜不到」的常见情况，又不至于把体检拖长。
    expandUsed: 0,
    startedAt: new Date().toISOString(),
    finished: false,
    error: '',
    // 「停止」用：把当前这次模型请求直接 abort 掉，不用等它跑完
    controller: new AbortController(),
    cancelled: false,
  }
  AUDITS.set(id, run)

  ;(async () => {
    try {
      for (const chunk of chunks) {
        if (run.cancelled) break
        const chunkCards = chunk.ids.map((cid) => byId.get(cid)).filter(Boolean)
        if (chunkCards.length) {
          // 这一块的材料摘录：用块内卡片的首行当检索词，只喂对上号的那几段（不再固定喂前 1 万字）
          const queries = chunkCards
            .map((card) => String(card.text || '').replace(/^#{1,6}\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 24))
            .filter(Boolean)
            .slice(0, 4)
          const found = await searchMaterialsSmart(id, materials, queries, {
            limit: 3,
            maxChars: 2400,
            expand: run.expandUsed < AUDIT_EXPAND_LIMIT,
          })
          if (found.tier === 'expanded' || found.tier === 'none') run.expandUsed += 1
          const instruction = auditInstruction({
            docTitle: doc.title,
            label: chunk.label,
            hint: chunk.hint,
            cards: chunkCards,
            relations: auditRelations(doc, chunk.ids),
            // 有材料但这一块没搜到：也要说清，否则体检会以为"这张图没有材料"从而放开评对错
            materialText: found.text || (materials.length ? '（这几张卡的标题在材料里没有搜到对应段落，不要凭材料判知识对错）' : ''),
          })
          let raw = ''
          try {
            const result = await countedStream(id, {
              provider: selection.provider,
              model: selection.model,
              messages: [{ role: 'user', content: [{ type: 'text', text: instruction }] }],
              maxTokens: 4000,
              reasoningEffort: effort,
              signal: run.controller.signal,
            })
            raw = result.text || ''
          } catch (error) {
            // 用户按了停止就别记成错误
            if (!run.cancelled) run.error = run.error || String(error?.message || error)
          }
          if (raw.trim()) {
            try {
              const parsed = parsePlan(raw)
              for (const item of Array.isArray(parsed?.findings) ? parsed.findings : []) {
                const cardId = String(item?.cardId || '')
                const message = String(item?.message || '').trim().slice(0, 200)
                if (!byId.has(cardId) || !message) continue
                const duplicated = run.findings.some((f) => f.cardId === cardId && f.message === message)
                if (duplicated) continue
                const kind = AUDIT_KINDS.has(String(item?.kind)) ? String(item.kind) : 'unsure'
                run.findings.push({
                  id: 'f' + (run.findings.length + 1),
                  cardId,
                  kind,
                  kindLabel: AUDIT_LABELS[kind],
                  message,
                  evidence: String(item?.evidence || '').trim().slice(0, 200),
                  chunk: chunk.label,
                })
              }
            } catch {
              run.error = run.error || '有一块没有返回合法 JSON'
            }
          }
        }
        run.progress += 1
      }
      run.phase = run.cancelled ? 'stopped' : 'done'
    } catch (error) {
      if (run.cancelled) {
        run.phase = 'stopped'
      } else {
        run.phase = 'error'
        run.error = run.error || String(error?.message || error)
      }
    } finally {
      run.stopped = Boolean(run.cancelled)
      run.finished = true
      run.finishedAt = new Date().toISOString()
    }
  })()

  return { runId: run.runId, total: run.total, skipped, hasMaterials: run.hasMaterials }
}

/**
 * 讲解结果的内存缓存：「预取下一站」先生成、用户切过去时直接命中。
 * 只缓存本次进程内 15 分钟，不落盘——落盘会出现「改过图还拿旧讲解」的问题。
 */
const EXPLAIN_CACHE = new Map()
const EXPLAIN_INFLIGHT = new Map()
const EXPLAIN_CACHE_MAX = 40
const EXPLAIN_CACHE_TTL = 15 * 60 * 1000

/**
 * 讲解走同一张图的会话 Agent；`images` 是这张卡自己带的图（图解卡）——
 * 解释图解卡时不把图发过去，模型只是在读图注猜图。
 * `scopeIds` 让这一轮只看这张卡所在的导图树（一张画布可能有好几棵互不相干的树）。
 */
async function explainWithCache(id, instruction, key, images, scopeIds) {
  const trimmed = (text) => String(text || '').trim()
  const options = {
    ...(Array.isArray(images) && images.length ? { images } : null),
    ...(Array.isArray(scopeIds) && scopeIds.length ? { scopeIds } : null),
  }
  if (!key) {
    const outcome = await sessionAgents().ask(id, instruction, options)
    return trimmed(outcome.text)
  }
  const hit = EXPLAIN_CACHE.get(key)
  if (hit && Date.now() - hit.at < EXPLAIN_CACHE_TTL) return hit.text
  // 预取还在路上时又来了正式请求：等同一次结果，不要重复问模型
  if (EXPLAIN_INFLIGHT.has(key)) return EXPLAIN_INFLIGHT.get(key)
  const task = sessionAgents()
    .ask(id, instruction, options)
    .then((outcome) => trimmed(outcome.text))
  EXPLAIN_INFLIGHT.set(key, task)
  try {
    const text = await task
    if (text) {
      EXPLAIN_CACHE.set(key, { text, at: Date.now() })
      while (EXPLAIN_CACHE.size > EXPLAIN_CACHE_MAX) {
        const oldest = EXPLAIN_CACHE.keys().next().value
        EXPLAIN_CACHE.delete(oldest)
      }
    }
    return text
  } finally {
    EXPLAIN_INFLIGHT.delete(key)
  }
}

/**
 * 一次性模型调用（解释降级 / 体检 / 出题 / 建图）：统一记一笔用量。
 * 会话那条路（sessionAgent）自己从会话事件里取 usage，不走这里。
 */
async function countedStream(id, options, onDelta, onThinking) {
  const result = await streamText(HOST_CTX, options, onDelta, onThinking)
  addUsage(mapDir(id), result.usage).catch(() => {
    /* 记账失败不影响这次结果 */
  })
  return result
}

/** 取模型支持的最低推理档，避免把输出预算全花在思考上。 */
async function lowestEffort(selection) {
  try {
    const info = await serviceOf(HOST_CTX, 'llm')?.resolveModelInfo?.(selection.provider, selection.model)
    const efforts = info && info.reasoning && Array.isArray(info.reasoning.efforts) ? info.reasoning.efforts : []
    return efforts.length ? efforts[0].id : undefined
  } catch {
    return undefined
  }
}

/* ---------------------------------------------------------------- 出题 */

const QUIZ_GROUP_MAX = 10
const QUIZ_MATERIAL_MAX = 6000

/**
 * 出题用的上下文：这张卡 + 主干上下 + 支线邻居，每张都带「是什么关系」。
 * 只给一站之内的邻居——出题考的是这一小簇知识，喂整张图它会开始抄别的章节。
 */
function quizGroup(doc, card) {
  const cards = Array.isArray(doc.cards) ? doc.cards : []
  const edges = Array.isArray(doc.edges) ? doc.edges : []
  const byId = new Map(cards.map((item) => [item.id, item]))
  const seen = new Set([card.id])
  const out = []
  const push = (id, relation) => {
    if (!id || seen.has(id) || out.length >= QUIZ_GROUP_MAX) return
    const hit = byId.get(id)
    if (!hit) return
    seen.add(id)
    out.push({ id, relation, text: String(hit.text || '').replace(/\s+/g, ' ').trim().slice(0, 260) })
  }
  const parentOf = new Map()
  for (const edge of edges) {
    if (!auditIsTrunk(edge) || !byId.has(edge.from) || !byId.has(edge.to)) continue
    if (!parentOf.has(edge.to)) parentOf.set(edge.to, edge.from)
  }
  // 主干往上：父卡 → 再上一层 → 再上一层（这张卡是从哪条链上来的，题目常要交代）
  let cursor = parentOf.get(card.id)
  let depth = 0
  while (cursor && depth < 3) {
    push(cursor, depth === 0 ? '主干 · 父卡' : '主干 · 更上一层')
    cursor = parentOf.get(cursor)
    depth += 1
  }
  // 主干往下：子卡，够出「顺着这一节再走一步」的题
  for (const edge of edges) {
    if (!auditIsTrunk(edge) || edge.from !== card.id) continue
    push(edge.to, '主干 · 子卡')
  }
  // 支线：直接相邻，种类要写出来（「解答」那头就是答案，出题不能照抄）
  for (const edge of edges) {
    if (auditIsTrunk(edge) || (edge.from !== card.id && edge.to !== card.id)) continue
    const type = BRANCH_NAMES[edge.type] || (edge.kind === 'related' ? '关联' : '支线')
    push(edge.from === card.id ? edge.to : edge.from, '支线 · ' + type)
  }
  return out
}

/**
 * 出题：一次请求、一个严格 JSON，不写盘、不改图。
 * 只对带「公式」或「概念」标签的卡开放（客户端也会拦，这里再拦一次，防止直接打接口）。
 */
async function startQuiz(id, cardId) {
  const doc = await readDocFile(id)
  const card = (doc.cards || []).find((item) => item.id === cardId)
  if (!card) throw new Error('找不到这张卡')
  const tags = Array.isArray(card.tags) ? card.tags : []
  if (!tags.includes('公式') && !tags.includes('概念')) throw new Error('这张卡没有「公式」或「概念」标签，不能出题')
  const group = quizGroup(doc, card)
  const materials = await loadMaterials(id)
  // 出题只喂「这张卡和它周围那张卡」在材料里对得上的段落，不再固定喂前 6 千字
  const queries = [
    String(card.text || '').replace(/^#{1,6}\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 24),
    ...group.map((item) => String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, 20)),
  ]
    .filter(Boolean)
    .slice(0, 4)
  const found = await searchMaterialsSmart(id, materials, queries, { limit: 3, maxChars: QUIZ_MATERIAL_MAX, expand: true })
  const materialText = found.text
  const selection = await modelChoiceFor(id)
  const effort = await lowestEffort(selection)
  const instruction = quizInstruction({
    docTitle: doc.title,
    card,
    group,
    relations: auditRelations(doc, [card.id, ...group.map((item) => item.id)]),
    materialText,
  })
  const result = await countedStream(id, {
    provider: selection.provider,
    model: selection.model,
    messages: [{ role: 'user', content: [{ type: 'text', text: instruction }] }],
    maxTokens: 4000,
    reasoningEffort: effort,
  })
  const raw = String(result?.text || '')
  if (!raw.trim()) throw new Error('模型没有输出内容，再点一次试试')
  let parsed = null
  try {
    parsed = parsePlan(raw)
  } catch {
    throw new Error('模型没有返回合法 JSON，再点一次试试')
  }
  const question = String(parsed?.question || '').trim().slice(0, 800)
  const answer = String(parsed?.answer || '').trim().slice(0, 1200)
  if (!question) throw new Error('模型没有给出题目，再点一次试试')
  let figure = null
  const svg = String(parsed?.figure?.svg || '').trim()
  if (svg) {
    try {
      const saved = await saveGeneratedAsset(id, svg)
      figure = { rel: saved.rel, caption: String(parsed.figure.caption || '题目图').slice(0, 60) }
    } catch {
      // 图画坏了不影响出题：照样把题给出去，只是没有图
      figure = null
    }
  }
  return { cardId, question, answer, figure, used: group.map((item) => item.id) }
}

/**
 * 「收进导图」：把这道题落成一对题解卡——题目卡挂在出题那张卡下面，
 * 答案卡不挂主干、只连一条「解答」支线（和 AI 建图时同一套形状）。
 * relayout:false：只加两张卡，不要把用户已经摆好的整张图重排一遍。
 */
async function keepQuiz(id, payload) {
  const question = String(payload?.question || '').trim()
  const answer = String(payload?.answer || '').trim()
  if (!question) throw new Error('题目是空的')
  const rel = String(payload?.figure?.rel || '')
  const safeRel = /^assets\/[A-Za-z0-9._-]+$/.test(rel) && existsSync(join(mapDir(id), rel)) ? rel : ''
  // 图直接写成正文里的 markdown 图片（不交给 applyPlan 的 figure：题目短于 90 字时它会把卡
  // 变成「图解卡」，题干就被图注顶掉了）。题干的全文永远留在卡里。
  const plan = {
    mode: 'merge',
    attachTo: String(payload?.cardId || '') || null,
    cards: [
      { key: 'quiz-q', text: question.slice(0, 600) + (safeRel ? '\n\n![](' + safeRel + ')' : ''), tags: ['题解'], parent: null },
      { key: 'quiz-a', text: (answer || '（答案略）').slice(0, 900), tags: ['题解'], parent: 'none' },
    ],
    edges: [{ from: 'quiz-q', to: 'quiz-a', kind: 'branch', type: 'answer' }],
    reason: '出题',
  }
  const applied = await applyPlanToMap(id, plan, { relayout: false })
  return { revision: applied.revision, ids: applied.ids }
}


/*
 * ---------------------------------------------------------------- 材料 → 导图
 *
 * 两种走法：
 *   · 小材料（总量 ≤ SINGLE_SHOT_CHARS）：一次请求出整张图（老路径，行为不变）；
 *   · 大材料：先按材料自己的目录建「章节点」（不问模型），再逐章逐片让模型建卡。
 *     一次请求只喂 ≤ PIECE_CHARS 字，所以 60 页讲义也不用再"只读开头"。
 */
// SINGLE_SHOT_CHARS 在 genPlan.js（和提示词/卡片数的软上限放一起，纯函数好推演）
const CHAPTER_CHARS = 12000 // 一章多大（章节点来自材料目录，太长就再拆）
const PIECE_CHARS = 6000 // 一次请求喂多少字
const MAX_CHAPTERS = 60 // 单次建图的章数上限（防呆）：超出部分下次再点会接着建，不会丢

/** 材料图库前几张（建图时随消息附给模型挑图）。 */
function collectFigureImages(materials, limit = 4) {
  const out = []
  for (const material of Array.isArray(materials) ? materials : []) {
    for (const img of material.images || []) {
      if (out.length >= limit) return out
      out.push({ ...img, source: material.name })
    }
  }
  return out
}

/**
 * 大材料建图：目录由材料自己的标题给出（`planChapters`），逐片请求建卡。
 * 复用 applyPlanToMap 的串行锁 / 写前快照 / revision 重试；单片失败只跳过它，不废掉整次生成。
 */
async function runChunkedBuild(id, run, store, options) {
  const { materials, figureImages, instruction, selection, effort } = options
  const chapters = []
  for (const material of materials) {
    for (const chapter of planChapters(material.text, CHAPTER_CHARS)) {
      chapters.push({ ...chapter, material: material.name })
    }
  }
  if (!chapters.length) throw new Error('没能从材料里排出章节')
  const capped = chapters.slice(0, MAX_CHAPTERS)
  const dropped = chapters.length - capped.length
  const total = materials.reduce((sum, item) => sum + item.text.length, 0)
  store.log(
    run,
    `材料共 ${total} 字 → 排成 ${capped.length} 章` +
      (dropped ? `（本次先建这些，剩下 ${dropped} 章再点一次「用材料生成导图」会接着建）` : ''),
  )

  // ① 章节点：直接照材料目录建，不叫模型；**已有同名标题卡就复用**
  //    （重复点生成 = 接着建，不会造出一堆同名章）
  run.phase = '建目录'
  const before = await readDocFile(id)
  const existingTitles = new Map()
  for (const card of before.cards || []) {
    if ((card.level || 0) < 1) continue
    const title = String(card.text || '').replace(/^#{1,6}\s*/, '').trim()
    if (title && !existingTitles.has(title)) existingTitles.set(title, card.id)
  }
  const needCreate = capped.filter((chapter) => !existingTitles.has(chapter.title))
  let createdIds = []
  if (needCreate.length) {
    const outline = await applyPlanToMap(
      id,
      {
        mode: 'merge',
        attachTo: buildContext(before).rootId,
        cards: needCreate.map((chapter, index) => ({ key: 'ch' + index, level: 2, text: '## ' + chapter.title, tags: [] })),
        edges: [],
        reason: '按材料目录建章',
      },
      { relayout: false },
    )
    createdIds = Array.isArray(outline.ids) ? outline.ids : []
    store.log(run, `新建 ${createdIds.length} 个章节点（另有 ${capped.length - needCreate.length} 个同名标题卡直接复用）`)
  } else {
    store.log(run, '章节点都已有，只补卡片内容')
  }
  const chapterIds = []
  let createdCursor = 0
  for (const chapter of capped) {
    const reused = existingTitles.get(chapter.title)
    if (reused) {
      chapterIds.push(reused)
      continue
    }
    chapterIds.push(createdIds[createdCursor] || '')
    createdCursor += 1
  }

  // 已经长出子卡的章跳过：让「再点一次生成」等价于「接着建」，不会把建过的章重建一遍
  const builtChapters = new Set(
    (before.edges || []).filter((edge) => edge.kind !== 'related' && edge.kind !== 'branch').map((edge) => edge.from),
  )

  // ② 逐章逐片
  const piecesTotal = capped.reduce((sum, chapter) => sum + Math.max(1, cutByParagraph(chapter.text, PIECE_CHARS).length), 0)
  let cards = 0
  let edges = 0
  let done = 0
  let revision = ''
  const attachments = serviceOf(HOST_CTX, 'attachments')

  for (let chapterIndex = 0; chapterIndex < capped.length; chapterIndex += 1) {
    const chapter = capped[chapterIndex]
    const attachTo = chapterIds[chapterIndex] || ''
    const pieces = cutByParagraph(chapter.text, PIECE_CHARS)
    if (attachTo && builtChapters.has(attachTo)) {
      done += pieces.length
      store.log(run, `第 ${chapterIndex + 1}/${capped.length} 章「${chapter.title}」已经有卡片，跳过`)
      continue
    }
    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex += 1) {
      done += 1
      run.phase = `第 ${done}/${piecesTotal} 片`
      store.log(run, `第 ${chapterIndex + 1}/${capped.length} 章「${chapter.title}」· 第 ${pieceIndex + 1}/${pieces.length} 片 · ${pieces[pieceIndex].length} 字`)
      try {
        const live = await readDocFile(id)
        const scope =
          `【这一片】这是材料「${chapter.material}」里的「${chapter.title}」第 ${pieceIndex + 1}/${pieces.length} 段。` +
          `只建这一小段里讲到的东西；章节点已经有了（id=${attachTo || '根卡'}），不要再建同名标题卡，也不要重复图上已有的卡。`
        const prompt = buildPrompt({
          context: buildContext(live),
          materials: [{ name: `${chapter.material} · ${chapter.title}`, text: pieces[pieceIndex] }],
          instruction: instruction ? instruction + '\n\n' + scope : scope,
        })
        const content = [{ type: 'text', text: prompt }]
        // 图只在每章第一片附：后面几片模型看不到图，就别让它去引用 figure 编号
        const imagesForPiece = pieceIndex === 0 ? figureImages : []
        if (attachments && imagesForPiece.length) {
          for (const img of imagesForPiece) {
            try {
              const bytes = await readFile(join(mapDir(id), img.rel))
              const saved = await attachments.saveImage({ data: bytes, mediaType: img.mime || 'image/png', name: basename(img.rel) })
              content.push({ type: 'image', attachment: saved })
            } catch {
              /* 单张失败跳过 */
            }
          }
        }
        const result = await countedStream(id, {
          provider: selection.provider,
          model: selection.model,
          messages: [{ role: 'user', content }],
          maxTokens: 12000,
          reasoningEffort: effort,
        })
        const raw = String(result.text || '')
        if (!raw.trim()) {
          store.log(run, '这一片没有输出，跳过')
          continue
        }
        let plan = null
        try {
          plan = parsePlan(raw)
        } catch {
          store.log(run, '这一片 JSON 没解析出来，跳过')
          continue
        }
        plan.mode = 'merge'
        plan.attachTo = attachTo
        const applied = await applyPlanToMap(id, plan, { images: imagesForPiece, relayout: false })
        cards += applied.cards || 0
        edges += applied.edges || 0
        revision = applied.revision || revision
        if (applied.droppedCards || applied.droppedEdges) {
          store.log(run, '这一片模型给的超出上限，少写了 ' + (applied.droppedCards || 0) + ' 张卡 / ' + (applied.droppedEdges || 0) + ' 条连线')
        }
      } catch (error) {
        store.log(run, '这一片失败：' + String(error?.message || error).slice(0, 120))
      }
    }
  }
  // 逐片写盘时每片都不排（relayout:false）：生成过程中反复整图重排既慢又会把画面甩来甩去。
  // 全部写完在这里置一次：这一轮是并进现有体系（章节点挂在根卡下），客户端整张图排一次。
  if (cards > 0) revision = (await requestRelayout(id)) || revision
  await store.finish(run, {
    phase: 'done',
    cards,
    edges,
    mode: 'merge',
    reason:
      `材料 ${total} 字 → ${capped.length} 章（逐片建卡）` +
      (dropped ? `；还有 ${dropped} 章没建，点「继续生成」会接着建` : ''),
    revision,
  })
  return { cards, edges, dropped }
}

async function runAgent(id, instruction, materialId) {
  const existing = RUNS.get(id)
  if (existing && !existing.done) throw new Error('这张导图正在生成，先等它跑完')
  // 按材料生成：先挡「这份已经生成过」「这份不在了」，别等跑到一半才失败
  const wanted = materialId ? String(materialId) : ''
  if (wanted) {
    const list = await loadMaterials(id)
    const found = list.find((item) => item.id === wanted)
    if (!found) throw new Error('这份材料已经不在了')
    if (found.generatedAt && !found.generatedPartial) throw new Error('「' + found.name + '」已经生成过导图了，不重复生成')
  }
  const mapDirPath = mapDir(id)
  const runId = 'run_' + Date.now().toString(36)
  const store = createRunStore(mapDirPath)
  const run = await store.start(runId)
  RUNS.set(id, run)

  ;(async () => {
    try {
      run.phase = 'reading'
      store.log(run, '读取材料')
      const doc = await readDocFile(id)
      // 每图一个 Agent：名字跟着导图标题走，记录落在它自己的工作区里。
      // 这个文件和「会话绑定」（sessionAgent 的 agent.json：sessionId / turns / effort / workspaceId）
      // 是同一个文件，所以只能补写、不能整份覆盖——覆盖了就等于把这张图挂的会话弄丢：
      // 下次聊天会新建一条会话（忘掉之前聊的），旧会话还以同名挂在左侧「思维导图」下面。
      // 读写都交给 sessionAgent（它独占这个文件、原子写），别在这里自己写。
      try {
        await sessionAgents().patchBinding(id, {
          name: doc.title,
          workspace: 'mindmap',
          updatedAt: new Date().toISOString(),
        })
      } catch {
        /* 记录失败不影响生成 */
      }
      // 先把材料正文读出来：**指定了 materialId 就只读那一份**（材料页每份材料一个「生成导图」），
      // 不指定（老接口 / 测试）才退回「所有材料」。一份材料仍可能长出多棵树 / 并进现有树，由模型决定。
      const all = await loadMaterials(id)
      if (!all.length) throw new Error('还没有导入材料')
      const chosen = wanted ? all.find((item) => item.id === wanted) : null
      if (wanted && !chosen) throw new Error('这份材料已经不在了')
      run.materialId = chosen ? chosen.id : null
      const readable = []
      for (const item of chosen ? [chosen] : all) {
        let text = ''
        if (item.textFile) {
          try {
            text = await readFile(join(mapDirPath, item.textFile), 'utf8')
          } catch {
            text = ''
          }
        }
        if (text.trim()) readable.push({ ...item, text })
      }
      if (!readable.length) {
        throw new Error(chosen ? '这份材料没有可读正文（可能是图片或扫描件）' : '材料里没有可读正文（可能都是图片或扫描件）')
      }
      const totalChars = readable.reduce((sum, item) => sum + item.text.length, 0)

      // 模型与思考等级：每张图一份（mindmap/model.json），没存过就是「宿主默认模型 + 标准档」。
      const selection = await modelChoiceFor(id)
      let efforts = []
      try {
        const info = await serviceOf(HOST_CTX, 'llm')?.resolveModelInfo?.(selection.provider, selection.model)
        efforts = effortIds(info)
      } catch {
        /* 拿不到就用宿主默认 */
      }
      const wantedEffort = selection.effort || 'auto'

      // 走哪条路不能只看材料字数：单次请求 = 现有卡片轮廓 + 整份材料 + 规则，
      // 实测「材料 8.7k 字 + 图里 295 张卡」时提示词 3 万字，模型直接不按 JSON 输出。
      // 所以先按材料判一次，没超再拼真实提示词、按提示词长度和现有卡片数判第二次。
      const context = buildContext(doc)
      const figureImages = collectFigureImages(readable, 4)
      let prompt = ''
      let mode = chooseMode({ materialChars: totalChars, cardCount: context.cardCount })
      if (mode === 'single') {
        prompt = buildPrompt({ context, materials: readable, instruction })
        mode = chooseMode({ materialChars: totalChars, promptChars: prompt.length, cardCount: context.cardCount })
      }
      const effort = pickEffort(efforts, wantedEffort, mode)
      const retryEffort = bumpEffort(efforts, effort)
      store.log(
        run,
        '生成方式：' +
          (mode === 'chunked' ? '逐片' : '一次') +
          '（材料 ' +
          totalChars +
          ' 字' +
          (prompt ? ' · 提示词 ' + prompt.length + ' 字' : '') +
          ' · 现有卡片 ' +
          context.cardCount +
          '）· 推理档 ' +
          (effort || '默认') +
          (wantedEffort === 'auto' ? '（自动）' : ''),
      )

      /** 逐片建：单次路线失败时也走它兜底，所以抽成小函数。 */
      const buildChunked = async () => {
        const chunked = await runChunkedBuild(id, run, store, {
          doc,
          materials: readable,
          figureImages,
          instruction,
          selection,
          effort: pickEffort(efforts, wantedEffort, 'chunked'),
        })
        if (!chunked.cards) throw new Error('一片都没建成（模型没有返回可用内容），可以重试或换个模型')
        await markMaterialGenerated(id, chosen?.id, {
          cards: chunked.cards,
          partial: chunked.dropped > 0,
          remaining: chunked.dropped,
        })
        return chunked
      }

      if (mode === 'chunked') {
        await buildChunked()
        return
      }

      // 小材料一次请求：材料量和提示词长度都已经被软上限把住了，就把**所有**材料都进去。
      // （以前只取最近 3 份，第 4 份及更早的会被静默丢掉，用户以为「AI 没读那份材料」。）
      const materials = readable
      store.log(run, '材料 ' + materials.length + ' 份 · 提示词 ' + prompt.length + ' 字 · 现有卡片 ' + context.cardCount)

      const attachments = serviceOf(HOST_CTX, 'attachments')
      const content = [{ type: 'text', text: prompt }]
      if (attachments && figureImages.length) {
        for (const img of figureImages) {
          try {
            const bytes = await readFile(join(mapDirPath, img.rel))
            const saved = await attachments.saveImage({ data: bytes, mediaType: img.mime || 'image/png', name: basename(img.rel) })
            content.push({ type: 'image', attachment: saved })
          } catch (error) {
            store.log(run, '图片附加失败：' + String(error.message || error))
          }
        }
        store.log(run, '附上 ' + (content.length - 1) + ' 张图给模型')
      }

      run.phase = 'thinking'
      store.log(run, '模型开始生成（' + (selection.model || '默认') + (effort ? ' · ' + effort : '') + '）')
      // 单次请求失败（空正文 / 不按 JSON 输出）不让用户白等：自动改走逐片兜底。
      // 网络类错误不兜底（逐片也一样会失败，还会白花一轮 token），直接抛给外面记 error。
      let plan = null
      try {
        const result = await countedStream(id, {
          provider: selection.provider,
          model: selection.model,
          messages: [{ role: 'user', content }],
          maxTokens: 12000,
          reasoningEffort: effort,
        })
        const raw = result.text
        store.log(run, '模型返回 ' + raw.length + ' 字 · 结束原因 ' + (typeof result.finishReason === 'string' ? result.finishReason : JSON.stringify(result.finishReason || null)))
        if (!raw.trim()) throw new Error('模型没有输出正文')

        run.phase = 'parsing'
        try {
          plan = parsePlan(raw)
        } catch (error) {
          store.log(run, '第一次 JSON 解析失败，提一档推理重试一次')
          const retry = await countedStream(id, {
            provider: selection.provider,
            model: selection.model,
            messages: [
              { role: 'user', content },
              { role: 'assistant', content: [{ type: 'text', text: raw.slice(0, 6000) }] },
              { role: 'user', content: [{ type: 'text', text: '上面的输出不是合法 JSON。请只输出那一个 JSON 对象，不要任何解释或代码块。' }] },
            ],
            maxTokens: 12000,
            reasoningEffort: retryEffort,
          })
          store.log(run, '重试返回 ' + retry.text.length + ' 字 · 推理档 ' + (retryEffort || '默认'))
          plan = parsePlan(retry.text)
        }
      } catch (error) {
        const reason = String(error && error.message ? error.message : error)
        if (!/JSON|没有输出正文|没有返回/.test(reason)) throw error
        store.log(run, '一次请求失败（' + reason.slice(0, 80) + '），改用逐片生成兜底')
        await buildChunked()
        return
      }

      run.phase = 'applying'
      // 走 applyPlanToMap：和用户保存、AI 改图排同一条串行队列，写前比对 revision、冲突重试、
      // 自动留快照、更新索引。写入口会按「另开的树 / 并进现有体系」决定客户端排多大范围
      // （见 relayoutScope），这里不用再传 relayout。
      const applied = await applyPlanToMap(id, plan, {
        images: figureImages.map((img) => ({ rel: img.rel, source: img.source })),
      })
      if (!applied.cards && !applied.edges) throw new Error('模型没有给出任何卡片')
      store.log(run, '写入 ' + applied.cards + ' 张卡、' + applied.edges + ' 条连线')
      if (applied.droppedCards || applied.droppedEdges) {
        store.log(run, '注意：模型一次给了超出上限的内容，少写了 ' + (applied.droppedCards || 0) + ' 张卡 / ' + (applied.droppedEdges || 0) + ' 条连线（再点一次生成可接着建）')
      }
      await store.finish(run, { phase: 'done', cards: applied.cards, edges: applied.edges, mode: applied.mode, reason: applied.reason, revision: applied.revision })
      await markMaterialGenerated(id, chosen?.id, { cards: applied.cards, partial: false })
    } catch (error) {
      await store.finish(run, { phase: 'error', error: String(error && error.message ? error.message : error) })
    }
  })()

  return { runId, run }
}

/* ---------------------------------------------------------------- 历史版本 */

const BACKUPS = join(DATA, 'backups')
const BACKUP_KEEP = 20
const BACKUP_MIN_INTERVAL = 45000
const LAST_BACKUP = new Map()

function backupDir(id) {
  return join(BACKUPS, id)
}

function stampOf(date) {
  const p = (n) => String(n).padStart(2, '0')
  return (
    date.getFullYear() +
    p(date.getMonth() + 1) +
    p(date.getDate()) +
    '-' +
    p(date.getHours()) +
    p(date.getMinutes()) +
    p(date.getSeconds()) +
    '-' +
    String(date.getMilliseconds()).padStart(3, '0')
  )
}

async function snapshotMap(id, text) {
  try {
    const dir = backupDir(id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, stampOf(new Date()) + '.dshmm'), text, 'utf8')
    const files = (await readdir(dir)).filter((f) => f.endsWith('.dshmm')).sort()
    while (files.length > BACKUP_KEEP) {
      await rm(join(dir, files.shift()), { force: true })
    }
    LAST_BACKUP.set(id, Date.now())
  } catch {
    /* 快照失败不影响正常保存 */
  }
}

async function maybeSnapshot(id, text) {
  const last = LAST_BACKUP.get(id) || 0
  if (Date.now() - last < BACKUP_MIN_INTERVAL) return
  await snapshotMap(id, text)
}

async function listBackups(id) {
  const dir = backupDir(id)
  let files = []
  try {
    files = (await readdir(dir)).filter((f) => /^\d{8}-\d{6}(-\d{3})?\.dshmm$/.test(f)).sort().reverse()
  } catch {
    return { backups: [] }
  }
  const backups = []
  for (const name of files) {
    let cards = 0
    let bytes = 0
    try {
      const raw = await readFile(join(dir, name), 'utf8')
      bytes = Buffer.byteLength(raw)
      cards = (JSON.parse(raw).cards || []).length
    } catch {
      /* 坏文件也列出来，用户可以选择恢复或忽略 */
    }
    backups.push({
      name,
      at:
        name.slice(0, 4) +
        '-' +
        name.slice(4, 6) +
        '-' +
        name.slice(6, 8) +
        ' ' +
        name.slice(9, 11) +
        ':' +
        name.slice(11, 13) +
        ':' +
        name.slice(13, 15),
      cards,
      bytes,
    })
  }
  return { backups }
}

async function restoreBackup(id, name) {
  if (!/^\d{8}-\d{6}(-\d{3})?\.dshmm$/.test(String(name || ''))) throw new Error('快照名不合法')
  const file = join(backupDir(id), name)
  const raw = await readFile(file, 'utf8')
  const parsed = JSON.parse(raw)
  const current = await readDocFile(id).catch(() => null)
  if (current) await snapshotMap(id, JSON.stringify(current, null, 2))
  const { core } = normalizeDoc(parsed, id, parsed.title)
  const doc = packDoc(core)
  await writeDocFile(id, doc)
  const index = await readIndex()
  const entry = index.maps.find((m) => m.id === id)
  if (entry) {
    entry.updatedAt = doc.updatedAt
    entry.title = doc.title
    await writeIndex(index)
  }
  return { doc }
}

/* ---------------------------------------------------------------- 绘图板 */

const DRAW = join(DATA, 'drawings')
const DRAW_DRAFTS = join(DRAW, 'drafts.json')
const DRAW_TEMPLATES = join(DRAW, 'templates.json')
const DRAW_DRAFT_LIMIT = 200
const DRAW_TEMPLATE_LIMIT = 60
const DRAW_BYTES = 1.6 * 1024 * 1024

function drawId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
}

/** 绘图只在客户端画，宿主只负责「收下来、收拾干净、存成文件」。 */
function drawDoc(raw) {
  const doc = normalizeDrawing(raw)
  if (JSON.stringify(doc).length > DRAW_BYTES) throw new Error('这张绘图太大了，存不下（上限约 1.6MB）')
  return doc
}

async function readDrawList(file, key) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    return Array.isArray(parsed[key]) ? parsed[key] : []
  } catch {
    return []
  }
}

async function writeDrawList(file, key, list) {
  await mkdir(DRAW, { recursive: true })
  const tmp = file + '.tmp'
  await writeFile(tmp, JSON.stringify({ version: 1, [key]: list }, null, 2), 'utf8')
  await rename(tmp, file)
}

async function listDrawDrafts() {
  const list = await readDrawList(DRAW_DRAFTS, 'drafts')
  const index = await readIndex()
  const titles = new Map(index.maps.map((m) => [m.id, m.title]))
  return {
    drafts: list
      .map((draft) => ({ ...draft, mapTitle: draft.mapId ? titles.get(draft.mapId) || draft.mapTitle || '' : draft.mapTitle || '' }))
      .sort((a, b) => String(b.at).localeCompare(String(a.at))),
  }
}

async function saveDrawDraft(payload) {
  return serial(async () => {
    const list = await readDrawList(DRAW_DRAFTS, 'drafts')
    const id = /^dr_[a-z0-9]+$/.test(String(payload.id || '')) ? String(payload.id) : drawId('dr_')
    const mapId = /^mm_[a-z0-9]+$/.test(String(payload.mapId || '')) ? String(payload.mapId) : ''
    const index = await readIndex()
    const entry = mapId ? index.maps.find((m) => m.id === mapId) : null
    const item = {
      id,
      title: String(payload.title || '未命名草稿').slice(0, 60),
      mapId,
      mapTitle: (entry && entry.title) || '',
      at: new Date().toISOString(),
      doc: drawDoc(payload.doc),
    }
    // 更新已有的那条时留在原位，新草稿放最前面
    const next = [item, ...list.filter((draft) => draft.id !== id)].slice(0, DRAW_DRAFT_LIMIT)
    await writeDrawList(DRAW_DRAFTS, 'drafts', next)
    return { draft: item }
  })
}

async function removeDrawDraft(id) {
  const clean = String(id || '')
  if (!/^dr_[a-z0-9]+$/.test(clean)) throw new Error('草稿 id 不合法')
  return serial(async () => {
    const list = await readDrawList(DRAW_DRAFTS, 'drafts')
    await writeDrawList(DRAW_DRAFTS, 'drafts', list.filter((draft) => draft.id !== clean))
    return { ok: true }
  })
}

async function listDrawTemplates() {
  const list = await readDrawList(DRAW_TEMPLATES, 'templates')
  return { templates: list.slice().sort((a, b) => String(b.at).localeCompare(String(a.at))) }
}

async function saveDrawTemplate(payload) {
  return serial(async () => {
    const list = await readDrawList(DRAW_TEMPLATES, 'templates')
    const item = {
      id: drawId('dt_'),
      title: String(payload.title || '未命名模版').slice(0, 60),
      at: new Date().toISOString(),
      doc: drawDoc(payload.doc),
    }
    await writeDrawList(DRAW_TEMPLATES, 'templates', [item, ...list].slice(0, DRAW_TEMPLATE_LIMIT))
    return { template: item }
  })
}

async function removeDrawTemplate(id) {
  const clean = String(id || '')
  if (!/^dt_[a-z0-9]+$/.test(clean)) throw new Error('模版 id 不合法')
  return serial(async () => {
    const list = await readDrawList(DRAW_TEMPLATES, 'templates')
    await writeDrawList(DRAW_TEMPLATES, 'templates', list.filter((template) => template.id !== clean))
    return { ok: true }
  })
}

/* ---------------------------------------------------------------- HTTP */

function sendJson(res, payload, code = 200) {
  const body = JSON.stringify(payload)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (MAX_BODY && size > MAX_BODY) {
        reject(new Error('请求体过大（上限 ' + MAX_BODY_LABEL + '，可用环境变量 DSH_MINDMAP_MAX_BODY_MB 调整，0 = 不限）'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolvePromise(text ? JSON.parse(text) : {})
      } catch (error) {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

async function handleApi(req, res) {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const route = url.pathname.slice(API.length) || '/'
  const method = req.method || 'GET'

  // 自查：这次运行的 DSH 到底提供了什么。换版本/进靶场时第一眼看这个，
  // 比猜「是不是没热重载」快得多。
  if (method === 'GET' && route === '/dsh') {
    sendJson(res, { ok: true, summary: summarize(DSH_CAPS), caps: DSH_CAPS })
    return
  }

  // 更新检查：挑 GitHub 上**适配当前 DSH 线**的最新一版（靠读那个 tag 的 engines.dsh 判断）
  if (method === 'GET' && route === '/update/check') {
    const payload = await checkUpdate({
      pkgRoot: PKG_ROOT,
      profileDir: process.env.DSH_PROFILE_DIR,
      caps: DSH_CAPS,
      force: url.searchParams.get('force') === '1',
    })
    payload.state = reconcile(payload.state, payload.current) || { phase: 'idle' }
    // 能不能在这里直接装：要有 pluginManager 服务，且不是本地 link/file 安装。
    // 不能也别装死——客户端会退化成「给你一条命令」。
    payload.canApply = Boolean(serviceOf(HOST_CTX, 'pluginManager')) && payload.install?.mode !== 'local'
    sendJson(res, payload)
    return
  }
  // 更新进度：安装那一下可能把插件自己换掉，所以只读落盘状态，不依赖内存
  if (method === 'GET' && route === '/update/state') {
    sendJson(res, currentState())
    return
  }

  if (method === 'GET' && route === '/maps') {
    sendJson(res, await listMaps())
    return
  }
  if (method === 'GET' && route === '/map/read') {
    const id = String(url.searchParams.get('id') || '')
    // 图没了（被删/被清理）要回 404，客户端才知道该退回图库而不是报错
    if (!/^mm_[a-z0-9]+$/.test(id) || !existsSync(join(MAPS, id, 'map.dshmm'))) {
      sendJson(res, { error: '这张导图已经不在了', missing: true, id }, 404)
      return
    }
    sendJson(res, await readMap(id))
    return
  }
  if (method === 'GET' && route === '/asset') {
    const asset = await readAsset(String(url.searchParams.get('id') || ''), url.searchParams.get('path'))
    res.writeHead(200, {
      'content-type': asset.type,
      'cache-control': 'public, max-age=31536000, immutable',
      'content-length': asset.bytes.length,
    })
    res.end(asset.bytes)
    return
  }

  if (method === 'GET' && route === '/material/list') {
    const id = String(url.searchParams.get('id') || '')
    sendJson(res, { materials: await loadMaterials(id) })
    return
  }
  // 模型与思考等级：面板顶上那一行。目录现读宿主 llm 服务（和 DSH 自己的模型选择器同源），
  // 所以换账号 / 模型下架都跟着变，不需要改插件。
  if (method === 'GET' && route === '/model/config') {
    const id = String(url.searchParams.get('id') || '')
    const dir = join(mapDir(id), 'mindmap')
    const catalog = await buildCatalog(HOST_CTX)
    const choice = await resolveChoice(HOST_CTX, dir)
    sendJson(res, { catalog, choice })
    return
  }
  // 某个素材在不在（客户端据此决定要不要把自绘的 SVG 再栅格一遍）
  if (method === 'GET' && route === '/asset/exists') {
    const id = String(url.searchParams.get('id') || '')
    const rel = String(url.searchParams.get('path') || '')
    const ok = /^assets\/[A-Za-z0-9._-]+$/.test(rel) && existsSync(join(mapDir(id), rel))
    sendJson(res, { ok })
    return
  }
  if (method === 'GET' && route === '/map/backups') {
    const id = String(url.searchParams.get('id') || '')
    sendJson(res, await listBackups(id))
    return
  }
  if (method === 'GET' && route === '/draw/drafts') {
    sendJson(res, await listDrawDrafts())
    return
  }
  if (method === 'GET' && route === '/draw/templates') {
    sendJson(res, await listDrawTemplates())
    return
  }
  if (method === 'GET' && route === '/agent/history') {
    const id = String(url.searchParams.get('id') || '')
    const dir = mapDir(id)
    sendJson(res, { messages: await listChat(dir), total: await chatTotal(dir) })
    return
  }
  if (method === 'GET' && route === '/agent/history-before') {
    const id = String(url.searchParams.get('id') || '')
    const beforeId = String(url.searchParams.get('beforeId') || '')
    const limit = Number(url.searchParams.get('limit') || 60)
    sendJson(res, await listChatBefore(mapDir(id), beforeId, limit))
    return
  }
  if (method === 'GET' && route === '/learn/get') {
    const id = String(url.searchParams.get('id') || '')
    const key = String(url.searchParams.get('key') || '')
    sendJson(res, { progress: await getLearnProgress(id, key) })
    return
  }
  if (method === 'GET' && route === '/audit/status') {
    const id = String(url.searchParams.get('id') || '')
    sendJson(res, { run: AUDITS.get(id) || null })
    return
  }
  if (method === 'GET' && route === '/agent/status') {
    const id = String(url.searchParams.get('id') || '')
    sendJson(res, { run: RUNS.get(id) || null })
    return
  }
  // 一轮对话跑到哪儿了：面板在等回复时轮询它（见 sessionAgent 的 turnSnapshot）
  if (method === 'GET' && route === '/agent/progress') {
    const id = String(url.searchParams.get('id') || '')
    sendJson(res, SESSION_AGENTS ? SESSION_AGENTS.progress(id) : { running: false })
    return
  }
  // 本导图的 AI 用量：顶栏那个「token 花费」小标签用它
  if (method === 'GET' && route === '/agent/usage') {
    const id = String(url.searchParams.get('id') || '')
    sendJson(res, usageView(await readUsage(mapDir(id))))
    return
  }
  if (method === 'GET' && route === '/agent/session') {
    const id = String(url.searchParams.get('id') || '')
    let stored = {}
    try {
      stored = JSON.parse(await readFile(join(mapDir(id), 'mindmap', 'agent.json'), 'utf8'))
    } catch {
      stored = {}
    }
    const live = SESSION_AGENTS ? SESSION_AGENTS.status(id) : { live: false, sessionId: '', turns: 0, workspaceId: '' }
    sendJson(res, {
      live: Boolean(live.live),
      sessionId: live.sessionId || stored.sessionId || '',
      turns: live.turns || Number(stored.turns) || 0,
      workspaceId: live.workspaceId || stored.workspaceId || '',
      lastError: stored.lastError || '',
      lastErrorAt: stored.lastErrorAt || '',
    })
    return
  }
  if (method !== 'POST') {
    sendJson(res, { error: '不支持的方法' }, 405)
    return
  }
  // 跨站表单发不出自定义头；跨域 fetch 会被预检拦下。
  if (req.headers['x-mindmap'] !== '1') {
    sendJson(res, { error: '缺少请求头' }, 403)
    return
  }
  const payload = await readBody(req)
  switch (route) {
    case '/update/apply':
      // 立刻返回状态；真正的安装在后台跑（它可能触发插件重载，把这次响应打断）
      sendJson(
        res,
        await applyUpdate({
          ctx: HOST_CTX,
          pkgRoot: PKG_ROOT,
          profileDir: process.env.DSH_PROFILE_DIR,
          dataDir: DATA,
          caps: DSH_CAPS,
          version: String(payload.version || ''),
          tag: String(payload.tag || ''),
        }),
      )
      return
    case '/map/create':
      sendJson(res, await createMap(payload.title, payload.folderId, payload.group))
      return
    case '/map/rename':
      sendJson(res, await renameMap(String(payload.id || ''), payload.title, payload.folderId, payload.group))
      return
    case '/map/move':
      sendJson(res, await moveMap(String(payload.id || ''), payload.folderId))
      return
    case '/folder/create':
      sendJson(res, await createFolder(payload.name, payload.parentId))
      return
    case '/folder/rename':
      sendJson(res, await renameFolder(String(payload.id || ''), payload.name))
      return
    case '/folder/delete':
      sendJson(res, await deleteFolder(String(payload.id || '')))
      return
    case '/folder/move':
      sendJson(res, await moveFolder(String(payload.id || ''), payload.parentId))
      return
    case '/map/copy':
      sendJson(res, await copyMap(String(payload.id || '')))
      return
    case '/map/delete':
      sendJson(res, await deleteMap(String(payload.id || '')))
      return
    case '/map/restore':
      sendJson(res, await restoreMap(String(payload.id || '')))
      return
    case '/map/purge':
      sendJson(res, await purgeMap(String(payload.id || '')))
      return
    case '/map/save':
      sendJson(res, await saveMap(String(payload.id || ''), payload.doc))
      return
    case '/asset': {
      const saved = await saveAsset(String(payload.id || ''), payload.name, payload.data)
      sendJson(res, saved)
      return
    }
    case '/asset/derived': {
      // AI 自绘的是 SVG，模型只收位图：客户端把这幅图栅格成 PNG 回传，
      // 这里按**同名**落在 SVG 旁边（gen-x.svg → gen-x.png）。
      // 落在旁边而不是起个随机名，是为了宿主之后取图不必再问客户端——
      // 认名字就能找到，重启、换窗口、别的调用方都一样。
      const id = String(payload.id || '')
      const from = String(payload.from || '')
      if (!/^assets\/[A-Za-z0-9._-]+\.svg$/i.test(from)) throw new Error('来源必须是 assets 下的 svg')
      if (!existsSync(join(mapDir(id), from))) throw new Error('找不到这张 svg')
      const bytes = Buffer.from(String(payload.data || ''), 'base64')
      if (!bytes.length) throw new Error('空图片')
      if (bytes.length > 24 * 1024 * 1024) throw new Error('图片超过 24MB')
      const target = from.replace(/\.svg$/i, '.png')
      await writeFile(join(mapDir(id), target), bytes)
      sendJson(res, { path: target, size: bytes.length })
      return
    }
    case '/map/restore-backup': {
      sendJson(res, await restoreBackup(String(payload.id || ''), payload.name))
      return
    }
    case '/draw/draft/save': {
      sendJson(res, await saveDrawDraft(payload))
      return
    }
    case '/draw/draft/remove': {
      sendJson(res, await removeDrawDraft(payload.id))
      return
    }
    case '/draw/template/save': {
      sendJson(res, await saveDrawTemplate(payload))
      return
    }
    case '/draw/template/remove': {
      sendJson(res, await removeDrawTemplate(payload.id))
      return
    }
    case '/material/import': {
      const record = await importMaterial(String(payload.id || ''), payload.name, payload.data)
      sendJson(res, { material: record })
      return
    }
    case '/model/config': {
      // 选模型 / 思考等级：校验 → 落这张图的 model.json → 活着的会话立刻切到下一轮请求。
      // 不做「静默改成别的」：模型不在目录里就报错，让用户重新选。
      const id = String(payload.id || '')
      const dir = join(mapDir(id), 'mindmap')
      const raw = payload.choice && typeof payload.choice === 'object' ? payload.choice : {}
      const provider = String(raw.provider || '').trim()
      const model = String(raw.model || '').trim()
      const catalog = await buildCatalog(HOST_CTX)
      const entry = findModel(catalog, provider, model)
      if (!entry) throw new Error('这个模型现在不在可用目录里，请重新选一个')
      const ids = effortsOf(entry).map((item) => item.id)
      let effort = String(raw.effort || '').trim()
      if (effort && ids.length && !ids.includes(effort)) throw new Error('「' + model + '」不支持这个思考等级')
      if (!effort) effort = defaultEffortFor(catalog, provider, model)
      const choice = { provider, model, effort }
      await writeChoice(dir, choice)
      // 已经建过会话就立刻切；没会话就让下次 ensure() 按新选择建/恢复
      const applied = SESSION_AGENTS ? SESSION_AGENTS.applyModel(id, choice) : false
      sendJson(res, { choice, applied })
      return
    }
    case '/material/remove': {
      const id = String(payload.id || '')
      const materials = await loadMaterials(id)
      const next = materials.filter((m) => m.id !== payload.materialId)
      await saveMaterials(id, next)
      sendJson(res, { ok: true, materials: next })
      return
    }
    case '/audit/start': {
      sendJson(res, await startAudit(String(payload.id || '')))
      return
    }
    case '/audit/stop': {
      // 体检的中途停止：把正在跑的那次模型请求 abort 掉，剩下的块不再跑
      const run = AUDITS.get(String(payload.id || ''))
      if (!run || run.finished) {
        sendJson(res, { ok: true, stopped: false })
        return
      }
      run.cancelled = true
      try {
        run.controller?.abort()
      } catch {
        /* abort 失败也能靠 cancelled 标记在下一轮退出 */
      }
      sendJson(res, { ok: true, stopped: true })
      return
    }
    case '/quiz/start': {
      sendJson(res, await startQuiz(String(payload.id || ''), String(payload.cardId || '')))
      return
    }
    case '/quiz/keep': {
      sendJson(res, await keepQuiz(String(payload.id || ''), payload))
      return
    }
    case '/learn/set': {
      sendJson(res, await setLearnProgress(String(payload.id || ''), payload))
      return
    }
    case '/agent/usage/ack': {
      // 「继续用」：这张图以后不再弹超上限提示（只弹一次）
      const id = String(payload.id || '')
      sendJson(res, usageView(await ackUsage(mapDir(id))))
      return
    }
    case '/agent/session/restart': {
      // 「归档这段会话」：归档当前会话、清绑定，下次对话从新会话开始（导图不动）
      const id = String(payload.id || '')
      const result = SESSION_AGENTS ? await SESSION_AGENTS.restart(id) : { archived: '' }
      sendJson(res, { ok: true, ...result })
      return
    }
    case '/agent/stop': {
      // 面板上的「停止」：真的 cancel 掉这一轮，不是假装不看了
      const outcome = SESSION_AGENTS ? SESSION_AGENTS.stop(String(payload.id || '')) : { ok: true, stopped: false }
      sendJson(res, outcome)
      return
    }
    case '/agent/explain': {
      // 右键卡片 → AI 解释：由这张图的会话 Agent 只解释这一张卡，不在服务端落图
      const id = String(payload.id || '')
      const cardId = String(payload.cardId || '')
      const doc = await readDocFile(id)
      const card = (doc.cards || []).find((c) => c.id === cardId)
      if (!card) {
        sendJson(res, { error: '找不到这张卡' }, 404)
        return
      }
      const head = String(card.text || '').replace(/^#{1,6}\s*/, '').split('\n')[0].slice(0, 120)
      // AI 学习模式：路径上的每一站都由宿主把主干/支线拼好再交给模型讲
      const learn = Boolean(payload.learn)
      const prefetch = Boolean(payload.prefetch)
      const pathIds = Array.isArray(payload.path) ? payload.path : []
      const index = Number(payload.index) || 0
      // 检索必须发生：先用这张卡的标题（+ 标签）在材料里搜，命中就把原文段落塞进指令，
      // 搜不到也明说——不指望模型自觉去调工具，也不让它对着「没读过」的材料讲。
      const materials = await loadMaterials(id)
      const queries = [head, ...(Array.isArray(card.tags) ? card.tags : [])].filter(Boolean).slice(0, 3)
      const found = await searchMaterialsSmart(id, materials, queries, { limit: 3, maxChars: 2600, expand: true })
      const materialContext = materialBlock(found, queries, materials.length > 0)
      const instruction = learn
        ? learningInstruction(doc, cardId, pathIds, index, materialContext)
        : explainInstruction(cardId, head, card, doc, materialContext)
      // 这张卡自己带的图（图解卡）随消息发过去：只给图注，模型是在猜图。
      // AI 自绘的是 SVG，客户端会先栅格成 PNG 放进 payload.images——模型只收位图。
      const figures = [...cardImageRels(card), ...(Array.isArray(payload.images) ? payload.images.map(String).slice(0, 3) : [])]
      // 预取和正式请求用同一把钥匙：用户切过去时直接命中，不再问一次模型。
      // 「重讲」（fresh）绕开缓存并丢掉旧的，否则点了重讲还是把同一段话贴回来。
      const baseKey = learn ? `${id}|${cardId}|${index}|${pathIds.length}` : ''
      if (baseKey && payload.fresh) EXPLAIN_CACHE.delete(baseKey)
      const cacheKey = baseKey && !payload.fresh ? baseKey : ''
      if (prefetch) {
        // 预取只进缓存，不写历史、不动面板：用户还没走到那一站
        await explainWithCache(id, instruction, cacheKey, figures, [cardId]).catch(() => '')
        sendJson(res, { prefetch: true })
        return
      }
      // 解释也写进这张图的会话历史：界面关掉/切走再回来，解释还在历史里
      const stamp = new Date().toISOString()
      const recordExplain = async (text, mode) => {
        const { randomUUID } = await import('node:crypto')
        const pair = [
          { id: randomUUID(), role: 'user', kind: 'explain', cardId, title: head, text: '解释「' + head + '」', at: stamp },
          { id: randomUUID(), role: 'assistant', kind: 'explain', cardId, title: head, text, mode, at: stamp },
        ]
        try {
          await appendChat(mapDir(id), pair)
        } catch {
          /* 历史写失败不影响这次返回 */
        }
        return pair
      }
      try {
        const text = await explainWithCache(id, instruction, cacheKey, figures, [cardId])
        if (!text.trim()) throw new Error('Agent 没有输出解释')
        const pair = await recordExplain(text, learn ? 'learn' : 'session')
        sendJson(res, { text, mode: learn ? 'learn' : 'session', cardId, messageId: pair[1].id })
      } catch (error) {
        // 降级：直接拿卡片正文让模型讲一遍，保证右键永远有东西回来
        const fallback = await oneShotExplain(id, card).catch(() => '')
        if (fallback.trim()) {
          const text = fallback.trim()
          const pair = await recordExplain(text, 'fallback')
          sendJson(res, { text, mode: 'fallback', cardId, messageId: pair[1].id, note: String(error?.message || error) })
          return
        }
        sendJson(res, { error: String(error?.message || error) }, 500)
      }
      return
    }
    case '/agent/keep-explain': {
      // 把一条讲解收进卡片的「讲解」框（衍生内容，不改正文、不新建子卡）
      const id = String(payload.id || '')
      const messageId = String(payload.messageId || '')
      const messages = await listChat(mapDir(id))
      const message = messages.find((m) => m.id === messageId && m.kind === 'explain' && m.role === 'assistant')
      if (!message) {
        sendJson(res, { error: '这条解释已经不在了' }, 404)
        return
      }
      if (message.kept) {
        sendJson(res, { ok: true, cardId: message.cardId, already: true })
        return
      }
      const saved = await appendCardNote(id, message.cardId, message.text)
      await patchChat(mapDir(id), messageId, { kept: true, createdCardId: '' })
      sendJson(res, { ok: true, cardId: message.cardId, revision: saved.revision, note: true })
      return
    }
    case '/agent/clear-note': {
      // 清空某张卡的讲解框
      const id = String(payload.id || '')
      const cardId = String(payload.cardId || '')
      const saved = await clearCardNote(id, cardId)
      sendJson(res, { ok: true, revision: saved.revision })
      return
    }
    case '/agent/forget-explain': {
      const id = String(payload.id || '')
      const messageId = String(payload.messageId || '')
      const messages = await removeChatPair(mapDir(id), messageId)
      sendJson(res, { ok: true, messages })
      return
    }
    case '/agent/chat': {
      const id = String(payload.id || '')
      const dir = mapDir(id)
      const text = String(payload.message || '').slice(0, 6000)
      if (!text.trim()) {
        sendJson(res, { error: '消息是空的' }, 400)
        return
      }
      // 先把用户这句话落盘：不管是空回复还是请求失败，这句话都不该在历史里消失
      const { randomUUID } = await import('node:crypto')
      const stamp = () => new Date().toISOString()
      try {
        await appendChat(dir, [{ id: randomUUID(), role: 'user', text, at: stamp() }])
      } catch {
        /* 记录失败不影响回复 */
      }
      const recordReply = async (reply, extra = {}) => {
        try {
          await appendChat(dir, [{ id: randomUUID(), role: 'assistant', text: reply, at: stamp(), ...extra }])
        } catch {
          /* 记录失败不影响回复 */
        }
      }

      // 首选：真会话 Agent（会话出现在左侧列表、带工具、历史在宿主里）
      try {
        // 面板会带上「用户当前选中了哪几张卡」——不带的话用户说「这张卡」它只能猜；
        // images 是客户端把 AI 自绘的 SVG 现栅格成 PNG 再传上来的（模型只收位图）
        const focus = Array.isArray(payload.focus) ? payload.focus.map(String).slice(0, 3) : []
        const images = Array.isArray(payload.images) ? payload.images.map(String).slice(0, 3) : []
        // 检索必须发生：先用用户这句话里的关键词搜材料，命中就带上原文段落，没命中就明说
        const materials = await loadMaterials(id)
        const queries = keywordsOf(text).slice(0, 4)
        const found = await searchMaterialsSmart(id, materials, queries, { limit: 4, maxChars: 2800, expand: true })
        const materialContext = materialBlock(found, queries, materials.length > 0)
        const outcome = await sessionAgents().ask(id, text, { focusIds: focus, images, materialHits: materialContext })
        // 它可能刚用 mindmap_apply / mindmap_update 改过文件：把最新的 revision 带回去，
        // 客户端一比就知道画布要不要换（不带上这一条，AI 加的卡要等用户自己撞出冲突才看得见）
        const fresh = await readDocFile(id).catch(() => null)
        const revision = fresh?.revision || ''
        if (!outcome.text.trim()) {
          if (outcome.stopped) {
            // 用户按了停止、模型还没写出正文：不算失败，也不往历史里写「没有输出」
            sendJson(res, { reply: '', mode: 'session', sessionId: outcome.sessionId, revision, stopped: true, note: '已停止' })
            return
          }
          await recordReply('（这一轮没有输出正文，可以再问一次）', { error: true })
          sendJson(res, { reply: '', mode: 'session', sessionId: outcome.sessionId, revision, note: 'Agent 这一轮没有输出正文' })
          return
        }
        await recordReply(outcome.text, { mode: 'session', ...(outcome.stopped ? { stopped: true } : null) })
        sendJson(res, {
          reply: outcome.text,
          mode: 'session',
          sessionId: outcome.sessionId,
          tools: outcome.tools,
          turns: outcome.turns,
          revision,
          stopped: Boolean(outcome.stopped),
        })
        return
      } catch (error) {
        const reason = String(error?.message || error)
        console.warn('[dsh-mindmap] 真会话失败，降级为一次性问答：' + reason)
        try {
          const fallback = await oneShotChat(id, text)
          await recordReply(fallback, { mode: 'fallback' })
          sendJson(res, { reply: fallback, mode: 'fallback', note: reason })
        } catch (fallbackError) {
          await recordReply('（这轮失败了：' + reason + '）', { error: true })
          sendJson(res, { error: reason + ' / 降级也失败：' + String(fallbackError?.message || fallbackError) }, 500)
        }
        return
      }
    }
    case '/agent/legacy-chat': {
      // 老的一次性问答，留作对照/降级测试用
      const id = String(payload.id || '')
      const reply = await oneShotChat(id, String(payload.message || '').slice(0, 6000))
      sendJson(res, { reply, mode: 'fallback' })
      return
    }
    case '/agent/run': {
      const started = await runAgent(String(payload.id || ''), payload.instruction, payload.materialId)
      sendJson(res, { runId: started.runId })
      return
    }
    default:
      sendJson(res, { error: '未知接口 ' + route }, 404)
  }
}

/** 降级路径：单卡解释（会话起不来时用，不写盘）。 */
async function oneShotExplain(id, card) {
  const doc = await readDocFile(id)
  const parentText = (doc.cards || [])
    .filter((c) => (doc.edges || []).some((e) => e.to === card.id && e.from === c.id))
    .slice(0, 2)
    .map((c) => String(c.text || '').replace(/^#{1,6}\s*/, '').replace(/\n/g, ' ').slice(0, 60))
    .join('；')
  const messages = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: oneShotExplainPrompt(doc.title, parentText, String(card.text || '').slice(0, 2000)),
        },
      ],
    },
  ]
  const selection = await modelChoiceFor(id)
  const result = await countedStream(id, {
    provider: selection.provider,
    model: selection.model,
    messages,
    maxTokens: 4000,
    reasoningEffort: await lowestEffort(selection),
  })
  return result.text || ''
}

/** 降级路径：无会话的一次性问答（并入骨架 + 最近 8 轮纯文本）。 */
async function oneShotChat(id, text) {
  const doc = await readDocFile(id)
  const context = buildContext(doc)
  const history = await listChat(mapDir(id))
  const transcript = history
    .filter((m) => String(m.text || '').trim())
    .slice(-8)
    .map((m) => (m.role === 'user' ? '问：' : '答：') + String(m.text || '').slice(0, 600))
    .join('\n')
  const messages = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: oneShotChatPrompt(doc.title, context.cardCount, context.text, transcript, text),
        },
      ],
    },
  ]
  const selection = await modelChoiceFor(id)
  const result = await countedStream(id, {
    provider: selection.provider,
    model: selection.model,
    messages,
    maxTokens: 12000,
    reasoningEffort: await lowestEffort(selection),
  })
  const reply = result.text || ''
  if (!reply.trim()) {
    throw new Error('模型没有输出正文（结束原因 ' + JSON.stringify(result.finishReason || null) + '）')
  }
  return reply
}

async function handleStatic(req, res) {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const rel = url.pathname.slice(STATIC_PATH.length).replace(/^\/+/, '')
  if (!/^(katex\/)?[A-Za-z0-9._/-]+$/.test(rel) || rel.includes('..')) {
    sendJson(res, { error: '非法资源' }, 400)
    return
  }
  const file = resolve(STATIC, rel)
  if (!file.startsWith(STATIC + sep)) {
    sendJson(res, { error: '越界' }, 403)
    return
  }
  try {
    const bytes = await readFile(file)
    const info = await stat(file)
    // lib/client.js 每次 build 都变，不能再标 immutable：以前一年缓存 + 同一 URL，
    // 改完界面按 F5 永远是旧包（只有 Ctrl+Shift+R 能拿到新的），等于「改了没生效」。
    // 现在 client.js 走 no-cache + ETag：普通刷新会带 If-None-Match，没变就 304，变了就重新下载。
    const immutable = rel.startsWith('katex/')
    const etag = 'W/"' + bytes.length.toString(16) + '-' + Math.round(info.mtimeMs).toString(16) + '"'
    const headers = {
      'content-type': mimeOf(file),
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      etag,
    }
    if (String(req.headers['if-none-match'] || '') === etag) {
      res.writeHead(304, headers)
      res.end()
      return
    }
    headers['content-length'] = bytes.length
    res.writeHead(200, headers)
    res.end(bytes)
  } catch {
    sendJson(res, { error: '资源不存在' }, 404)
  }
}

export function apply(ctx) {
  ensureDirs().catch(() => {})
  HOST_CTX = ctx
  // 能力快照：只读探测，不改行为。0.3.x 上工具注册会换实现，
  // 那时代码要按「有什么」分支，不是按「版本号是几」分支（见 dsh/capability.js）。
  DSH_CAPS = probeCtx(ctx)
  logLine('DSH 能力 ' + summarize(DSH_CAPS))
  // 上次更新的状态落在 data/update.json：重启后要靠它把「已经装好、要重启」讲清楚
  loadState(DATA).catch(() => {})
  // 宿主服务起来之后，把已有会话补挂进各自的工作区（左侧列表分组）
  setTimeout(() => {
    repairWorkspacesOnBoot().catch(() => {})
  }, 2500)
  // 插件卸载/热重载时把这条插件建出来的会话 Agent 拆掉（会话本身留在宿主里，下次 resume）
  ctx.effect(() => () => SESSION_AGENTS?.dispose())
  // 0.3 起 webServer 的路由默认「必须鉴权」（WebRoute.auth 不写就等于 required）：
  // 插件的界面、验收预览页、tools/verify-*.mjs 都是直接 fetch 这几条路径的，
  // 不显式声明 anonymous 的话，升级后表现是「界面能打开、数据全 401」。
  // 0.2.x 的 register() 只读 kind/path/handler，多出来的字段会被忽略，所以一套代码喂两代。
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: '/dsh-mindmap/preview',
      auth: 'anonymous',
      handler: (req, res) => {
        readFile(join(STATIC, 'preview.html'))
          .then((html) => {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-length': html.length })
            res.end(html)
          })
          .catch(() => sendJson(res, { error: '预览页未构建' }, 404))
      },
    }),
  )
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: API,
      auth: 'anonymous',
      handler: (req, res) => {
        handleApi(req, res).catch((error) => {
          try {
            sendJson(res, { error: String(error?.message || error) }, 500)
          } catch {
            /* 响应已结束 */
          }
        })
      },
    }),
  )
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: STATIC_PATH,
      auth: 'anonymous',
      handler: (req, res) => {
        handleStatic(req, res).catch(() => {})
      },
    }),
  )
}




