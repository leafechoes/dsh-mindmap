#!/usr/bin/env node
/**
 * 材料解析的 Python 依赖：检查 / 安装 / 修复。
 *
 * 平时不需要手动跑——第一次导入 PDF 时，宿主会自己用 tools/pyruntime/wheels 里的离线轮子
 * 把 pypdf + cryptography 装进 <插件>/data/pylib（换机器、DSH 升级运行时都会自动补）。
 * 这个脚本是给人排查用的：看装在哪、没网时手动装、装坏了强制重装。
 *
 *   node tools/setup-python.mjs           检查，缺了就用离线轮子装
 *   node tools/setup-python.mjs --check   只检查，不装
 *   node tools/setup-python.mjs --force   清空 data/pylib 重装
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LIB = join(ROOT, 'data', 'pylib')
const WHEELS = join(ROOT, 'tools', 'pyruntime', 'wheels')
const DEPS_FILE = join(LIB, '.deps-rev')
const PDF_WHEELS = ['pypdf==7.3.1', 'cryptography==51.0.1']
const DEPS_REV = PDF_WHEELS.join(' ')

const args = new Set(process.argv.slice(2))
const checkOnly = args.has('--check')
const force = args.has('--force')

const PY_CANDIDATES = [
  process.env.DSH_PYTHON,
  join(homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
  'python',
  'python3',
].filter(Boolean)

const env = {
  ...process.env,
  PYTHONIOENCODING: 'utf-8',
  PYTHONUTF8: '1',
  PYTHONPATH: [LIB, process.env.PYTHONPATH].filter(Boolean).join(delimiter),
}

async function run(file, argv) {
  return exec(file, argv, { windowsHide: true, timeout: 240000, env, maxBuffer: 8 * 1024 * 1024 })
}

async function findPython() {
  let fallback = null
  for (const candidate of PY_CANDIDATES) {
    try {
      const { stdout } = await run(candidate, ['-c', 'import sys;print(sys.version.split()[0])'])
      const version = String(stdout || '').trim()
      fallback = fallback || { path: candidate, version }
      await run(candidate, ['-c', 'import docx, pptx'])
      return { path: candidate, version, office: true }
    } catch {
      /* 换下一个 */
    }
  }
  if (fallback) return { ...fallback, office: false }
  return null
}

async function importOk(python) {
  try {
    await run(python, ['-c', 'import pypdf, cryptography'])
    return true
  } catch {
    return false
  }
}

async function revOk() {
  try {
    return (await readFile(DEPS_FILE, 'utf8')).trim() === DEPS_REV
  } catch {
    return false
  }
}

async function install(python, extra) {
  await rm(LIB, { recursive: true, force: true }).catch(() => {})
  await mkdir(LIB, { recursive: true })
  await run(python, [
    '-m',
    'pip',
    'install',
    '--disable-pip-version-check',
    '--no-input',
    '-q',
    '--upgrade',
    '--target',
    LIB,
    ...extra,
    ...PDF_WHEELS,
  ])
}

async function main() {
  console.log('插件目录：' + ROOT)
  const found = await findPython()
  if (!found) {
    console.log('✗ 没找到能用的 Python（需要 python-docx / python-pptx，DSH 运行时自带）。')
    process.exitCode = 1
    return
  }
  console.log('Python：' + found.path + '（' + found.version + '）')
  if (!found.office) {
    console.log('! 这个 Python 里没有 python-docx / python-pptx：.docx/.pptx 会导不进来，DSH 运行时可能不完整。')
  }

  const ok = (await importOk(found.path)) && (await revOk())
  if (ok && !force) {
    console.log('✓ PDF 解析依赖已就位：' + LIB)
    return
  }
  if (checkOnly) {
    console.log('✗ PDF 解析依赖没装好（pypdf / cryptography）。去掉 --check 就会自动安装。')
    process.exitCode = 1
    return
  }

  if (force) console.log('· 按 --force 清空重装')
  let lastError = null
  if (existsSync(WHEELS)) {
    try {
      console.log('· 用离线轮子安装（' + WHEELS + '）')
      await install(found.path, ['--no-index', '--find-links', WHEELS])
      if (await importOk(found.path)) {
        await writeFile(DEPS_FILE, DEPS_REV + '\n', 'utf8')
        console.log('✓ 装好了：' + LIB)
        return
      }
    } catch (error) {
      lastError = error
      console.log('· 离线轮子装不上：' + String(error?.stderr || error?.message || error).trim().split('\n').pop())
    }
  }
  try {
    console.log('· 改为联网安装（需要能访问 PyPI）')
    await install(found.path, [])
    if (await importOk(found.path)) {
      await writeFile(DEPS_FILE, DEPS_REV + '\n', 'utf8')
      console.log('✓ 装好了：' + LIB)
      return
    }
  } catch (error) {
    lastError = lastError || error
  }
  console.log('✗ 安装失败' + (lastError ? '：' + String(lastError?.stderr || lastError?.message || lastError).trim().split('\n').pop() : ''))
  process.exitCode = 1
}

await main()
