/**
 * 把卡片上的 SVG 图变成模型能看的位图。
 *
 * 为什么需要：AI 自绘的示意图是 `.svg`（`assets/gen-*.svg`），而模型只收 PNG / JPEG / WebP
 * ——把 `.svg` 直接塞进 attachments 会被拒，于是「图解卡的图 AI 看不见」这条在自绘图上一直没解。
 * 浏览器本来就在渲染这张图，这里就用同一个渲染器画到 canvas、上传成 PNG，
 * 拿到 `assets/xxx.png` 交给宿主，走和材料图、位图**同一个附件口子**（宿主侧零改动）。
 *
 * 结果按「图 id + 路径」缓存在内存里：同一张图一次进程只栅格化、上传一次。
 * 失败返回空串——调用方直接不带图，别让「图没转成功」把整轮对话废掉。
 */
const cache = new Map()

/** 卡片图在界面上的地址（和 CardView 取图用同一个口子）。 */
export function assetUrl(mapId, rel) {
  return '/dsh-mindmap/api/asset?id=' + encodeURIComponent(mapId) + '&path=' + encodeURIComponent(rel)
}

/** SVG 的尺寸：viewBox 优先，其次 width/height，都没有给个稳妥的默认值。 */
export function svgSizeOf(markup) {
  const box = /viewBox\s*=\s*["']([^"']+)["']/i.exec(markup)
  if (box) {
    const parts = box[1].trim().split(/[\s,]+/).map(Number)
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) return { w: parts[2], h: parts[3] }
  }
  // 注意要带前导空白：不然 `stroke-width="2"` 里的 width 会被当成画布宽度
  const w = Number((/\swidth\s*=\s*["'](\d+(?:\.\d+)?)/i.exec(markup) || [])[1])
  const h = Number((/\sheight\s*=\s*["'](\d+(?:\.\d+)?)/i.exec(markup) || [])[1])
  if (w > 0 && h > 0) return { w, h }
  return { w: 800, h: 600 }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('SVG 加载失败'))
    img.src = src
  })
}

/** 这张图在某个底色上有没有画出东西（0–1）。每 8 个像素采一次就够了。 */
function inkShare(ctx, width, height, bgLum) {
  let ink = 0
  let total = 0
  const data = ctx.getImageData(0, 0, width, height).data
  for (let i = 0; i < data.length; i += 32) {
    total += 1
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    if (Math.abs(lum - bgLum) > 40) ink += 1
  }
  return total ? ink / total : 0
}

/**
 * 渲染成 PNG 用的 canvas。
 * 先铺白底（示意图基本是深色线条）；万一几乎什么都没画出来，说明 AI 用的是浅色线条
 * （按深色画布画的），再铺一次深底——不然发给模型的就是一张白纸。
 */
function rasterize(img, width, height) {
  const paint = (bg) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)
    return { canvas, ctx }
  }
  const light = paint('#ffffff')
  if (inkShare(light.ctx, width, height, 255) >= 0.002) return light.canvas
  const dark = paint('#14151a')
  return inkShare(dark.ctx, width, height, 21) >= 0.002 ? dark.canvas : light.canvas
}

/**
 * 卡片上的图 → 能发给模型的路径。
 * 位图原样返回；SVG 渲染成 PNG 上传后返回它的 `assets/…` 路径；失败返回空串。
 */
export async function figureForModel(mapId, rel) {
  const path = String(rel || '').trim()
  if (!path) return ''
  if (!/\.svg$/i.test(path)) return path
  const key = mapId + '|' + path
  if (cache.has(key)) return cache.get(key)
  // 旁边已经有同名 PNG 了（上次生成时就转好了）：直接用，不用再画一遍
  const sidecar = path.replace(/\.svg$/i, '.png')
  try {
    const probe = await fetch('/dsh-mindmap/api/asset/exists?id=' + encodeURIComponent(mapId) + '&path=' + encodeURIComponent(sidecar))
    const info = await probe.json()
    if (info && info.ok) {
      cache.set(key, sidecar)
      return sidecar
    }
  } catch {
    /* 问不到就自己画 */
  }
  try {
    const res = await fetch(assetUrl(mapId, path))
    if (!res.ok) throw new Error('取不到这张图')
    const markup = await res.text()
    const size = svgSizeOf(markup)
    // 最长边到 1200 就够模型看清；再大只是浪费 token
    const scale = Math.max(1, Math.min(2, 1200 / Math.max(size.w, size.h)))
    const width = Math.max(1, Math.round(size.w * scale))
    const height = Math.max(1, Math.round(size.h * scale))
    // 补上明确宽高：很多 AI 画的 SVG 只有 viewBox，<img> 拿不到固有尺寸就画不出来
    const sized = markup.replace(/<svg\b[^>]*>/i, (tag) => {
      const bare = tag.replace(/\swidth\s*=\s*["'][^"']*["']/i, '').replace(/\sheight\s*=\s*["'][^"']*["']/i, '')
      return bare + ` width="${width}" height="${height}"`
    })
    const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }))
    let img
    try {
      img = await loadImage(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    const canvas = rasterize(img, width, height)
    const data = String(canvas.toDataURL('image/png').split(',')[1] || '')
    if (!data) throw new Error('栅格化失败')
    // 落到 SVG **旁边、同名**（gen-x.svg → gen-x.png）：宿主之后认名字就能取到，
    // 不用每轮再让客户端传一遍，重启、换窗口也一样
    const uploaded = await fetch('/dsh-mindmap/api/asset/derived', {
      method: 'POST',
      headers: { 'x-mindmap': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ id: mapId, from: path, data }),
    })
    const saved = await uploaded.json()
    if (!uploaded.ok || !saved.path) throw new Error(saved.error || '上传失败')
    cache.set(key, saved.path)
    return saved.path
  } catch {
    // 记成空串：同一次运行里不再反复尝试同一张转不出来的图（下次开页面再试）
    cache.set(key, '')
    return ''
  }
}

/**
 * 把一张图里所有「自绘的 SVG」提前栅格好（生成完、打开图、收进导图之后调）。
 *
 * 这样第一眼看到图的时候 PNG 就已经躺在旁边了：第一次「AI 解释」不用等转换，
 * 也不依赖用户先选中它去聊天——AI 侧永远能看见自绘图。
 * 失败就算了：真正请求时还有一次兜底（`figureForModel`）。
 */
export function primeModelPreviews(mapId, cards) {
  try {
    const seen = new Set()
    for (const card of Array.isArray(cards) ? cards : []) {
      if (!card) continue
      const rels = []
      if (card.image) rels.push(String(card.image))
      // 正文里内嵌的图（出题「收进导图」就是写进正文的 ![](assets/gen-*.svg)）
      const pattern = /!\[[^\]]*\]\((assets\/[^)\s]+)\)/g
      const text = String(card.text || '')
      let hit = pattern.exec(text)
      while (hit) {
        rels.push(hit[1])
        hit = pattern.exec(text)
      }
      for (const rel of rels) {
        if (!/\.svg$/i.test(rel) || seen.has(rel)) continue
        seen.add(rel)
        figureForModel(mapId, rel)
      }
    }
  } catch {
    /* 预览是锦上添花，转不出来不影响任何功能 */
  }
}
