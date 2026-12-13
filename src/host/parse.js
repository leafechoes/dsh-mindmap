/**
 * 材料解析：把用户丢进来的文件变成「markdown 文本 + 抽出的图片」。
 *
 * .md/.txt            直读
 * .docx/.pptx/.pdf    tools/material_parse.py（python-docx / python-pptx / pypdf）
 * .doc/.ppt           Office COM 另存为 docx/pptx，再走上一行
 * .jpg/.png/...       原样进 assets，交给模型看图
 * .mp4/.mov/.webm     **暂不支持**（2026-12-13 从白名单摘掉，抽帧实现留在文件里，下次接回来）
 *
 * 依赖分两种：
 *  · python-docx / python-pptx 由 DSH 运行时自带（runtime.json 的 pythonPackages 里有），缺了直接报清楚；
 *  · pypdf + cryptography **不是** DSH 标配，改由插件自己管：装进 data/pylib，运行时把它放在
 *    PYTHONPATH 最前面。DSH 升级运行时、换一台机器都不丢（离线轮子在 tools/pyruntime/wheels，
 *    首次导入 PDF 时自动补装，不需要用户敲命令）。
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
/** 插件自己的 Python 依赖目录（在 data/ 里，跟导图数据一样属于用户数据，插件更新/DSH 升级都不碰）。 */
const PY_LIB = join(PKG_ROOT, 'data', 'pylib')
/** 离线轮子：PDF 解析用的 pypdf + cryptography（连同 cffi / pycparser）。 */
const WHEEL_DIR = join(PKG_ROOT, 'tools', 'pyruntime', 'wheels')
const PATH_SEP = process.platform === 'win32' ? ';' : ':'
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
const PY_ENV_BASE = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }

/**
 * python 子进程的环境：把插件自己的 data/pylib 放在 PYTHONPATH 最前面。
 * 顺序很重要——运行时里可能有一份旧的 pypdf（或根本没有），插件装的那份必须优先。
 */
function pythonEnv() {
  const extra = [PY_LIB, process.env.PYTHONPATH].filter(Boolean).join(PATH_SEP)
  return { ...PY_ENV_BASE, PYTHONPATH: extra }
}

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
  throw new Error('没找到能用的 Python（需要 python-docx 与 python-pptx，这两样由 DSH 运行时自带）。检查 DSH 运行时是否完整，或运行 node tools/setup-python.mjs 看诊断。')
}

let ffmpegPath
/**
 * 找 ffmpeg：先 PATH，再 DSH 自己的那份（跑过视频环境准备就有），最后 Remotion 里的。
 * 找不到返回 null——由调用方报一条能看懂的中文错误，不再静默「导入成功但 0 帧」。
 */
async function resolveFfmpeg() {
  if (ffmpegPath !== undefined) return ffmpegPath
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const candidates = [
    process.env.DSH_FFMPEG,
    'ffmpeg',
    join(dshHome, 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe'),
    join(dshHome, 'tools', 'ffmpeg', 'ffmpeg.exe'),
    await remotionFfmpeg(dshHome),
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      await exec(candidate, ['-version'], { windowsHide: true, timeout: 10000 })
      ffmpegPath = candidate
      return candidate
    } catch {
      /* 换下一个 */
    }
  }
  ffmpegPath = null
  return null
}

/** Remotion 的 compositor 里带一份 ffmpeg（DSH 视频环境装过就有）。 */
async function remotionFfmpeg(dshHome) {
  const base = join(dshHome, 'drawai-video-runtime')
  try {
    for (const entry of await readdir(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      for (const pkg of ['compositor-win32-x64-msvc', 'compositor-win32-arm64-msvc']) {
        const file = join(base, entry.name, 'node_modules', '@remotion', pkg, 'ffmpeg.exe')
        if (existsSync(file)) return file
      }
    }
  } catch {
    /* 没装过视频环境，正常 */
  }
  return null
}

const FFMPEG_MISSING =
  '导入视频需要 ffmpeg（用来抽帧）。把它装进 PATH 再试，或在 DSH 里准备一次视频环境（DSH 会自己下一份 ffmpeg）。'

/** .doc/.ppt 走 Office COM，先看本机有没有注册 Word / PowerPoint，别等 PowerShell 抛英文 COM 错误。 */
async function assertOffice(ext) {
  if (process.platform !== 'win32') {
    throw new Error('导入 ' + ext + ' 需要 Windows + Office，请先另存为 ' + (ext === '.doc' ? '.docx' : '.pptx') + ' 再导入。')
  }
  const progid = ext === '.doc' ? 'Word.Application' : 'PowerPoint.Application'
  try {
    await exec('reg', ['query', 'HKCR\\' + progid], { windowsHide: true, timeout: 10000 })
  } catch {
    const app = ext === '.doc' ? 'Word' : 'PowerPoint'
    const to = ext === '.doc' ? '.docx' : '.pptx'
    throw new Error('导入 ' + ext + ' 需要本机安装 Office（用 ' + app + ' 打开后另存为 ' + to + ' 再导入也可以）。')
  }
}

/* ---------------------------------------------------------- PDF 依赖（插件自己管） */

/** 固定版本，和 tools/pyruntime/wheels 里的一致；离线装不上才退回联网装。 */
const PDF_WHEELS = ['pypdf==7.3.1', 'cryptography==51.0.1']
/** 依赖指纹：插件升级换了版本时，data/pylib 里的旧依赖会被自动重装。 */
const PDF_DEPS_REV = PDF_WHEELS.join(' ')
const PDF_DEPS_FILE = join(PY_LIB, '.deps-rev')
const PDF_IMPORT_CHECK = 'import pypdf, cryptography'
let pdfDepsJob = null

async function pdfImportsOk(python) {
  try {
    await exec(python, ['-c', PDF_IMPORT_CHECK], { windowsHide: true, timeout: 30000, env: pythonEnv() })
    return true
  } catch {
    return false
  }
}

/** 依赖就位且版本对得上（指纹文件缺了也算不对，会重装一次，之后一直命中）。 */
async function pdfDepsCurrent(python) {
  try {
    const rev = (await readFile(PDF_DEPS_FILE, 'utf8')).trim()
    if (rev !== PDF_DEPS_REV) return false
  } catch {
    return false
  }
  return pdfImportsOk(python)
}

async function markPdfDepsReady() {
  await writeFile(PDF_DEPS_FILE, PDF_DEPS_REV + '\n', 'utf8').catch(() => {})
}

/**
 * 保证 PDF 解析依赖就位（pypdf + cryptography）：
 *  1. data/pylib 里已有 → 直接用（跟 DSH 运行时解耦，升级不丢）；
 *  2. 没有 → 用 tools/pyruntime/wheels 的离线轮子装进去（不联网，几秒）；
 *  3. 轮子跟当前 Python 不匹配（DSH 升级换了小版本）→ 清空重装，pip 会自己挑对得上的 cffi；
 *  4. 离线装不上 → 退回联网 pip；仍不行把原因说清楚。
 * 同一个进程里只会装一次，多份 PDF 并发导入共用同一个 Promise。
 */
export function ensurePdfDeps() {
  if (!pdfDepsJob) {
    pdfDepsJob = provisionPdfDeps().catch((error) => {
      pdfDepsJob = null
      throw error
    })
  }
  return pdfDepsJob
}

async function provisionPdfDeps() {
  const python = await resolvePython()
  if (await pdfDepsCurrent(python)) return
  const wipe = async () => {
    await rm(PY_LIB, { recursive: true, force: true }).catch(() => {})
    await mkdir(PY_LIB, { recursive: true })
  }
  const install = async (extra) => {
    await wipe()
    await exec(
      python,
      ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '-q', '--upgrade', '--target', PY_LIB, ...extra, ...PDF_WHEELS],
      { windowsHide: true, timeout: 240000, env: pythonEnv(), maxBuffer: 8 * 1024 * 1024 },
    )
  }
  let reason = ''
  if (existsSync(WHEEL_DIR)) {
    try {
      await install(['--no-index', '--find-links', WHEEL_DIR])
      if (await pdfImportsOk(python)) {
        await markPdfDepsReady()
        return
      }
    } catch (error) {
      reason = firstLine(error)
    }
  }
  try {
    await install([])
    if (await pdfImportsOk(python)) {
      await markPdfDepsReady()
      return
    }
  } catch (error) {
    reason = reason || firstLine(error)
  }
  throw new Error(
    'PDF 解析组件（pypdf + cryptography）没装上' +
      (reason ? '：' + reason : '') +
      '。可以运行 node tools/setup-python.mjs 手动安装（离线轮子已随插件提供）。',
  )
}

function firstLine(error) {
  const text = String(error?.stderr || error?.message || error || '')
  return text.split('\n').map((line) => line.trim()).filter(Boolean).pop() || ''
}

/**
 * 解析器落盘的图按「页码 → 图号」排。
 * readdir 给的是文件名字典序，`page10` 会排到 `page2` 前面——图库顺序和图 1..4 的编号都会歪。
 */
function naturalImageOrder(a, b) {
  const key = (name) => {
    const page = /(?:page|slide)(\d+)/i.exec(name)
    const index = /(?:Im|Image)(\d+)/i.exec(name)
    return [page ? Number(page[1]) : 0, index ? Number(index[1]) : 0, name]
  }
  const left = key(a)
  const right = key(b)
  return left[0] - right[0] || left[1] - right[1] || left[2].localeCompare(right[2])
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
  if (!ffmpeg) throw new Error(FFMPEG_MISSING)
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
 * （`.bmp` 解析器能复制但模型看不了；视频 `.mp4/.mov/.webm` 暂缓：抽帧实现还留着，见下方 VIDEO_EXTS。）
 */
export const MATERIAL_EXTS = ['.md', '.markdown', '.txt', '.docx', '.doc', '.pptx', '.ppt', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif']
export const MATERIAL_ACCEPT = MATERIAL_EXTS.join(',')
export const MATERIAL_LABEL = 'md / txt / Word / PPT / PDF / 图片（png jpg webp gif）'
/** 下一版再接的格式：不进白名单，但界面要明确说「暂不支持」，别让用户以为是格式坏了。 */
export const VIDEO_EXTS = ['.mp4', '.mov', '.webm']
export const VIDEO_UNSUPPORTED = '视频（mp4 / mov / webm）暂不支持，下个版本再做。'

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

  // 视频暂不支持：VIDEO_EXTS 没进白名单，宿主入口会先拦下来（这里走不到）。
  // 实现留着——下次要接回来，把 VIDEO_EXTS 合并进 MATERIAL_EXTS 就行。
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
  // PDF 的两个依赖不是 DSH 标配，交给插件自己备（首次导入自动装，装完跟运行时解耦）
  if (ext === '.pdf') await ensurePdfDeps()

  const python = await resolvePython()
  const tmp = await mkdtemp(join(assetDir, '.tmp-'))
  let target = file
  try {
    if (ext === '.doc' || ext === '.ppt') {
      await assertOffice(ext)
      const converted = join(tmp, base + (ext === '.doc' ? '.docx' : '.pptx'))
      await convertWithPowerShell(ext === '.doc' ? 'word' : 'powerpoint', file, converted)
      target = converted
    }
    const imgDir = join(tmp, 'img')
    await mkdir(imgDir, { recursive: true })
    const { stdout } = await exec(python, [PY_SCRIPT, target, imgDir], { windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024, env: pythonEnv() })
    let payload = null
    try {
      payload = JSON.parse(stdout)
    } catch {
      throw new Error('解析器没有返回 JSON')
    }
    if (payload.error) throw new Error(payload.error)

    const images = []
    // **只复制解析器留下的图**（它已经过滤掉水印/背景/重复图，并按页码排好序）。
    // 以前是 readdir 全量复制：过滤等于白做，顺序也变成文件名字典序（page10 跑到 page2 前面）。
    const listed = Array.isArray(payload.images)
      ? payload.images.map((image) => basename(String(image.name || image.path || ''))).filter(Boolean)
      : []
    const files = listed.length
      ? listed
      : (existsSync(imgDir) ? await readdir(imgDir) : []).sort(naturalImageOrder)
    for (const file2 of files) {
      const from = join(imgDir, file2)
      if (!existsSync(from)) continue
      const to = join(assetDir, `m${stamp}-${file2}`)
      await copyFile(from, to)
      images.push({ abs: to, rel: 'assets/' + basename(to), mime: mimeOfExt(extname(file2)) })
    }
    const limited = withStats(
      payload.text || '',
      (payload.pages ? payload.pages + ' 页' : '') +
        (images.length ? ' · ' + images.length + ' 张图' : '') +
        (Number(payload.imagesSkipped) ? ' · 过滤 ' + payload.imagesSkipped + ' 张背景图' : ''),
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
    env: pythonEnv(),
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
