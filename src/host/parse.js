/**
 * 材料解析：把用户丢进来的文件变成「markdown 文本 + 抽出的图片」。
 *
 * .md/.txt            直读
 * .docx/.pptx/.pdf    tools/material_parse.py（python-docx / python-pptx / pypdf）
 * .doc/.ppt           Office COM 另存为 docx/pptx，再走上一行
 * .jpg/.png/...       原样进 assets，交给模型看图
 * .mp4                ffmpeg 抽 6 帧进 assets
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, writeFile, mkdir, copyFile, rm, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, extname, basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const exec = promisify(execFile)
const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PY_SCRIPT = join(PKG_ROOT, 'tools/material_parse.py')
const CROP_SCRIPT = join(PKG_ROOT, 'tools/crop_image.py')
/**
 * 材料正文**不再截断**（2026-12-13 用户要求取消提交材料的上限）。
 * 历史上这里按 2 万字截过一次、后来放宽到 200 万字；两次都是砍完就写盘，用户再也拿不回原文。
 * 现在整份落盘，单次喂给模型的量由「分章逐片建图」（index.js 的 PIECE_CHARS）与
 * 「按节检索」（sections.js）控制，跟材料本身多大无关。
 * 返回值仍保留 truncated / chars 字段：材料清单、旧记录与界面都按它判断，不必跟着改。
 */
function withStats(text, note) {
  const raw = String(text || '')
  return { text: raw, truncated: false, chars: raw.length, note }
}

const PY_CANDIDATES = [
  process.env.DSH_PYTHON,
  join(homedir(), '.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe'),
  'python',
  'python3',
].filter(Boolean)

/**
 * python 子进程统一用 UTF-8 输出。
 * Windows 上 python 的 stdout 跟 locale（中文机器是 GBK），而解析器是把 JSON 打在 stdout 上的：
 * PDF 里 Symbol / Wingdings 的私用区字符（\uf07b 这种）一出现就是
 * `'gbk' codec can't encode character ...`，整份材料导不进来（1-1函数.pdf 实测）。
 * 这里只是把子进程的输出编码钉成 UTF-8，不碰解析逻辑。
 */
const PY_ENV = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }

let pythonPath = null
async function resolvePython() {
  if (pythonPath) return pythonPath
  for (const candidate of PY_CANDIDATES) {
    try {
      await exec(candidate, ['-c', 'import docx, pptx'], { windowsHide: true, timeout: 15000 })
      pythonPath = candidate
      return candidate
    } catch {
      /* 换下一个 */
    }
  }
  throw new Error('找不到可用的 Python（需要 python-docx 与 python-pptx）')
}

async function resolveFfmpeg() {
  try {
    await exec('ffmpeg', ['-version'], { windowsHide: true, timeout: 10000 })
    return 'ffmpeg'
  } catch {
    return null
  }
}

function mimeOfExt(ext) {
  return (
    {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    }[ext] || 'image/png'
  )
}

async function convertWithPowerShell(kind, input, output) {
  const script =
    kind === 'word'
      ? `$ErrorActionPreference='Stop'; $app=New-Object -ComObject Word.Application; $app.Visible=$false; $doc=$app.Documents.Open('${input.replace(/'/g, "''")}'); $doc.SaveAs2('${output.replace(/'/g, "''")}',16); $doc.Close(); $app.Quit()`
      : `$ErrorActionPreference='Stop'; $app=New-Object -ComObject PowerPoint.Application; $pres=$app.Presentations.Open('${input.replace(/'/g, "''")}', $true, $false, $false); $pres.SaveAs('${output.replace(/'/g, "''")}',24); $pres.Close(); $app.Quit()`
  await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 120000 })
}

async function extractVideoFrames(file, assetDir, baseName) {
  const ffmpeg = await resolveFfmpeg()
  if (!ffmpeg) return { images: [], note: '未找到 ffmpeg，视频没有抽帧' }
  let duration = 0
  try {
    const probe = await exec(ffmpeg, ['-hide_banner', '-i', file], { windowsHide: true, timeout: 30000 }).catch((e) => e)
    const text = String((probe && (probe.stderr || probe.stdout)) || '')
    const m = /Duration: (\d+):(\d+):(\d+)/.exec(text)
    if (m) duration = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  } catch {
    /* 时长拿不到就按 0 处理 */
  }
  const images = []
  const frames = 6
  const span = Math.max(1, duration || 60)
  for (let i = 0; i < frames; i++) {
    const at = Math.min(span - 0.5, (span * (i + 0.5)) / frames)
    const out = join(assetDir, `${baseName}-frame${i + 1}.jpg`)
    try {
      await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, at)), '-i', file, '-frames:v', '1', '-vf', 'scale=1280:-2', '-y', out], {
        windowsHide: true,
        timeout: 40000,
      })
      if (existsSync(out)) images.push({ path: out, mime: 'image/jpeg', at: Math.round(at) })
    } catch {
      /* 单帧失败跳过 */
    }
  }
  return { images, note: duration ? '视频共 ' + Math.round(duration) + ' 秒，抽了 ' + images.length + ' 帧' : '抽了 ' + images.length + ' 帧' }
}

/**
 * 能真正"进得来"的材料格式——**这里是唯一的事实来源**：
 * 文件选择框的 accept、宿主侧的拒绝、界面上的提示都照它来，别再各写一份。
 * 判断标准：解析完要么有可读正文，要么有模型看得懂的图。
 * （`.bmp` 解析器能复制但模型看不了，`.mov/.webm` 走 ffmpeg 抽帧没问题，所以后者留、前者去。）
 */
export const MATERIAL_EXTS = ['.md', '.markdown', '.txt', '.docx', '.doc', '.pptx', '.ppt', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov', '.webm']
export const MATERIAL_ACCEPT = MATERIAL_EXTS.join(',')
export const MATERIAL_LABEL = 'md / txt / Word / PPT / PDF / 图片（png jpg webp gif）/ 视频（mp4 mov webm）'

/** 这个文件名是不是我们能吃的格式。 */
export function isMaterialFile(name) {
  return MATERIAL_EXTS.includes(extname(String(name || '')).toLowerCase())
}

/**
 * 解析一个材料文件。
 * @returns {{kind, text, images:{rel,mime,abs}[], note}}
 */
export async function parseMaterial(file, assetDir, name) {
  await mkdir(assetDir, { recursive: true })
  const ext = extname(name || file).toLowerCase()
  const base = (basename(name, ext) || 'material').replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 40)
  const stamp = Date.now().toString(36)

  if (!MATERIAL_EXTS.includes(ext)) {
    throw new Error('不支持 ' + (ext || '这种') + ' 格式。能导入的是：' + MATERIAL_LABEL)
  }

  if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
    const raw = await readFile(file, 'utf8')
    const limited = withStats(raw, '纯文本 ' + raw.length + ' 字')
    return { kind: ext.slice(1), ...limited, images: [] }
  }

  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    const target = join(assetDir, `m${stamp}-${base}${ext}`)
    await copyFile(file, target)
    return { kind: 'image', text: '', images: [{ abs: target, rel: 'assets/' + basename(target), mime: mimeOfExt(ext) }], note: '图片材料' }
  }

  if (ext === '.mp4' || ext === '.mov' || ext === '.webm') {
    const notes = []
    const videoCopy = join(assetDir, `m${stamp}-${base}${ext}`)
    await copyFile(file, videoCopy)
    const frames = await extractVideoFrames(videoCopy, assetDir, `m${stamp}-${base}`)
    notes.push(frames.note)
    const images = frames.images.map((img) => ({ abs: img.path, rel: 'assets/' + basename(img.path), mime: img.mime, at: img.at }))
    return { kind: 'video', text: '', images, note: notes.join('；') }
  }

  // 走到这里只剩 docx / pptx / pdf / doc / ppt（其余在上面就被格式白名单拦掉了）
  if (!['.docx', '.pptx', '.pdf', '.doc', '.ppt'].includes(ext)) {
    throw new Error('不支持 ' + ext + ' 格式。能导入的是：' + MATERIAL_LABEL)
  }

  const python = await resolvePython()
  const tmp = await mkdtemp(join(assetDir, '.tmp-'))
  let target = file
  try {
    if (ext === '.doc' || ext === '.ppt') {
      const converted = join(tmp, base + (ext === '.doc' ? '.docx' : '.pptx'))
      await convertWithPowerShell(ext === '.doc' ? 'word' : 'powerpoint', file, converted)
      target = converted
    }
    const imgDir = join(tmp, 'img')
    await mkdir(imgDir, { recursive: true })
    const { stdout } = await exec(python, [PY_SCRIPT, target, imgDir], { windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024, env: PY_ENV })
    let payload = null
    try {
      payload = JSON.parse(stdout)
    } catch {
      throw new Error('解析器没有返回 JSON')
    }
    if (payload.error) throw new Error(payload.error)

    const images = []
    const files = existsSync(imgDir) ? await readdir(imgDir) : []
    for (const file2 of files) {
      const from = join(imgDir, file2)
      const to = join(assetDir, `m${stamp}-${file2}`)
      await copyFile(from, to)
      images.push({ abs: to, rel: 'assets/' + basename(to), mime: mimeOfExt(extname(file2)) })
    }
    const limited = withStats(
      payload.text || '',
      (payload.pages ? payload.pages + ' 页' : '') + (images.length ? ' · ' + images.length + ' 张图' : ''),
    )
    return {
      kind: payload.kind || ext.slice(1),
      pages: Number(payload.pages) || 0,
      ...limited,
      images,
    }
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

export async function saveMaterialText(mapDir, name, text) {
  const dir = join(mapDir, 'materials')
  await mkdir(dir, { recursive: true })
  const file = join(dir, Date.now().toString(36) + '-' + (name || 'material').replace(/[^\w\u4e00-\u9fa5.-]/g, '_') + '.md')
  await writeFile(file, text, 'utf8')
  return file
}

/**
 * 裁图：把材料图里的某一块裁出来，落成一张新的 PNG。
 * crop 是归一化矩形 { x, y, w, h }（0..1），跟原图像素尺寸无关——
 * 模型看图时给的是「左上角 0.1、宽 0.5」这种相对位置，换算交给这里的 Pillow。
 * @returns {{width:number,height:number}}
 */
export async function cropImage(srcFile, dstFile, crop) {
  const python = await resolvePython()
  const x = Number(crop?.x)
  const y = Number(crop?.y)
  const w = Number(crop?.w)
  const h = Number(crop?.h)
  const values = [x, y, w, h]
  if (values.some((v) => !Number.isFinite(v))) throw new Error('裁剪区域必须是 0..1 的数字 { x, y, w, h }')
  await mkdir(dirname(dstFile), { recursive: true })
  const { stdout } = await exec(python, [CROP_SCRIPT, srcFile, dstFile, String(x), String(y), String(w), String(h)], {
    windowsHide: true,
    timeout: 60000,
    env: PY_ENV,
  })
  let payload = null
  try {
    payload = JSON.parse(String(stdout || '').trim())
  } catch {
    throw new Error('裁图器没有返回 JSON')
  }
  if (payload.error) throw new Error(payload.error)
  return { width: Number(payload.width) || 0, height: Number(payload.height) || 0 }
}
