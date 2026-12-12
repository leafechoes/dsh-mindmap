/**
 * Host 路由直测：用一个假的 ctx 拿到 register 的 handler，
 * 再伪造 req/res 逐条打接口。覆盖新建/读写/冲突/改名/复制/删除/恢复/资源/静态。
 */
import { apply } from '../lib/index.js'
import { EventEmitter } from 'node:events'

// 8×8 纯色 PNG，测试图片上传/回读用（不依赖外部文件）
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGP8z8DAwMDAhIxGBgcAAB0s' +
  'AgF1k5cAAAAASUVORK5CYII='

const routes = []
const ctx = {
  effect: (fn) => fn(),
  webServer: {
    register: (route) => {
      routes.push(route)
      return () => {}
    },
  },
}
apply(ctx)
console.log('routes:', routes.map((r) => r.kind + ' ' + r.path).join(', '))

function find(path) {
  return routes.find((r) => (r.kind === 'prefix' ? path.startsWith(r.path) : path === r.path))
}

function makeReq(method, path, body, headers = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = path
  req.headers = headers
  setTimeout(() => {
    if (body !== undefined) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
    req.emit('end')
  }, 0)
  return req
}

function makeRes() {
  const res = {
    status: 0,
    headers: {},
    chunks: [],
    writeHead(code, headers) {
      this.status = code
      this.headers = headers || {}
    },
    end(chunk) {
      if (chunk) this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      this.done = true
    },
  }
  return res
}

async function call(method, path, body, headers = {}) {
  const route = find(path)
  if (!route) throw new Error('no route for ' + path)
  const req = makeReq(method, path, body, headers)
  const res = makeRes()
  await route.handler(req, res)
  await new Promise((r) => setTimeout(r, 30))
  const buf = Buffer.concat(res.chunks)
  const type = res.headers['content-type'] || ''
  let parsed = null
  if (type.includes('application/json')) {
    try {
      parsed = JSON.parse(buf.toString('utf8'))
    } catch {
      parsed = buf.toString('utf8')
    }
  }
  return { status: res.status, headers: res.headers, buf, json: parsed, type }
}

const H = { 'x-mindmap': '1', 'content-type': 'application/json' }
const results = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

const main = async () => {
  const list0 = await call('GET', '/dsh-mindmap/api/maps')
  check('GET /maps', list0.status === 200 && Array.isArray(list0.json.maps), 'maps=' + (list0.json.maps || []).length)

  const created = await call('POST', '/dsh-mindmap/api/map/create', { title: '主机自测' }, H)
  check('POST create', created.status === 200 && created.json.id, JSON.stringify(created.json && created.json.error))
  const id = created.json && created.json.id
  const doc0 = created.json && created.json.doc
  check('create seeds theme', Boolean(doc0 && doc0.theme && doc0.theme.bg === '#0d0d0f'))
  check('create seeds settings', Boolean(doc0 && doc0.settings && doc0.settings.learnMode === 'full' && doc0.settings.legendVisible === true))
  check('create seeds heading card', Boolean(doc0 && doc0.cards.length === 1 && doc0.cards[0].level === 1))
  check('create sets revision', Boolean(doc0 && typeof doc0.revision === 'string' && doc0.revision.length === 16))

  const read1 = await call('GET', '/dsh-mindmap/api/map/read?id=' + id)
  check('GET read', read1.status === 200 && read1.json.doc.id === id)

  // 正常保存
  const dirty = JSON.parse(JSON.stringify(read1.json.doc))
  dirty.cards.push({ id: 'cN', level: 0, type: 'card', x: 200, y: 0, w: 200, h: 40, autoSize: true, text: '新卡', tags: [], state: 'none' })
  const saved = await call('POST', '/dsh-mindmap/api/map/save', { id, doc: dirty }, H)
  check('POST save ok', saved.status === 200 && saved.json.ok === true, JSON.stringify(saved.json))
  check('save bumps revision', saved.json.revision !== read1.json.doc.revision)

  // 冲突
  const stale = JSON.parse(JSON.stringify(dirty))
  stale.revision = read1.json.doc.revision
  const conflict = await call('POST', '/dsh-mindmap/api/map/save', { id, doc: stale }, H)
  check('POST save conflict', conflict.status === 200 && conflict.json.conflict === true && conflict.json.doc.cards.length === 2)

  // 改名
  const renamed = await call('POST', '/dsh-mindmap/api/map/rename', { id, title: '主机自测·改名', group: '测试组' }, H)
  check('POST rename', renamed.status === 200 && renamed.json.title === '主机自测·改名')
  const list1 = await call('GET', '/dsh-mindmap/api/maps')
  const entry = list1.json.maps.find((m) => m.id === id)
  check('rename updates index', entry && entry.group === '测试组' && entry.cardCount === 2)

  // 资源
  const png = Buffer.from(PNG_BASE64, 'base64')
  const asset = await call('POST', '/dsh-mindmap/api/asset', { id, name: 'test.png', data: png.toString('base64') }, H)
  check('POST asset', asset.status === 200 && /^assets\//.test(asset.json.path), JSON.stringify(asset.json))
  const got = await call('GET', '/dsh-mindmap/api/asset?id=' + id + '&path=' + encodeURIComponent(asset.json.path))
  check('GET asset roundtrip', got.status === 200 && got.buf.length === png.length && got.type === 'image/png')

  const badPath = await call('GET', '/dsh-mindmap/api/asset?id=' + id + '&path=' + encodeURIComponent('assets/../../index.json'))
  check('asset traversal blocked', badPath.status >= 400, 'status=' + badPath.status)

  const noHeader = await call('POST', '/dsh-mindmap/api/map/create', { title: 'x' }, { 'content-type': 'application/json' })
  check('POST without header rejected', noHeader.status === 403)

  // 复制
  const copied = await call('POST', '/dsh-mindmap/api/map/copy', { id }, H)
  check('POST copy', copied.status === 200 && copied.json.id !== id)
  const copyId = copied.json.id

  // 删除 / 恢复 / 清除
  const del = await call('POST', '/dsh-mindmap/api/map/delete', { id: copyId }, H)
  const list2 = await call('GET', '/dsh-mindmap/api/maps')
  check('POST delete → trash', del.status === 200 && list2.json.trash.some((t) => t.id === copyId))
  const restore = await call('POST', '/dsh-mindmap/api/map/restore', { id: copyId }, H)
  const list3 = await call('GET', '/dsh-mindmap/api/maps')
  check('POST restore', restore.status === 200 && list3.json.maps.some((m) => m.id === copyId))
  await call('POST', '/dsh-mindmap/api/map/delete', { id: copyId }, H)
  const purge = await call('POST', '/dsh-mindmap/api/map/purge', { id: copyId }, H)
  const list4 = await call('GET', '/dsh-mindmap/api/maps')
  check('POST purge', purge.status === 200 && !list4.json.trash.some((t) => t.id === copyId))

  // 静态资源
  const font = await call('GET', '/dsh-mindmap/static/katex/fonts/KaTeX_Main-Regular.woff2')
  check('GET static font', font.status === 200 && font.type === 'font/woff2' && font.buf.length > 1000, 'bytes=' + font.buf.length)
  const prev = await call('GET', '/dsh-mindmap/preview')
  check('GET preview html', prev.status === 200 && String(prev.buf).includes('<div id="root">'))

  /* ---------------- 2026-12-13 新接口 ---------------- */

  // 用量账本
  const usage0 = await call('GET', '/dsh-mindmap/api/agent/usage?id=' + id)
  check(
    'GET agent/usage 空账本',
    usage0.status === 200 && usage0.json.total === 0 && usage0.json.limit === 1000000 && usage0.json.warn === false && usage0.json.warned === false,
    JSON.stringify(usage0.json),
  )
  const ack0 = await call('POST', '/dsh-mindmap/api/agent/usage/ack', { id }, H)
  check('POST usage/ack 记下「继续用」', ack0.status === 200 && ack0.json.warned === true, JSON.stringify(ack0.json && ack0.json.error))
  const ack1 = await call('POST', '/dsh-mindmap/api/agent/usage/ack', { id }, H)
  check('再 ack 一次不报错', ack1.status === 200 && ack1.json.warned === true)
  const usageAfterAck = await call('GET', '/dsh-mindmap/api/agent/usage?id=' + id)
  check('ack 之后读回来仍是 warned', usageAfterAck.json.warned === true && usageAfterAck.json.total === 0)

  // svg 旁边落同名 png（AI 自绘的图靠它让模型看见）
  const svgBase64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#000"/></svg>').toString('base64')
  const svgAsset = await call('POST', '/dsh-mindmap/api/asset', { id, name: 'gen-x.svg', data: svgBase64 }, H)
  check('POST asset 收 svg', /\.svg$/.test(svgAsset.json.path), svgAsset.json.path)
  const existsSvg = await call('GET', '/dsh-mindmap/api/asset/exists?id=' + id + '&path=' + encodeURIComponent(svgAsset.json.path))
  const existsPng = await call('GET', '/dsh-mindmap/api/asset/exists?id=' + id + '&path=' + encodeURIComponent(svgAsset.json.path.replace(/\.svg$/, '.png')))
  check('asset/exists：svg 在、旁挂 png 还没有', existsSvg.json.ok === true && existsPng.json.ok === false, JSON.stringify([existsSvg.json, existsPng.json]))
  const derived = await call('POST', '/dsh-mindmap/api/asset/derived', { id, from: svgAsset.json.path, data: PNG_BASE64 }, H)
  check('POST asset/derived 按同名落 png', derived.status === 200 && derived.json.path === svgAsset.json.path.replace(/\.svg$/, '.png'), JSON.stringify(derived.json))
  const existsPng2 = await call('GET', '/dsh-mindmap/api/asset/exists?id=' + id + '&path=' + encodeURIComponent(derived.json.path))
  const gotPng = await call('GET', '/dsh-mindmap/api/asset?id=' + id + '&path=' + encodeURIComponent(derived.json.path))
  check('派生出来的 png 读得回来', existsPng2.json.ok === true && gotPng.buf.length === Buffer.from(PNG_BASE64, 'base64').length)
  const derivedBad = await call('POST', '/dsh-mindmap/api/asset/derived', { id, from: 'assets/missing.svg', data: PNG_BASE64 }, H)
  check('asset/derived 源不存在就报错', derivedBad.status === 500 && derivedBad.json.error === '找不到这张 svg', JSON.stringify(derivedBad.json))
  const derivedJunk = await call('POST', '/dsh-mindmap/api/asset/derived', { id, from: 'assets/../x.svg', data: PNG_BASE64 }, H)
  check('asset/derived 只收 assets 下的 svg', derivedJunk.status === 500, JSON.stringify(derivedJunk.json))

  // 停止 / 进度：没有在跑的时候也要给一个能用的答案
  const progress = await call('GET', '/dsh-mindmap/api/agent/progress?id=' + id)
  check('GET agent/progress 没在跑', progress.status === 200 && progress.json.running === false, JSON.stringify(progress.json))
  const stopChat = await call('POST', '/dsh-mindmap/api/agent/stop', { id }, H)
  check('POST agent/stop 没在跑也回 ok', stopChat.status === 200 && stopChat.json.ok === true, JSON.stringify(stopChat.json))
  const stopAudit = await call('POST', '/dsh-mindmap/api/audit/stop', { id }, H)
  check('POST audit/stop 没在跑也回 ok', stopAudit.status === 200 && stopAudit.json.stopped === false, JSON.stringify(stopAudit.json))

  // 材料格式白名单（宿主侧也要拦，不能只靠文件选择框）
  const zip = await call('POST', '/dsh-mindmap/api/material/import', { id, name: '作业.zip', data: Buffer.from('PK').toString('base64') }, H)
  check('material/import 拒掉 zip', zip.status === 500 && String(zip.json.error).includes('能导入的是'), JSON.stringify(zip.json))
  const afterZip = await call('GET', '/dsh-mindmap/api/material/list?id=' + id)
  check('被拒的文件不进材料库', Array.isArray(afterZip.json.materials) && afterZip.json.materials.length === 0, JSON.stringify(afterZip.json.materials))
  const mdText = '# 第一节\n甲\n## 第二节\n乙\n'
  const md = await call('POST', '/dsh-mindmap/api/material/import', { id, name: '讲义.md', data: Buffer.from(mdText, 'utf8').toString('base64') }, H)
  const rec = md.json.material || {}
  check('material/import 收 md', md.status === 200 && rec.kind === 'md' && rec.chars === mdText.length, JSON.stringify(rec.kind) + ' ' + rec.chars)
  check('导入时就建好章节表', Array.isArray(rec.sections) && rec.sections.length === 2, JSON.stringify((rec.sections || []).map((s) => s.title)))
  check('全文没被截断（truncated/fullChars）', rec.truncated === false && rec.fullChars === mdText.length, rec.fullChars)
  const afterMd = await call('GET', '/dsh-mindmap/api/material/list?id=' + id)
  check('材料库读得出来', afterMd.json.materials.length === 1 && afterMd.json.materials[0].name === '讲义.md', JSON.stringify(afterMd.json.materials.map((m) => m.name)))

  // 清理测试导图
  await call('POST', '/dsh-mindmap/api/map/delete', { id }, H)
  const trash = (await call('GET', '/dsh-mindmap/api/maps')).json.trash
  for (const t of trash.filter((x) => x.title.startsWith('主机自测'))) await call('POST', '/dsh-mindmap/api/map/purge', { id: t.id }, H)

  const failed = results.filter((r) => !r.ok)
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed')
  if (failed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error('TEST CRASH', e)
  process.exit(1)
})
