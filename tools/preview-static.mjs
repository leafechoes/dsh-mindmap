/**
 * 无宿主预览：不启动 DSH，用 templates/welcome 里那张示例图起一个只读的预览站。
 *
 * 用途：改样式时先在这里看效果；README 的截图也是用它生成的
 * （见 tools/make-readme-shots.mjs）。写请求一律返回 ok，不落盘。
 *
 *   node tools/preview-static.mjs            # http://127.0.0.1:6510/dsh-mindmap/preview
 *   PORT=7000 node tools/preview-static.mjs
 *   node tools/preview-static.mjs --map <id> # 指定 data/ 里另一张图（默认用示例图）
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LIB = join(ROOT, 'lib')
const PORT = Number(process.env.PORT || 6510)
const MAP_ID = process.argv.indexOf('--map') >= 0 ? process.argv[process.argv.indexOf('--map') + 1] : 'mm_welcome01'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
}

/** 用哪张图：默认模板（templates/welcome），也可以给 data/maps/<id>。 */
async function loadMap() {
  const candidates =
    MAP_ID === 'mm_welcome01'
      ? [join(ROOT, 'templates/welcome'), join(ROOT, 'data/maps/mm_welcome01')]
      : [join(ROOT, 'data/maps', MAP_ID)]
  for (const dir of candidates) {
    try {
      const doc = JSON.parse(await readFile(join(dir, 'map.dshmm'), 'utf8'))
      return { dir, doc, revision: createHash('sha1').update(JSON.stringify(doc)).digest('hex').slice(0, 16) }
    } catch {
      /* 换下一个 */
    }
  }
  throw new Error('找不到示例图：' + candidates.join(' / '))
}

const map = await loadMap()
const entry = {
  id: map.doc.id || MAP_ID,
  title: map.doc.title || '欢迎使用',
  group: '',
  createdAt: map.doc.createdAt || new Date().toISOString(),
  updatedAt: map.doc.updatedAt || new Date().toISOString(),
  archived: false,
  cardCount: (map.doc.cards || []).length,
  stats: null,
}
const doc = { ...map.doc, id: entry.id, revision: map.revision }
console.log('preview map:', entry.id, entry.title, entry.cardCount + ' cards', '←', map.dir)

const json = (res, body, code = 200) => {
  const text = JSON.stringify(body)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) })
  res.end(text)
}

function sendFile(res, file) {
  const type = MIME[extname(file).toLowerCase()] || 'application/octet-stream'
  createReadStream(file)
    .on('error', () => json(res, { error: 'not found' }, 404))
    .once('open', () => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
    })
    .pipe(res)
}

/** 只允许读示例图目录和 lib 下的东西，别把任意路径读出去。 */
function safeJoin(base, rel) {
  const file = normalize(join(base, decodeURIComponent(rel || '')))
  return file === base || file.startsWith(base + sep) ? file : null
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const path = url.pathname

  // 预览页与静态资源
  if (path === '/dsh-mindmap/preview' || path === '/dsh-mindmap/preview/') {
    sendFile(res, join(LIB, 'preview.html'))
    return
  }
  if (path.startsWith('/dsh-mindmap/static/')) {
    const file = safeJoin(LIB, path.slice('/dsh-mindmap/static/'.length))
    if (file) {
      const ok = await stat(file).then((s) => s.isFile()).catch(() => false)
      if (ok) {
        sendFile(res, file)
        return
      }
    }
    json(res, { error: 'not found' }, 404)
    return
  }

  if (!path.startsWith('/dsh-mindmap/api/')) {
    json(res, { error: 'not found' }, 404)
    return
  }
  const route = path.slice('/dsh-mindmap/api'.length)

  if (route === '/maps') {
    json(res, { maps: [entry], trash: [] })
    return
  }
  if (route === '/map/read') {
    if (url.searchParams.get('id') !== entry.id) {
      json(res, { error: '这张导图已经不在了', missing: true, id: url.searchParams.get('id') }, 404)
      return
    }
    json(res, { doc: { ...doc, revision: map.revision }, revision: map.revision })
    return
  }
  if (route === '/asset') {
    let rel = url.searchParams.get('path') || ''
    rel = rel.replace(/^\.?\//, '')
    if (rel.startsWith('assets/')) rel = rel.slice('assets/'.length)
    const file = safeJoin(join(map.dir, 'assets'), rel)
    if (file && (await stat(file).then((s) => s.isFile()).catch(() => false))) {
      sendFile(res, file)
      return
    }
    json(res, { error: 'not found' }, 404)
    return
  }
  if (route === '/material/list') {
    json(res, { materials: [] })
    return
  }
  if (route === '/map/backups') {
    json(res, { backups: [] })
    return
  }
  if (route === '/agent/session') {
    json(res, { sessionId: null, live: false, turns: 0, usage: null })
    return
  }
  if (route === '/agent/history') {
    json(res, { messages: [], total: 0 })
    return
  }
  if (route === '/agent/status') {
    json(res, { status: 'idle', logs: [] })
    return
  }
  if (route === '/learn/get') {
    json(res, {})
    return
  }
  if (route === '/map/save') {
    // 预览站只读：不落盘，回一个成功，免得客户端停在「保存中」
    json(res, { ok: true, revision: map.revision })
    return
  }
  // 其它接口一律回 ok / 空对象：预览站不负责真正执行
  json(res, { ok: true })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`preview server → http://127.0.0.1:${PORT}/dsh-mindmap/preview`)
  console.log(`  图库视图 → http://127.0.0.1:${PORT}/dsh-mindmap/preview?reset=1`)
})
