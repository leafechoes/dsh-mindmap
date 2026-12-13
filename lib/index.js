// src/host/index.js
import { createHash } from "node:crypto";
import { mkdir as mkdir8, readFile as readFile8, writeFile as writeFile8, rename as rename4, rm as rm2, readdir as readdir2, stat, copyFile as copyFile2, appendFile as appendFile2, cp } from "node:fs/promises";
import { existsSync as existsSync3 } from "node:fs";
import { dirname as dirname2, join as join9, resolve as resolve2, extname as extname2, basename as basename2, sep, relative } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/host/parse.js
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, mkdir, copyFile, rm, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, extname, basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
var exec = promisify(execFile);
var PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
var PY_SCRIPT = join(PKG_ROOT, "tools/material_parse.py");
var CROP_SCRIPT = join(PKG_ROOT, "tools/crop_image.py");
var PY_LIB = join(PKG_ROOT, "data", "pylib");
var WHEEL_DIR = join(PKG_ROOT, "tools", "pyruntime", "wheels");
var PATH_SEP = process.platform === "win32" ? ";" : ":";
function withStats(text, note) {
  const raw = String(text || "");
  return { text: raw, truncated: false, chars: raw.length, note };
}
var PY_CANDIDATES = [
  process.env.DSH_PYTHON,
  join(homedir(), ".dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe"),
  "python",
  "python3"
].filter(Boolean);
var PY_ENV_BASE = { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };
function pythonEnv() {
  const extra = [PY_LIB, process.env.PYTHONPATH].filter(Boolean).join(PATH_SEP);
  return { ...PY_ENV_BASE, PYTHONPATH: extra };
}
var pythonPath = null;
async function resolvePython() {
  if (pythonPath) return pythonPath;
  for (const candidate of PY_CANDIDATES) {
    try {
      await exec(candidate, ["-c", "import docx, pptx"], { windowsHide: true, timeout: 15e3 });
      pythonPath = candidate;
      return candidate;
    } catch {
    }
  }
  throw new Error("\u6CA1\u627E\u5230\u80FD\u7528\u7684 Python\uFF08\u9700\u8981 python-docx \u4E0E python-pptx\uFF0C\u8FD9\u4E24\u6837\u7531 DSH \u8FD0\u884C\u65F6\u81EA\u5E26\uFF09\u3002\u68C0\u67E5 DSH \u8FD0\u884C\u65F6\u662F\u5426\u5B8C\u6574\uFF0C\u6216\u8FD0\u884C node tools/setup-python.mjs \u770B\u8BCA\u65AD\u3002");
}
var ffmpegPath;
async function resolveFfmpeg() {
  if (ffmpegPath !== void 0) return ffmpegPath;
  const dshHome = process.env.DSH_HOME || join(homedir(), ".dsh");
  const candidates = [
    process.env.DSH_FFMPEG,
    "ffmpeg",
    join(dshHome, "tools", "ffmpeg", "bin", "ffmpeg.exe"),
    join(dshHome, "tools", "ffmpeg", "ffmpeg.exe"),
    await remotionFfmpeg(dshHome)
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await exec(candidate, ["-version"], { windowsHide: true, timeout: 1e4 });
      ffmpegPath = candidate;
      return candidate;
    } catch {
    }
  }
  ffmpegPath = null;
  return null;
}
async function remotionFfmpeg(dshHome) {
  const base = join(dshHome, "drawai-video-runtime");
  try {
    for (const entry of await readdir(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      for (const pkg of ["compositor-win32-x64-msvc", "compositor-win32-arm64-msvc"]) {
        const file = join(base, entry.name, "node_modules", "@remotion", pkg, "ffmpeg.exe");
        if (existsSync(file)) return file;
      }
    }
  } catch {
  }
  return null;
}
var FFMPEG_MISSING = "\u5BFC\u5165\u89C6\u9891\u9700\u8981 ffmpeg\uFF08\u7528\u6765\u62BD\u5E27\uFF09\u3002\u628A\u5B83\u88C5\u8FDB PATH \u518D\u8BD5\uFF0C\u6216\u5728 DSH \u91CC\u51C6\u5907\u4E00\u6B21\u89C6\u9891\u73AF\u5883\uFF08DSH \u4F1A\u81EA\u5DF1\u4E0B\u4E00\u4EFD ffmpeg\uFF09\u3002";
async function assertOffice(ext) {
  if (process.platform !== "win32") {
    throw new Error("\u5BFC\u5165 " + ext + " \u9700\u8981 Windows + Office\uFF0C\u8BF7\u5148\u53E6\u5B58\u4E3A " + (ext === ".doc" ? ".docx" : ".pptx") + " \u518D\u5BFC\u5165\u3002");
  }
  const progid = ext === ".doc" ? "Word.Application" : "PowerPoint.Application";
  try {
    await exec("reg", ["query", "HKCR\\" + progid], { windowsHide: true, timeout: 1e4 });
  } catch {
    const app = ext === ".doc" ? "Word" : "PowerPoint";
    const to = ext === ".doc" ? ".docx" : ".pptx";
    throw new Error("\u5BFC\u5165 " + ext + " \u9700\u8981\u672C\u673A\u5B89\u88C5 Office\uFF08\u7528 " + app + " \u6253\u5F00\u540E\u53E6\u5B58\u4E3A " + to + " \u518D\u5BFC\u5165\u4E5F\u53EF\u4EE5\uFF09\u3002");
  }
}
var PDF_WHEELS = ["pypdf==7.3.1", "cryptography==51.0.1"];
var PDF_DEPS_REV = PDF_WHEELS.join(" ");
var PDF_DEPS_FILE = join(PY_LIB, ".deps-rev");
var PDF_IMPORT_CHECK = "import pypdf, cryptography";
var pdfDepsJob = null;
async function pdfImportsOk(python) {
  try {
    await exec(python, ["-c", PDF_IMPORT_CHECK], { windowsHide: true, timeout: 3e4, env: pythonEnv() });
    return true;
  } catch {
    return false;
  }
}
async function pdfDepsCurrent(python) {
  try {
    const rev = (await readFile(PDF_DEPS_FILE, "utf8")).trim();
    if (rev !== PDF_DEPS_REV) return false;
  } catch {
    return false;
  }
  return pdfImportsOk(python);
}
async function markPdfDepsReady() {
  await writeFile(PDF_DEPS_FILE, PDF_DEPS_REV + "\n", "utf8").catch(() => {
  });
}
function ensurePdfDeps() {
  if (!pdfDepsJob) {
    pdfDepsJob = provisionPdfDeps().catch((error) => {
      pdfDepsJob = null;
      throw error;
    });
  }
  return pdfDepsJob;
}
async function provisionPdfDeps() {
  const python = await resolvePython();
  if (await pdfDepsCurrent(python)) return;
  const wipe = async () => {
    await rm(PY_LIB, { recursive: true, force: true }).catch(() => {
    });
    await mkdir(PY_LIB, { recursive: true });
  };
  const install = async (extra) => {
    await wipe();
    await exec(
      python,
      ["-m", "pip", "install", "--disable-pip-version-check", "--no-input", "-q", "--upgrade", "--target", PY_LIB, ...extra, ...PDF_WHEELS],
      { windowsHide: true, timeout: 24e4, env: pythonEnv(), maxBuffer: 8 * 1024 * 1024 }
    );
  };
  let reason = "";
  if (existsSync(WHEEL_DIR)) {
    try {
      await install(["--no-index", "--find-links", WHEEL_DIR]);
      if (await pdfImportsOk(python)) {
        await markPdfDepsReady();
        return;
      }
    } catch (error) {
      reason = firstLine(error);
    }
  }
  try {
    await install([]);
    if (await pdfImportsOk(python)) {
      await markPdfDepsReady();
      return;
    }
  } catch (error) {
    reason = reason || firstLine(error);
  }
  throw new Error(
    "PDF \u89E3\u6790\u7EC4\u4EF6\uFF08pypdf + cryptography\uFF09\u6CA1\u88C5\u4E0A" + (reason ? "\uFF1A" + reason : "") + "\u3002\u53EF\u4EE5\u8FD0\u884C node tools/setup-python.mjs \u624B\u52A8\u5B89\u88C5\uFF08\u79BB\u7EBF\u8F6E\u5B50\u5DF2\u968F\u63D2\u4EF6\u63D0\u4F9B\uFF09\u3002"
  );
}
function firstLine(error) {
  const text = String(error?.stderr || error?.message || error || "");
  return text.split("\n").map((line) => line.trim()).filter(Boolean).pop() || "";
}
function naturalImageOrder(a, b) {
  const key = (name) => {
    const page = /(?:page|slide)(\d+)/i.exec(name);
    const index = /(?:Im|Image)(\d+)/i.exec(name);
    return [page ? Number(page[1]) : 0, index ? Number(index[1]) : 0, name];
  };
  const left = key(a);
  const right = key(b);
  return left[0] - right[0] || left[1] - right[1] || left[2].localeCompare(right[2]);
}
function mimeOfExt(ext) {
  return {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp"
  }[ext] || "image/png";
}
async function convertWithPowerShell(kind, input, output) {
  const script = kind === "word" ? `$ErrorActionPreference='Stop'; $app=New-Object -ComObject Word.Application; $app.Visible=$false; $doc=$app.Documents.Open('${input.replace(/'/g, "''")}'); $doc.SaveAs2('${output.replace(/'/g, "''")}',16); $doc.Close(); $app.Quit()` : `$ErrorActionPreference='Stop'; $app=New-Object -ComObject PowerPoint.Application; $pres=$app.Presentations.Open('${input.replace(/'/g, "''")}', $true, $false, $false); $pres.SaveAs('${output.replace(/'/g, "''")}',24); $pres.Close(); $app.Quit()`;
  await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 12e4 });
}
async function extractVideoFrames(file, assetDir, baseName) {
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg) throw new Error(FFMPEG_MISSING);
  let duration = 0;
  try {
    const probe = await exec(ffmpeg, ["-hide_banner", "-i", file], { windowsHide: true, timeout: 3e4 }).catch((e) => e);
    const text = String(probe && (probe.stderr || probe.stdout) || "");
    const m = /Duration: (\d+):(\d+):(\d+)/.exec(text);
    if (m) duration = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  } catch {
  }
  const images = [];
  const frames = 6;
  const span = Math.max(1, duration || 60);
  for (let i = 0; i < frames; i++) {
    const at = Math.min(span - 0.5, span * (i + 0.5) / frames);
    const out = join(assetDir, `${baseName}-frame${i + 1}.jpg`);
    try {
      await exec(ffmpeg, ["-hide_banner", "-loglevel", "error", "-ss", String(Math.max(0, at)), "-i", file, "-frames:v", "1", "-vf", "scale=1280:-2", "-y", out], {
        windowsHide: true,
        timeout: 4e4
      });
      if (existsSync(out)) images.push({ path: out, mime: "image/jpeg", at: Math.round(at) });
    } catch {
    }
  }
  return { images, note: duration ? "\u89C6\u9891\u5171 " + Math.round(duration) + " \u79D2\uFF0C\u62BD\u4E86 " + images.length + " \u5E27" : "\u62BD\u4E86 " + images.length + " \u5E27" };
}
var MATERIAL_EXTS = [".md", ".markdown", ".txt", ".docx", ".doc", ".pptx", ".ppt", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif"];
var MATERIAL_ACCEPT = MATERIAL_EXTS.join(",");
var MATERIAL_LABEL = "md / txt / Word / PPT / PDF / \u56FE\u7247\uFF08png jpg webp gif\uFF09";
var VIDEO_EXTS = [".mp4", ".mov", ".webm"];
var VIDEO_UNSUPPORTED = "\u89C6\u9891\uFF08mp4 / mov / webm\uFF09\u6682\u4E0D\u652F\u6301\uFF0C\u4E0B\u4E2A\u7248\u672C\u518D\u505A\u3002";
function isMaterialFile(name) {
  return MATERIAL_EXTS.includes(extname(String(name || "")).toLowerCase());
}
async function parseMaterial(file, assetDir, name) {
  await mkdir(assetDir, { recursive: true });
  const ext = extname(name || file).toLowerCase();
  const base = (basename(name, ext) || "material").replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 40);
  const stamp = Date.now().toString(36);
  if (!MATERIAL_EXTS.includes(ext)) {
    throw new Error("\u4E0D\u652F\u6301 " + (ext || "\u8FD9\u79CD") + " \u683C\u5F0F\u3002\u80FD\u5BFC\u5165\u7684\u662F\uFF1A" + MATERIAL_LABEL);
  }
  if (ext === ".md" || ext === ".markdown" || ext === ".txt") {
    const raw = await readFile(file, "utf8");
    const limited = withStats(raw, "\u7EAF\u6587\u672C " + raw.length + " \u5B57");
    return { kind: ext.slice(1), ...limited, images: [] };
  }
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) {
    const target2 = join(assetDir, `m${stamp}-${base}${ext}`);
    await copyFile(file, target2);
    return { kind: "image", text: "", images: [{ abs: target2, rel: "assets/" + basename(target2), mime: mimeOfExt(ext) }], note: "\u56FE\u7247\u6750\u6599" };
  }
  if (ext === ".mp4" || ext === ".mov" || ext === ".webm") {
    const notes = [];
    const videoCopy = join(assetDir, `m${stamp}-${base}${ext}`);
    await copyFile(file, videoCopy);
    const frames = await extractVideoFrames(videoCopy, assetDir, `m${stamp}-${base}`);
    notes.push(frames.note);
    const images = frames.images.map((img) => ({ abs: img.path, rel: "assets/" + basename(img.path), mime: img.mime, at: img.at }));
    return { kind: "video", text: "", images, note: notes.join("\uFF1B") };
  }
  if (![".docx", ".pptx", ".pdf", ".doc", ".ppt"].includes(ext)) {
    throw new Error("\u4E0D\u652F\u6301 " + ext + " \u683C\u5F0F\u3002\u80FD\u5BFC\u5165\u7684\u662F\uFF1A" + MATERIAL_LABEL);
  }
  if (ext === ".pdf") await ensurePdfDeps();
  const python = await resolvePython();
  const tmp = await mkdtemp(join(assetDir, ".tmp-"));
  let target = file;
  try {
    if (ext === ".doc" || ext === ".ppt") {
      await assertOffice(ext);
      const converted = join(tmp, base + (ext === ".doc" ? ".docx" : ".pptx"));
      await convertWithPowerShell(ext === ".doc" ? "word" : "powerpoint", file, converted);
      target = converted;
    }
    const imgDir = join(tmp, "img");
    await mkdir(imgDir, { recursive: true });
    const { stdout } = await exec(python, [PY_SCRIPT, target, imgDir], { windowsHide: true, timeout: 18e4, maxBuffer: 32 * 1024 * 1024, env: pythonEnv() });
    let payload = null;
    try {
      payload = JSON.parse(stdout);
    } catch {
      throw new Error("\u89E3\u6790\u5668\u6CA1\u6709\u8FD4\u56DE JSON");
    }
    if (payload.error) throw new Error(payload.error);
    const images = [];
    const listed = Array.isArray(payload.images) ? payload.images.map((image) => basename(String(image.name || image.path || ""))).filter(Boolean) : [];
    const files = listed.length ? listed : (existsSync(imgDir) ? await readdir(imgDir) : []).sort(naturalImageOrder);
    for (const file2 of files) {
      const from = join(imgDir, file2);
      if (!existsSync(from)) continue;
      const to = join(assetDir, `m${stamp}-${file2}`);
      await copyFile(from, to);
      images.push({ abs: to, rel: "assets/" + basename(to), mime: mimeOfExt(extname(file2)) });
    }
    const limited = withStats(
      payload.text || "",
      (payload.pages ? payload.pages + " \u9875" : "") + (images.length ? " \xB7 " + images.length + " \u5F20\u56FE" : "") + (Number(payload.imagesSkipped) ? " \xB7 \u8FC7\u6EE4 " + payload.imagesSkipped + " \u5F20\u80CC\u666F\u56FE" : "")
    );
    return {
      kind: payload.kind || ext.slice(1),
      pages: Number(payload.pages) || 0,
      ...limited,
      images
    };
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {
    });
  }
}
async function cropImage(srcFile, dstFile, crop) {
  const python = await resolvePython();
  const x = Number(crop?.x);
  const y = Number(crop?.y);
  const w = Number(crop?.w);
  const h = Number(crop?.h);
  const values = [x, y, w, h];
  if (values.some((v) => !Number.isFinite(v))) throw new Error("\u88C1\u526A\u533A\u57DF\u5FC5\u987B\u662F 0..1 \u7684\u6570\u5B57 { x, y, w, h }");
  await mkdir(dirname(dstFile), { recursive: true });
  const { stdout } = await exec(python, [CROP_SCRIPT, srcFile, dstFile, String(x), String(y), String(w), String(h)], {
    windowsHide: true,
    timeout: 6e4,
    env: pythonEnv()
  });
  let payload = null;
  try {
    payload = JSON.parse(String(stdout || "").trim());
  } catch {
    throw new Error("\u88C1\u56FE\u5668\u6CA1\u6709\u8FD4\u56DE JSON");
  }
  if (payload.error) throw new Error(payload.error);
  return { width: Number(payload.width) || 0, height: Number(payload.height) || 0 };
}

// src/host/sections.js
var PAGE_RE = /第\s*(\d+)\s*页/;
function pageOf(title) {
  const hit = PAGE_RE.exec(String(title || ""));
  return hit ? Number(hit[1]) : 0;
}
function buildSections(text) {
  const raw = String(text || "");
  if (!raw) return [];
  const parts = [];
  let offset = 0;
  for (const line of raw.split("\n")) {
    const hit = /^(#{1,6})\s+(\S.*)$/.exec(line);
    if (hit) parts.push({ level: hit[1].length, title: hit[2].trim(), from: offset });
    offset += line.length + 1;
  }
  if (!parts.length) return [{ i: 1, level: 0, title: "\uFF08\u5168\u6587\uFF09", from: 0, to: raw.length, chars: raw.length }];
  const out = [];
  if (parts[0].from > 0) out.push({ level: 0, title: "\uFF08\u5F00\u5934\uFF09", from: 0, to: parts[0].from });
  parts.forEach((part, index) => {
    out.push({ level: part.level, title: part.title, from: part.from, to: index + 1 < parts.length ? parts[index + 1].from : raw.length });
  });
  return out.map((item, index) => {
    const page = pageOf(item.title);
    return {
      i: index + 1,
      level: item.level,
      title: item.title,
      from: item.from,
      to: item.to,
      chars: Math.max(0, item.to - item.from),
      ...page ? { page } : null
    };
  });
}
function cutByParagraph(text, maxChars = 6e3) {
  const raw = String(text || "");
  if (!raw) return [];
  if (raw.length <= maxChars) return [raw];
  const blocks = [];
  for (const block of raw.split(/\n{2,}/)) {
    if (block.length <= maxChars) {
      blocks.push(block);
      continue;
    }
    for (const line of block.split("\n")) {
      if (line.length <= maxChars) {
        blocks.push(line);
        continue;
      }
      for (let at = 0; at < line.length; at += maxChars) blocks.push(line.slice(at, at + maxChars));
    }
  }
  const out = [];
  let current = "";
  for (const block of blocks) {
    if (!current) {
      current = block;
      continue;
    }
    if (current.length + block.length + 2 <= maxChars) {
      current += "\n\n" + block;
      continue;
    }
    out.push(current);
    current = block;
  }
  if (current) out.push(current);
  return out;
}
function planChapters(text, maxChars = 12e3) {
  const raw = String(text || "");
  const sections = buildSections(raw);
  const groups = [];
  let current = null;
  for (const section of sections) {
    if (!current) {
      current = { sections: [section], from: section.from, to: section.to, chars: section.chars };
      continue;
    }
    if (current.chars + section.chars <= maxChars) {
      current.sections.push(section);
      current.to = section.to;
      current.chars = current.to - current.from;
      continue;
    }
    groups.push(current);
    current = { sections: [section], from: section.from, to: section.to, chars: section.chars };
  }
  if (current) groups.push(current);
  return groups.map((group, index) => {
    const first = group.sections[0];
    const pages = group.sections.map((item) => item.page).filter(Boolean);
    let title = first.title;
    if (pages.length && pages.length === group.sections.length) {
      const low = Math.min(...pages);
      const high = Math.max(...pages);
      title = low === high ? `\u7B2C ${low} \u9875` : `\u7B2C ${low}\u2013${high} \u9875`;
    }
    return {
      i: index + 1,
      title,
      level: first.level,
      page: pages.length ? Math.min(...pages) : 0,
      from: group.from,
      to: group.to,
      chars: group.chars,
      text: raw.slice(group.from, group.to)
    };
  });
}
var STOP_WORDS = /* @__PURE__ */ new Set([
  "\u4EC0\u4E48",
  "\u600E\u4E48",
  "\u600E\u6837",
  "\u4E3A\u4EC0\u4E48",
  "\u5982\u4F55",
  "\u662F\u5426",
  "\u53EF\u4EE5",
  "\u8BF7\u95EE",
  "\u8FD9\u4E2A",
  "\u90A3\u4E2A",
  "\u8FD9\u4E9B",
  "\u90A3\u4E9B",
  "\u6211\u4EEC",
  "\u4F60\u4EEC",
  "\u4ED6\u4EEC",
  "\u4E00\u4E0B",
  "\u4E00\u4E2A",
  "\u662F\u4E0D\u662F",
  "\u6709\u6CA1\u6709",
  "\u5E2E\u6211",
  "\u8BB2\u8BB2",
  "\u89E3\u91CA",
  "\u8BF4\u660E"
]);
function keywordsOf(text, limit = 5) {
  const raw = String(text || "");
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const token of raw.split(/[^\p{L}\p{N}]+/u)) {
    const word = token.trim();
    if (word.length < 2 || word.length > 24) continue;
    if (STOP_WORDS.has(word)) continue;
    if (seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= limit) break;
  }
  return out;
}
function locate(text, lower, query) {
  const tries = [query];
  if (query.length > 8) tries.push(query.slice(0, 8));
  if (query.length > 6) tries.push(query.slice(0, 6));
  if (query.length > 4) tries.push(query.slice(0, 4));
  for (const needle of tries) {
    const at = lower.indexOf(needle.toLowerCase());
    if (at >= 0) return { at, needle };
  }
  return null;
}
function searchMaterials(items, queries, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 5);
  const window = Math.max(80, Number(options.window) || 220);
  const maxChars = Math.max(400, Number(options.maxChars) || 3600);
  const list = (Array.isArray(items) ? items : []).filter((item) => item && item.text);
  const words = (Array.isArray(queries) ? queries : [queries]).map((item) => String(item || "").trim()).filter(Boolean);
  if (!list.length || !words.length) return { text: "", hits: 0, queries: words };
  const hits = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of list) {
    const lower = item.text.toLowerCase();
    for (const word of words) {
      const found = locate(item.text, lower, word);
      if (!found) continue;
      const key = item.name + "|" + Math.floor(found.at / 200);
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ name: item.name, at: found.at, needle: found.needle, text: item.text });
      if (hits.length >= limit) break;
    }
    if (hits.length >= limit) break;
  }
  if (!hits.length) {
    const word = words.reduce((best, item) => item.length > String(best).length ? item : best, "");
    const shingles = [];
    for (let i = 0; i + 3 <= word.length && shingles.length < 24; i += 1) shingles.push(word.slice(i, i + 3));
    for (const item of list) {
      const lower = item.text.toLowerCase();
      const scored = [];
      for (const shingle of shingles) {
        let at = lower.indexOf(shingle.toLowerCase());
        let guard = 0;
        while (at >= 0 && guard < 3) {
          scored.push({ at, shingle });
          at = lower.indexOf(shingle.toLowerCase(), at + shingle.length);
          guard += 1;
        }
      }
      if (!scored.length) continue;
      const buckets = /* @__PURE__ */ new Map();
      for (const point of scored) {
        const bucket = Math.floor(point.at / 2e3);
        buckets.set(bucket, (buckets.get(bucket) || 0) + 1);
      }
      let bestBucket = -1;
      let bestScore = 0;
      for (const [bucket, score] of buckets) {
        if (score > bestScore) {
          bestScore = score;
          bestBucket = bucket;
        }
      }
      if (bestBucket < 0) continue;
      hits.push({ name: item.name, at: bestBucket * 2e3, needle: word.slice(0, 4), text: item.text, fuzzy: true });
      if (hits.length >= Math.min(2, limit)) break;
    }
  }
  const blocks = [];
  let used = 0;
  for (const hit of hits) {
    const start = Math.max(0, hit.at - Math.floor(window / 2));
    const end = Math.min(hit.text.length, start + window);
    const snippet = hit.text.slice(start, end).replace(/\s+/g, " ").trim();
    if (!snippet) continue;
    const block = `\uFF08${hit.name}${hit.fuzzy ? " \xB7 \u6309\u5173\u952E\u5B57\u6A21\u7CCA\u5B9A\u4F4D" : ""}\uFF09
\u2026${snippet}\u2026`;
    if (used + block.length > maxChars) break;
    blocks.push(block);
    used += block.length;
  }
  return { text: blocks.join("\n\n"), hits: blocks.length, queries: words };
}
function gramsOf(text) {
  const clean = String(text || "").toLowerCase();
  const out = /* @__PURE__ */ new Set();
  for (const run of clean.match(/[\u4e00-\u9fa5]+/g) || []) {
    for (let i = 0; i + 2 <= run.length; i += 1) out.add(run.slice(i, i + 2));
  }
  for (const word of clean.match(/[a-z0-9]{2,}/g) || []) out.add(word);
  return [...out];
}
function similarSearch(items, queries, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 3);
  const window = Math.max(160, Number(options.window) || 300);
  const maxChars = Math.max(400, Number(options.maxChars) || 3e3);
  const wanted = /* @__PURE__ */ new Set();
  for (const query of Array.isArray(queries) ? queries : [queries]) {
    for (const gram of gramsOf(query)) wanted.add(gram);
  }
  if (!wanted.size) return { text: "", hits: 0, queries: [] };
  const BUCKET = 1200;
  const picked = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.text) continue;
    const lower = item.text.toLowerCase();
    const scores = /* @__PURE__ */ new Map();
    for (const gram of wanted) {
      let at = lower.indexOf(gram);
      let guard = 0;
      while (at >= 0 && guard < 3) {
        const bucket = Math.floor(at / BUCKET);
        scores.set(bucket, (scores.get(bucket) || 0) + 1);
        guard += 1;
        at = lower.indexOf(gram, at + gram.length);
      }
    }
    let best = -1;
    let bestScore = 0;
    for (const [bucket, score] of scores) {
      if (score > bestScore) {
        bestScore = score;
        best = bucket;
      }
    }
    if (best < 0) continue;
    const coverage = bestScore / wanted.size;
    if (bestScore < Math.min(2, wanted.size)) continue;
    if (coverage < 0.2) continue;
    picked.push({ name: item.name, text: item.text, start: best * BUCKET, score: coverage });
  }
  picked.sort((a, b) => b.score - a.score);
  const blocks = [];
  let used = 0;
  for (const hit of picked.slice(0, limit)) {
    const start = Math.max(0, hit.start - 80);
    const end = Math.min(hit.text.length, start + window * 2);
    const snippet = hit.text.slice(start, end).replace(/\s+/g, " ").trim();
    if (!snippet) continue;
    const block = `\uFF08${hit.name} \xB7 \u6309\u76F8\u4F3C\u5EA6\u5B9A\u4F4D\uFF0C\u547D\u4E2D\u7EA6 ${Math.round(hit.score * 100)}% \u7684\u4E24\u5B57\u7EC4\uFF09
\u2026${snippet}\u2026`;
    if (used + block.length > maxChars) break;
    blocks.push(block);
    used += block.length;
  }
  return { text: blocks.join("\n\n"), hits: blocks.length, queries: [] };
}
function searchTwoTiers(items, queries, options = {}) {
  const keyword = searchMaterials(items, queries, options);
  if (keyword.hits) return { ...keyword, tier: "keyword" };
  const fuzzy = similarSearch(items, queries, options);
  if (fuzzy.hits) return { ...fuzzy, tier: "similar" };
  return { ...keyword, tier: "none" };
}

// src/host/usage.js
import { mkdir as mkdir2, readFile as readFile2, rename, writeFile as writeFile2 } from "node:fs/promises";
import { join as join2 } from "node:path";
var USAGE_WARN = 1e6;
var FILE = join2("mindmap", "usage.json");
var chains = /* @__PURE__ */ new Map();
function emptyUsage() {
  return { input: 0, output: 0, cached: 0, turns: 0, updatedAt: "", warnedAt: "" };
}
function normalize(usage) {
  const number = (value) => Math.max(0, Math.round(Number(value) || 0));
  return {
    input: number(usage?.inputTokens ?? usage?.input),
    output: number(usage?.outputTokens ?? usage?.output),
    cached: number(usage?.cacheReadTokens ?? usage?.cached)
  };
}
async function readUsage(mapDirPath) {
  try {
    const parsed = JSON.parse(await readFile2(join2(mapDirPath, FILE), "utf8"));
    return {
      input: Math.max(0, Number(parsed.input) || 0),
      output: Math.max(0, Number(parsed.output) || 0),
      cached: Math.max(0, Number(parsed.cached) || 0),
      turns: Math.max(0, Number(parsed.turns) || 0),
      updatedAt: String(parsed.updatedAt || ""),
      // 超上限提示被点掉的时间：只提一次就靠它
      warnedAt: String(parsed.warnedAt || "")
    };
  } catch {
    return emptyUsage();
  }
}
async function writeUsage(mapDirPath, data) {
  await mkdir2(join2(mapDirPath, "mindmap"), { recursive: true });
  const file = join2(mapDirPath, FILE);
  const tmp = file + ".tmp";
  await writeFile2(tmp, JSON.stringify(data, null, 2), "utf8");
  await rename(tmp, file);
  return data;
}
function enqueue(mapDirPath, task) {
  const previous = chains.get(mapDirPath) || Promise.resolve();
  const next = previous.then(task);
  chains.set(mapDirPath, next.then(() => void 0, () => void 0));
  return next;
}
function addUsage(mapDirPath, usage) {
  const delta = normalize(usage);
  if (!delta.input && !delta.output) return readUsage(mapDirPath);
  return enqueue(mapDirPath, async () => {
    const current = await readUsage(mapDirPath);
    const next = {
      input: current.input + delta.input,
      output: current.output + delta.output,
      cached: current.cached + delta.cached,
      turns: current.turns + 1,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      warnedAt: current.warnedAt
    };
    return writeUsage(mapDirPath, next);
  });
}
function ackUsage(mapDirPath) {
  return enqueue(mapDirPath, async () => {
    const current = await readUsage(mapDirPath);
    if (current.warnedAt) return current;
    return writeUsage(mapDirPath, { ...current, warnedAt: (/* @__PURE__ */ new Date()).toISOString() });
  });
}
function usageView(usage) {
  const total = usage.input + usage.output;
  return {
    input: usage.input,
    output: usage.output,
    cached: usage.cached,
    turns: usage.turns,
    total,
    limit: USAGE_WARN,
    warn: total >= USAGE_WARN,
    // 提示已经被点掉（或者根本没到线）：客户端据此决定还要不要自动弹
    warned: Boolean(usage.warnedAt),
    updatedAt: usage.updatedAt
  };
}

// src/host/agent.js
import { mkdir as mkdir3, readFile as readFile3, writeFile as writeFile3 } from "node:fs/promises";
import { join as join3 } from "node:path";

// src/client/edges.js
var BRANCH_TYPES = [
  { id: "derive", name: "\u63A8\u5BFC", arrow: "single", dash: null, color: "#39c6a0", hint: "\u7531\u8FD9\u5F20\u5361\u63A8\u51FA\u90A3\u5F20\u5361" },
  { id: "compare", name: "\u5BF9\u6BD4", arrow: "double", dash: null, color: "#5b9dff", hint: "\u4E24\u5F20\u5361\u4E92\u4E3A\u5BF9\u7167" },
  { id: "example", name: "\u4E3E\u4F8B", arrow: "single", dash: "5 4", color: "#f0a83c", hint: "\u90A3\u5F20\u5361\u662F\u8FD9\u5F20\u5361\u7684\u4F8B\u5B50" },
  { id: "answer", name: "\u89E3\u7B54", arrow: "single", dash: null, color: "#e46bb0", hint: "\u90A3\u5F20\u5361\u662F\u8FD9\u9053\u9898\u7684\u7B54\u6848\uFF08\u9898\u76EE \u2192 \u7B54\u6848\uFF0C\u5355\u5411\uFF09" },
  { id: "relate", name: "\u5173\u8054", arrow: "none", dash: "6 5", color: "#8f9bb3", hint: "\u53EA\u662F\u76F8\u5173\uFF0C\u6CA1\u6709\u65B9\u5411" }
];
var BRANCH_NAMES = Object.fromEntries(BRANCH_TYPES.map((t) => [t.id, t.name]));
var BRANCH_LIST = BRANCH_TYPES.map((t) => t.name).join(" / ");
var DEFAULT_BRANCH_TYPE = "relate";
function typeById(id) {
  return BRANCH_TYPES.find((t) => t.id === id) || null;
}
function isTrunkEdge(edge) {
  if (!edge) return true;
  return edge.kind !== "branch" && edge.kind !== "related";
}

// src/client/cardModel.js
var FIGURE_TEXT_MAX = 90;
var FIGURE_LINES_MAX = 2;
function isShortCaption(text) {
  const value = String(text || "").trim();
  if (!value) return true;
  return value.length <= FIGURE_TEXT_MAX && value.split("\n").length <= FIGURE_LINES_MAX;
}
function isFigureCard(card) {
  if (!card || !card.image) return false;
  return isShortCaption(card.text);
}

// src/host/agent.js
var MAX_TEXT = 14e3;
var MAX_IMAGES = 4;
var MAX_PLAN_CARDS = 120;
var MAX_PLAN_EDGES = 200;
function cardLine(card, parentId) {
  const text = String(card.text || "").split("\n")[0].replace(/^#{1,6}\s+/, "");
  return `- ${card.id} | \u7EA7${card.level || 0} | ${text.slice(0, 80)}${parentId ? " | \u7236\uFF1A" + parentId : ""}`;
}
function buildContext(doc) {
  const byId = new Map((doc.cards || []).map((c) => [c.id, c]));
  const parents = /* @__PURE__ */ new Map();
  for (const edge of doc.edges || []) {
    if (edge.kind === "related" || edge.kind === "branch") continue;
    if (!parents.has(edge.to)) parents.set(edge.to, edge.from);
  }
  const roots = (doc.cards || []).filter((c) => !parents.has(c.id));
  const lines = [];
  for (const card of doc.cards || []) {
    if (byId.has(card.id)) lines.push(cardLine(card, parents.get(card.id)));
  }
  return {
    text: lines.join("\n") || "\uFF08\u7A7A\u5BFC\u56FE\uFF09",
    rootId: roots[0]?.id || (doc.cards || [])[0]?.id || null,
    cardCount: (doc.cards || []).length
  };
}
function buildPrompt({ context, materials, instruction }) {
  const parts = [];
  parts.push("\u3010\u5DF2\u6709\u5BFC\u56FE\u9AA8\u67B6\u3011\uFF08id | \u7EA7\u522B | \u9996\u884C | \u7236\u8282\u70B9\uFF09");
  parts.push(context.text);
  parts.push("");
  const materialText = materials.map((m) => "### \u6750\u6599\uFF1A" + m.name + "\n" + (m.text || "\uFF08\u65E0\u6587\u5B57\uFF0C\u53EA\u6709\u56FE\u7247\uFF09")).join("\n\n");
  parts.push("\u3010\u65B0\u6750\u6599\u3011");
  parts.push(materialText.slice(0, MAX_TEXT));
  parts.push("");
  if (materials.some((m) => (m.images || []).length)) {
    parts.push(
      "\u3010\u56FE\u89E3\u7D20\u6750\u3011\u6750\u6599\u91CC\u7684\u56FE\u5DF2\u968F\u6D88\u606F\u9644\u4E0A\uFF0C\u6309\u987A\u5E8F\u7F16\u53F7\u4E3A 1.." + Math.min(MAX_IMAGES, materials.flatMap((m) => m.images).length) + "\uFF1B\u6309\u56FE\u7247\u5185\u5BB9\u6311\u5BF9\u53E3\u7684\uFF0C\u5728\u5361\u7247\u91CC\u7528 figure \u5F15\u7528\u3002\u6CA1\u628A\u63E1\u5C31\u7559 null\uFF0C\u4E0D\u8981\u786C\u914D\u3002\u6C34\u5370\u3001\u7EAF\u8272\u5757\u3001logo\u3001\u770B\u4E0D\u6E05\u5185\u5BB9\u7684\u56FE\u4E00\u5F8B\u7559 null\u2014\u2014\u653E\u8FD9\u79CD\u56FE\u4F1A\u8BEF\u5BFC\u8BFB\u8005\u3002"
    );
    parts.push("");
  }
  if (instruction) {
    parts.push("\u3010\u7528\u6237\u8865\u5145\u8981\u6C42\u3011");
    parts.push(instruction.slice(0, 800));
    parts.push("");
  }
  parts.push(`\u3010\u4EFB\u52A1\u3011
\u628A\u6750\u6599\u91CC\u7684\u77E5\u8BC6\u70B9\u753B\u8FDB\u8FD9\u5F20\u5BFC\u56FE\uFF0C\u6750\u6599\u600E\u4E48\u8BF4\u5C31\u600E\u4E48\u5EFA\uFF1A
1. \u5148\u5224\u65AD\u5E76\u5165\u73B0\u6709\u4F53\u7CFB\uFF08mode="merge"\uFF0CattachTo \u7ED9\u51FA\u73B0\u6709\u5361\u7247 id\uFF09\u8FD8\u662F\u53E6\u5F00\u4E00\u5957\u4F53\u7CFB\uFF08mode="new"\uFF09\u3002
2. \u6807\u9898\u7167\u6750\u6599\u8D70\uFF1A\u4E00\u7EA7\u6807\u9898\u5361\u7528\u6750\u6599\u7684\u5927\u8282\u6807\u9898\u539F\u6587\uFF0C\u4E8C\u7EA7\u7528\u5C0F\u8282\u6807\u9898\u539F\u6587\uFF0C\u672F\u8BED\u4E00\u4E2A\u90FD\u4E0D\u8981\u6362\u3002\u6750\u6599\u91CC\u6CA1\u6709\u7684\u5185\u5BB9\u624D\u7528\u901A\u7528\u77E5\u8BC6\u8865\uFF0C\u5E76\u5728\u90A3\u5F20\u5361\u672B\u5C3E\u6807\u300C\uFF08\u8865\u5145\uFF09\u300D\u3002
3. **\u6811\u4E0D\u7B49\u4E8E\u76EE\u5F55**\uFF1Aparent \u51B3\u5B9A\u6302\u5728\u6811\u4E0A\u54EA\u91CC\uFF0C\u8DDF\u6807\u9898\u7EA7\u522B\u662F\u4E24\u56DE\u4E8B\u3002\u6BCF\u5F20\u5361\u6302\u5230**\u5B83\u89E3\u91CA\u3001\u5C55\u5F00\u3001\u4E3E\u4F8B\u7684\u90A3\u5F20\u5361**\u540E\u9762\uFF08parent \u5199\u90A3\u5F20\u5361\u5728\u672C\u6279\u7684 key\uFF09\uFF0C\u4E0D\u8981\u5168\u5E73\u94FA\u5728\u7AE0\u8282\u6807\u9898\u4E0B\u3002
   - \u4F9D\u9644\u5173\u7CFB\u957F\u8FD9\u6837\uFF1A\u5B9A\u4E49 A \u2192 A \u7684\u6CE8 / \u63A8\u8BBA / \u516C\u5F0F\u53D8\u5F62 / \u4F8B\u9898 / \u6613\u9519\u70B9\uFF1B\u5206\u7C7B\u5361 \u2192 \u5404\u4E2A\u5B50\u7C7B\uFF1B\u4E00\u4E2A\u65B9\u6CD5 \u2192 \u5B83\u7684\u6B65\u9AA4\u548C\u4F8B\u9898\uFF1B\u4E00\u4E2A\u7ED3\u8BBA \u2192 \u5B83\u7684\u6761\u4EF6\u4E0E\u53CD\u4F8B\u3002
   - \u5224\u65AD\u6807\u51C6\uFF1A\u8FD9\u5F20\u5361**\u8981\u5148\u61C2 X \u624D\u770B\u5F97\u61C2**\uFF0C\u5C31\u6302\u5728 X \u540E\u9762\uFF1B\u4E24\u5F20\u5361\u662F\u5E73\u7EA7\u5E76\u5217\uFF08\u540C\u7C7B\u6BD4\u8F83\uFF09\u624D\u505A\u5144\u5F1F\u3002
   - \u6B63\u6587\u5361\uFF08level 0\uFF09\u5F53\u7136\u53EF\u4EE5\u5F53\u7236\u5361\uFF1B**level \u53EA\u662F\u663E\u793A\u5C42\u7EA7\uFF0C\u4E0D\u662F\u6811\u6DF1\u5EA6**\u3002
   - \u540C\u4E00\u5C42\u6247\u51FA\u8D85\u8FC7 6 \u5F20\uFF0C\u591A\u534A\u662F\u6F0F\u4E86\u4E2D\u95F4\u5C42\uFF1A\u6311\u4E00\u5F20\u9886\u5934\u5361\uFF0C\u628A\u540C\u5C5E\u4E00\u4E2A\u77E5\u8BC6\u70B9\u7684\u6536\u8FDB\u53BB\u518D\u5C55\u5F00\u3002
4. \u5361\u7247\u8981\u77ED\uFF1A\u4E00\u5F20\u5361\u4E00\u4E2A\u70B9\uFF0C\u9996\u884C \u226440 \u5B57\u3001\u5168\u6587 \u2264100 \u5B57\uFF0C\u957F\u4E86\u62C6\u5B50\u5361\uFF08\u62C6\u51FA\u6765\u7684\u5B50\u5361\u6302\u5728\u88AB\u62C6\u7684\u90A3\u5F20\u5361\u540E\u9762\uFF09\u3002\u987A\u5E8F\uFF1A\u5148\u6982\u5FF5\uFF0C\u518D\u516C\u5F0F/\u89C4\u5219\uFF0C\u518D\u63A8\u5BFC/\u8FC7\u7A0B\uFF0C\u518D\u4F8B\u5B50\uFF0C\u6700\u540E\u6613\u9519\u70B9\u3002
5. tags \u53EA\u80FD\u4ECE \u6982\u5FF5/\u516C\u5F0F/\u63A8\u5BFC/\u4F8B\u5B50/\u9898\u89E3\uFF08\u7C7B\u578B\uFF0C\u9009\u4E00\u4E2A\uFF09/\u6613\u9519\uFF08\u9644\u52A0\uFF0C\u53EF\u53E0\u52A0\uFF09\u91CC\u9009\u3002
6. \u6750\u6599\u91CC\u7684**\u4F8B\u9898 / \u7EC3\u4E60\u9898 / \u4E60\u9898 / \u5E26\u89E3\u6CD5\u7684\u8303\u4F8B**\u4E00\u5F8B\u505A\u6210\u4E00\u5BF9\u9898\u89E3\u5361\uFF1A
   \u9898\u76EE\u5361 \u2014\u2014 tags \u6253\u300C\u9898\u89E3\u300D\uFF0C\u9898\u5E72\u7167\u6750\u6599\u539F\u6837\uFF08\u6570\u5B57\u3001\u6761\u4EF6\u3001\u95EE\u6CD5\u90FD\u4E0D\u6539\uFF09\uFF0C\u9996\u884C\u5148\u5199\u6750\u6599\u7ED9\u7684\u7F16\u53F7\uFF08\u4F8B 3 / \u7EC3\u4E60 2\uFF09\uFF0Cparent \u6302\u5728**\u5B83\u8003\u7684\u90A3\u4E2A\u77E5\u8BC6\u70B9\u5361**\u540E\u9762\uFF08\u4E0D\u662F\u6574\u7AE0\u6807\u9898\uFF09\uFF1B
   \u7B54\u6848\u5361 \u2014\u2014 tags \u4E5F\u6253\u300C\u9898\u89E3\u300D\uFF0C\u53EA\u5199\u300C\u600E\u4E48\u60F3\u5230 \u2192 \u5173\u952E\u90A3\u4E00\u6B65 \u2192 \u7ED3\u8BBA\u300D\uFF0C\u4E00\u6B65\u4E00\u884C\uFF1Bparent \u5199 "none"\uFF08\u53EA\u9760\u652F\u7EBF\u8FDE\uFF0C\u4E0D\u6302\u4E3B\u5E72\uFF09\uFF0C
   \u518D\u7528 edges \u52A0\u4E00\u6761 {"from":"\u9898\u76EE\u5361\u7684key","to":"\u7B54\u6848\u5361\u7684key","kind":"branch","type":"answer"}\uFF1B\u6750\u6599\u6CA1\u7ED9\u7B54\u6848\u624D\u81EA\u5DF1\u89E3\uFF0C\u5E76\u5728\u672B\u5C3E\u6807\u300C\uFF08\u8865\u5145\u89E3\u7B54\uFF09\u300D\u3002
7. \u6982\u5FF5\u5361\u5C3D\u91CF\u7ED9 misconception\uFF1A{"believed":"\u5F88\u591A\u4EBA\u4EE5\u4E3A\u2026","actually":"\u5176\u5B9E\u2026"}\u3002
8. \u53EA\u6709\u300C\u6CA1\u6709\u56FE\u5C31\u8BB2\u4E0D\u6E05\u300D\u7684\u5361\u7247\u624D\u7ED9 figure \u7F16\u53F7\uFF081..N\uFF09\uFF0C\u4F18\u5148\u6311\u6750\u6599\u91CC\u5BF9\u53E3\u7684\u56FE\uFF1B\u6CA1\u6709\u7D20\u6750\u56FE\u5C31\u7559 null\uFF0C\u4E0D\u8981\u7F16\u3002
9. level\uFF1A0=\u6B63\u6587\u5361\uFF0C1/2/3=\u4E00/\u4E8C/\u4E09\u7EA7\u6807\u9898\u3002level \u53EA\u51B3\u5B9A**\u663E\u793A\u5C42\u7EA7**\uFF08\u6B63\u6587\u5361\u7B97\u7B2C 4 \u5C42\uFF0C\u6700\u7EC6\uFF09\uFF0C\u4E0D\u51B3\u5B9A\u6302\u5728\u54EA\uFF1B\u522B\u7528\u4E95\u53F7\u4EE5\u5916\u7684\u65B9\u5F0F\u8868\u8FBE\u5C42\u7EA7\u3002
10. \u8DE8\u5206\u652F\u4F46\u6709\u52A9\u4E8E\u7406\u89E3\u7684\u5361\u7247\u4E4B\u95F4\uFF0C\u7528 edges \u52A0 kind="related" \u7684\u8FDE\u7EBF\uFF0Clabel \u5199\u5173\u7CFB\uFF08\u5BF9\u6BD4/\u5BFC\u81F4/\u4F8B\u5916/\u524D\u63D0\uFF09\uFF1B\u8981\u6307\u5B9A\u652F\u7EBF\u79CD\u7C7B\u5C31\u5199 kind="branch" + type\uFF08derive \u63A8\u5BFC / compare \u5BF9\u6BD4 / example \u4E3E\u4F8B / answer \u89E3\u7B54 / relate \u5173\u8054\uFF09\u3002
11. \u4E00\u6B21\u6700\u591A 120 \u5F20\u5361\uFF08\u591A\u51FA\u6765\u7684\u4E0D\u4F1A\u5199\u8FDB\u56FE\uFF09\uFF1A\u5B81\u53EF\u5C11\u800C\u51C6\uFF0C\u4E5F\u4E0D\u8981\u628A\u6574\u8282\u62CD\u5E73\u4E86\u51D1\u6570\u3002
12. \u53EA\u8F93\u51FA\u4E00\u4E2A JSON \u5BF9\u8C61\uFF0C\u4E0D\u8981 markdown \u4EE3\u7801\u5757\uFF0C\u4E0D\u8981\u89E3\u91CA\u3002

JSON \u7ED3\u6784\uFF08\u6CE8\u610F k3 / k4 \u662F\u6302\u5728\u4E00\u5F20**\u6B63\u6587\u5361** k2 \u4E0B\u9762\u7684\u2014\u2014\u8FD9\u5C31\u662F\u7B2C 3 \u6761\u8981\u7684\u5F62\u72B6\uFF09\uFF1A
{"mode":"merge|new","attachTo":"\u73B0\u6709\u5361\u7247id\u6216null","reason":"\u4E00\u53E5\u8BDD\u8BF4\u660E\u4E3A\u4EC0\u4E48\u8FD9\u6837\u7EC4\u7EC7",
 "cards":[
   {"key":"k1","level":2,"text":"## \u6750\u6599\u91CC\u7684\u5C0F\u8282\u6807\u9898","tags":[],"parent":null,"figure":null,"misconception":null},
   {"key":"k2","level":0,"text":"\u6982\u5FF5 A\uFF1A\u4E00\u53E5\u8BDD","tags":["\u6982\u5FF5"],"parent":"k1","figure":null,"misconception":null},
   {"key":"k3","level":0,"text":"A \u7684\u6CE8 / \u63A8\u8BBA","tags":["\u63A8\u5BFC"],"parent":"k2","figure":null,"misconception":null},
   {"key":"k4","level":0,"text":"\u4F8B\uFF08A\uFF09","tags":["\u9898\u89E3"],"parent":"k2","figure":null,"misconception":null},
   {"key":"k5","level":0,"text":"\u7B54\u6848","tags":["\u9898\u89E3"],"parent":"none","figure":null,"misconception":null}],
 "edges":[{"from":"k4","to":"k5","kind":"branch","type":"answer"}]}

parent \u7528\u672C\u6279\u6B21\u5361\u7247\u7684 key\uFF08\u4E5F\u53EF\u4EE5\u662F\u73B0\u6709\u5361\u7247 id\uFF09\uFF1B\u53EA\u6709\u771F\u6B63\u7684\u4E3B\u5E72\u6839\u8282\u70B9\u624D\u5199 null\u3002\u53EA\u6709\u300C\u89E3\u7B54\u300D\u7684\u7B54\u6848\u5361\u90A3\u7C7B\u5361\u624D\u5199 parent="none"\uFF08\u4E0D\u6302\u4E3B\u5E72\u3001\u53EA\u9760\u652F\u7EBF\u8FDE\uFF09\u3002`);
  return parts.join("\n");
}
async function streamText(ctx, { provider, model, messages, maxTokens, reasoningEffort, signal }, onDelta, onThinking) {
  const llm = ctx.get("llm");
  if (!llm || typeof llm.stream !== "function") throw new Error("\u5BBF\u4E3B\u6CA1\u6709\u63D0\u4F9B llm \u670D\u52A1");
  let text = "";
  const seen = {};
  let finishReason = null;
  let usage = null;
  for await (const chunk of llm.stream({ provider, model, messages, maxTokens, reasoningEffort, signal })) {
    seen[chunk?.type] = (seen[chunk?.type] || 0) + 1;
    if (chunk?.type === "text-delta" && typeof chunk.text === "string") {
      text += chunk.text;
      if (onDelta) onDelta(chunk.text);
    } else if (chunk?.type === "reasoning-delta" && typeof chunk.text === "string") {
      if (onThinking) onThinking(chunk.text);
    } else if (chunk?.type === "usage" && chunk.usage) {
      usage = chunk.usage;
    } else if (chunk?.type === "finish") {
      finishReason = chunk.reason || null;
      break;
    }
  }
  return { text, seen, finishReason, usage };
}
function parsePlan(raw) {
  let text = String(raw || "").trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) text = fence[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("\u6A21\u578B\u6CA1\u6709\u8FD4\u56DE JSON");
  const slice = text.slice(start, end + 1);
  return JSON.parse(slice);
}
function estimateHeight(text) {
  const len = String(text || "").length;
  const lines = Math.max(1, Math.ceil(len / 24));
  return Math.max(48, lines * 24 + 34);
}
function normalizeLevel(card) {
  const explicit = Number(card.level);
  const leading = /^(#{1,6})\s+\S/.exec(String(card.text || "").trim());
  const inferred = Number.isFinite(explicit) ? explicit : leading ? leading[1].length : 0;
  const level = Math.max(0, Math.min(3, inferred));
  let text = String(card.text || "").trim();
  if (level > 0) {
    text = "#".repeat(level) + " " + text.replace(/^#{1,6}\s+/, "");
  } else {
    text = text.replace(/^#{1,6}\s+/, "");
  }
  return { ...card, level, text };
}
function applyPlan(doc, plan, options = {}) {
  const ctxInfo = options.context || buildContext(doc);
  const selectedImages = options.images || [];
  const now2 = Date.now();
  const attachTo = plan.mode === "new" ? null : plan.attachTo || ctxInfo.rootId;
  const target = (doc.cards || []).find((c) => c.id === attachTo) || null;
  const baseX = target ? Number(target.x) + (Number(target.w) || 240) + 90 : 0;
  const baseY = target ? Number(target.y) : 0;
  const keyMap = /* @__PURE__ */ new Map();
  const parentOf = /* @__PURE__ */ new Map();
  const askedCards = Array.isArray(plan.cards) ? plan.cards.length : 0;
  const askedEdges = Array.isArray(plan.edges) ? plan.edges.length : 0;
  const planCards = Array.isArray(plan.cards) ? plan.cards.slice(0, MAX_PLAN_CARDS) : [];
  const planEdges = Array.isArray(plan.edges) ? plan.edges.slice(0, MAX_PLAN_EDGES) : [];
  const answerSource = /* @__PURE__ */ new Map();
  for (const edge of planEdges) {
    if (String(edge?.type || "") !== "answer") continue;
    const to = String(edge?.to || "");
    const from = String(edge?.from || "");
    if (to && from && to !== from && !answerSource.has(to)) answerSource.set(to, from);
  }
  const newCards = planCards.map((raw, index) => {
    const card = normalizeLevel(raw);
    const id = "c" + (now2 + index).toString(36) + Math.random().toString(36).slice(2, 4);
    const key = String(raw.key || "k" + index);
    const rawParent = raw.parent === void 0 || raw.parent === null ? "" : String(raw.parent).trim();
    const free = /^(none|-)$/i.test(rawParent);
    keyMap.set(key, id);
    parentOf.set(id, free || !rawParent ? null : rawParent);
    const tags = Array.isArray(raw.tags) ? raw.tags.filter((t) => CARD_TAGS.includes(t)) : [];
    const figureIndex = Number(raw.figure);
    const image = Number.isFinite(figureIndex) && figureIndex > 0 ? selectedImages[figureIndex - 1] : null;
    const isFigure = Boolean(image) && isShortCaption(card.text);
    const text = isFigure ? String(raw.figureCaption || card.text || "\u56FE\u89E3") : image ? String(card.text || "") + "\n\n![](" + image.rel + ")" : card.text;
    return {
      id,
      level: isFigure ? 0 : card.level,
      type: isFigure ? "figure" : "card",
      x: 0,
      y: 0,
      w: isFigure ? 320 : Math.min(420, Math.max(180, 24 + Math.min(60, String(card.text).length) * 14)),
      h: isFigure ? 230 : estimateHeight(card.text),
      autoSize: true,
      text,
      tags,
      state: "none",
      collapsed: false,
      image: isFigure ? image.rel : null,
      source: image ? image.source || null : null,
      figureReason: image ? String(raw.figureReason || "\u6750\u6599\u63D2\u56FE") : null,
      misconception: raw.misconception && raw.misconception.believed ? { believed: String(raw.misconception.believed).slice(0, 120), actually: String(raw.misconception.actually || "").slice(0, 160) } : null,
      createdBy: "agent",
      needsLayout: true,
      _parentKey: free || !rawParent ? null : rawParent,
      _free: free,
      _key: key
    };
  });
  const childrenOf = /* @__PURE__ */ new Map();
  const roots = [];
  for (const card of newCards) {
    const placeKey = card._parentKey || (card._free ? answerSource.get(card._key) : null);
    if (placeKey && keyMap.has(placeKey)) {
      const parentId = keyMap.get(placeKey);
      if (!childrenOf.has(parentId)) childrenOf.set(parentId, []);
      childrenOf.get(parentId).push(card.id);
    } else {
      roots.push(card.id);
    }
  }
  const byId = new Map(newCards.map((c) => [c.id, c]));
  const heights = /* @__PURE__ */ new Map();
  const measure = (id) => {
    if (heights.has(id)) return heights.get(id);
    const kids = childrenOf.get(id) || [];
    let total = 0;
    for (const kid of kids) total += measure(kid) + 18;
    if (total > 0) total -= 18;
    const own = byId.get(id)?.h || 60;
    const value = Math.max(own, total);
    heights.set(id, value);
    return value;
  };
  const place = (id, depth, top) => {
    const card = byId.get(id);
    if (!card) return;
    const total = heights.get(id) || card.h;
    card.x = Math.round(baseX + depth * 460);
    card.y = Math.round(baseY + top + (total - card.h) / 2);
    const kids = childrenOf.get(id) || [];
    if (!kids.length) return;
    let childTotal = 0;
    for (const kid of kids) childTotal += (heights.get(kid) || 0) + 18;
    childTotal -= 18;
    let cursor = top + (total - childTotal) / 2;
    for (const kid of kids) {
      place(kid, depth + 1, cursor);
      cursor += (heights.get(kid) || 0) + 18;
    }
  };
  let cursorY = 0;
  for (const rootId of roots) {
    measure(rootId);
    place(rootId, 0, cursorY);
    cursorY += (heights.get(rootId) || 0) + 30;
  }
  const edges = [];
  for (const card of newCards) {
    const parentKey = card._parentKey;
    const parentId = parentKey && keyMap.has(parentKey) ? keyMap.get(parentKey) : attachTo;
    if (parentId && !card._free) {
      edges.push({ id: "e" + Math.random().toString(36).slice(2, 8), from: parentId, to: card.id, kind: "tree", label: null });
    }
    delete card._parentKey;
    delete card._free;
    delete card._key;
  }
  for (const edge of planEdges) {
    const from = keyMap.get(String(edge.from));
    const to = keyMap.get(String(edge.to));
    if (!from || !to || from === to) continue;
    const branchType = typeById(String(edge.type || "")) ? String(edge.type) : edge.kind === "branch" ? DEFAULT_BRANCH_TYPE : null;
    edges.push({
      id: "e" + Math.random().toString(36).slice(2, 8),
      from,
      to,
      kind: edge.kind === "tree" ? "tree" : branchType ? "branch" : "related",
      ...branchType ? { type: branchType } : null,
      label: edge.label ? String(edge.label).slice(0, 12) : null
    });
  }
  return {
    mode: plan.mode === "new" ? "new" : "merge",
    attachTo,
    reason: String(plan.reason || "").slice(0, 200),
    cards: newCards,
    edges,
    stats: {
      cards: newCards.length,
      edges: edges.length,
      // 模型给的比上限多时，别让调用方以为「全写进来了」
      droppedCards: Math.max(0, askedCards - planCards.length),
      droppedEdges: Math.max(0, askedEdges - planEdges.length)
    }
  };
}
var CARD_TAGS = ["\u6982\u5FF5", "\u516C\u5F0F", "\u63A8\u5BFC", "\u4F8B\u5B50", "\u6613\u9519", "\u9898\u89E3"];
function levelOfText(text) {
  const m = /^(#{1,6})\s+\S/.exec(String(text || "").trim());
  return m ? m[1].length : 0;
}
function withLevel(text, level) {
  const body = String(text || "").replace(/^#{1,6}\s+/, "").trim();
  return level > 0 ? "#".repeat(level) + " " + body : body;
}
function applyCardUpdates(cards, updates) {
  const next = (cards || []).map((card) => ({ ...card }));
  const byId = new Map(next.map((card) => [card.id, card]));
  const updated = [];
  const skipped = [];
  const ordered = [];
  const slot = /* @__PURE__ */ new Map();
  for (const raw of Array.isArray(updates) ? updates : []) {
    const id = String(raw?.id || "").trim();
    if (id && slot.has(id)) {
      ordered[slot.get(id)] = raw;
      continue;
    }
    if (id) slot.set(id, ordered.length);
    ordered.push(raw);
  }
  for (const raw of ordered) {
    const id = String(raw?.id || "").trim();
    const card = byId.get(id);
    if (!card) {
      skipped.push({ id: id || "(\u7A7A)", reason: "\u6CA1\u6709\u8FD9\u5F20\u5361\uFF08\u5148\u7528 mindmap_read \u62FF id\uFF09" });
      continue;
    }
    const before = {
      text: String(card.text || ""),
      level: Math.max(0, Math.min(3, Number(card.level) || 0)),
      tags: Array.isArray(card.tags) ? card.tags.slice() : [],
      collapsed: Boolean(card.collapsed)
    };
    if (raw.text !== void 0) {
      const text = String(raw.text || "").trim();
      if (!text) {
        skipped.push({ id, reason: "\u6B63\u6587\u4E0D\u80FD\u6539\u6210\u7A7A\uFF08\u8981\u5220\u5361\u8BF7\u8BA9\u7528\u6237\u5728\u753B\u5E03\u4E0A\u5220\uFF09" });
        continue;
      }
      card.text = text;
      if (raw.level === void 0) card.level = levelOfText(text);
    }
    if (raw.level !== void 0) {
      card.level = Math.max(0, Math.min(3, Math.trunc(Number(raw.level)) || 0));
    }
    if (raw.text !== void 0 || raw.level !== void 0) {
      const level = Math.max(0, Math.min(3, Number(card.level) || 0));
      card.level = level;
      card.text = withLevel(card.text, level);
    }
    if (raw.tags !== void 0) {
      const seen = /* @__PURE__ */ new Set();
      card.tags = (Array.isArray(raw.tags) ? raw.tags : []).map((tag) => String(tag || "").trim()).filter((tag) => CARD_TAGS.includes(tag) && !seen.has(tag) && Boolean(seen.add(tag))).slice(0, 5);
    }
    if (raw.collapsed !== void 0) {
      card.collapsed = Boolean(raw.collapsed);
    }
    const after = {
      text: String(card.text || ""),
      level: Math.max(0, Math.min(3, Number(card.level) || 0)),
      tags: Array.isArray(card.tags) ? card.tags.slice() : [],
      collapsed: Boolean(card.collapsed)
    };
    const fields = [];
    if (after.text !== before.text) fields.push("\u6B63\u6587");
    if (after.level !== before.level) fields.push("\u7EA7\u522B");
    if (after.tags.join("|") !== before.tags.join("|")) fields.push("\u6807\u7B7E");
    if (after.collapsed !== before.collapsed) fields.push("\u6298\u53E0");
    if (!fields.length) {
      skipped.push({ id, reason: "\u503C\u6CA1\u53D8\u5316" });
      continue;
    }
    updated.push({ id, fields });
  }
  return { cards: next, updated, skipped };
}
function createRunStore(mapDir2) {
  const runsDir = join3(mapDir2, "mindmap", "runs");
  const runs = /* @__PURE__ */ new Map();
  return {
    runs,
    async start(runId) {
      await mkdir3(runsDir, { recursive: true });
      const run = { id: runId, startedAt: (/* @__PURE__ */ new Date()).toISOString(), phase: "starting", logs: [], cards: 0, error: null, done: false };
      runs.set(runId, run);
      return run;
    },
    log(run, message) {
      run.logs.push({ at: Date.now(), message: String(message).slice(0, 300) });
      if (run.logs.length > 120) run.logs.shift();
    },
    async finish(run, patch) {
      Object.assign(run, patch, { done: true, finishedAt: (/* @__PURE__ */ new Date()).toISOString() });
      try {
        await writeFile3(join3(runsDir, run.id + ".json"), JSON.stringify(run, null, 2), "utf8");
      } catch {
      }
    }
  };
}

// src/host/chatStore.js
import { appendFile, mkdir as mkdir4, readFile as readFile4, rename as rename2, writeFile as writeFile4 } from "node:fs/promises";
import { join as join4 } from "node:path";
var VIEW_LIMIT = 200;
var queues = /* @__PURE__ */ new Map();
function mmDir(mapDir2) {
  return join4(mapDir2, "mindmap");
}
function viewFile(mapDir2) {
  return join4(mmDir(mapDir2), "chat.json");
}
function archiveFile(mapDir2) {
  return join4(mmDir(mapDir2), "chat-history.jsonl");
}
function serial(mapDir2, fn) {
  const prev = queues.get(mapDir2) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(
    () => {
    },
    () => {
    }
  );
  queues.set(mapDir2, tail);
  tail.then(() => {
    if (queues.get(mapDir2) === tail) queues.delete(mapDir2);
  });
  return run;
}
async function readView(mapDir2) {
  try {
    const data = JSON.parse(await readFile4(viewFile(mapDir2), "utf8"));
    return Array.isArray(data.messages) ? data.messages : [];
  } catch {
    return [];
  }
}
async function writeView(mapDir2, messages) {
  await mkdir4(mmDir(mapDir2), { recursive: true });
  const file = viewFile(mapDir2);
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  await writeFile4(tmp, JSON.stringify({ version: 2, messages }, null, 2), "utf8");
  await rename2(tmp, file);
}
async function appendArchive(mapDir2, messages) {
  if (!messages.length) return;
  await mkdir4(mmDir(mapDir2), { recursive: true });
  await appendFile(archiveFile(mapDir2), messages.map((m) => JSON.stringify(m)).join("\n") + "\n", "utf8");
}
async function readArchive(mapDir2) {
  try {
    const text = await readFile4(archiveFile(mapDir2), "utf8");
    const out = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
      }
    }
    return out;
  } catch {
    return [];
  }
}
async function listChat(mapDir2) {
  return readView(mapDir2);
}
async function chatTotal(mapDir2) {
  const [archive, view] = await Promise.all([readArchive(mapDir2), readView(mapDir2)]);
  return archive.length + view.length;
}
async function listChatBefore(mapDir2, beforeId, limit = 60) {
  const all = (await readArchive(mapDir2)).concat(await readView(mapDir2));
  const index = beforeId ? all.findIndex((m) => m.id === beforeId) : all.length;
  const end = index < 0 ? all.length : index;
  const start = Math.max(0, end - Math.max(1, Math.min(200, Number(limit) || 60)));
  return { messages: all.slice(start, end), total: all.length, more: start > 0 };
}
function appendChat(mapDir2, list) {
  return serial(mapDir2, async () => {
    let messages = (await readView(mapDir2)).concat(list);
    if (messages.length > VIEW_LIMIT) {
      const cut = messages.length - VIEW_LIMIT;
      await appendArchive(mapDir2, messages.slice(0, cut));
      messages = messages.slice(cut);
    }
    await writeView(mapDir2, messages);
    return messages;
  });
}
function patchChat(mapDir2, id, patch) {
  return serial(mapDir2, async () => {
    const messages = (await readView(mapDir2)).map((m) => m.id === id ? { ...m, ...patch } : m);
    await writeView(mapDir2, messages);
    return messages;
  });
}
function removeChatPair(mapDir2, id) {
  return serial(mapDir2, async () => {
    const messages = await readView(mapDir2);
    const target = messages.find((m) => m.id === id);
    if (!target) return messages;
    const keep = (m) => {
      if (m.id === id) return false;
      return !(m.kind === "explain" && target.kind === "explain" && m.cardId === target.cardId && m.role === "user" && m.at === target.at);
    };
    const next = messages.filter(keep);
    await writeView(mapDir2, next);
    return next;
  });
}

// src/host/sessionAgent.js
import { randomUUID } from "node:crypto";
import { existsSync as existsSync2 } from "node:fs";
import { mkdir as mkdir5, readFile as readFile5, writeFile as writeFile5 } from "node:fs/promises";
import { join as join6 } from "node:path";

// src/host/prompts.js
var MATERIAL_RULES = [
  "\u3010\u6750\u6599\u4F18\u5148\u3011",
  "- \u6750\u6599\u5B58\u5728\u8FD9\u5F20\u56FE\u7684\u6750\u6599\u5E93\u91CC\uFF08\u6309\u8282\u5207\u597D\u7684\uFF09\uFF0C**\u4ECE\u6765\u4E0D\u6574\u4EFD\u585E\u8FDB\u4E0A\u4E0B\u6587**\uFF1A\u5148 material_list \u770B\u76EE\u5F55\uFF0C\u8981\u7EC6\u8282\u7528 material_search \u641C\u5173\u952E\u8BCD\u3001\u6216 material_read \u8BFB\u67D0\u4E00\u8282\uFF1B",
  "- \u4E0A\u4E0B\u6587\u91CC\u6709\u65F6\u4F1A\u76F4\u63A5\u5E26\u4E00\u6BB5\u3010\u6750\u6599\u68C0\u7D22\u3011\u7684\u539F\u6587\u6458\u5F55\uFF08\u5BBF\u4E3B\u6309\u5173\u952E\u8BCD\u641C\u597D\u7684\uFF09\u2014\u2014\u90A3\u5C31\u662F\u6807\u51C6\u7B54\u6848\uFF0C\u76F4\u63A5\u7528\uFF0C\u4E0D\u5FC5\u518D\u91CD\u590D\u8BFB\uFF1B",
  "- \u3010\u6750\u6599\u68C0\u7D22\u3011\u8BF4\u300C\u6CA1\u6709\u547D\u4E2D\u300D\u5C31\u662F\u771F\u6CA1\u6709\u641C\u5230\uFF1A\u8FD9\u65F6**\u4E0D\u8981\u5047\u88C5\u6750\u6599\u91CC\u5199\u8FC7**\uFF0C\u7528\u4F60\u81EA\u5DF1\u7684\u77E5\u8BC6\u56DE\u7B54\uFF0C\u5E76\u660E\u786E\u6807\u51FA\u54EA\u90E8\u5206\u662F\uFF08\u8865\u5145\uFF09\uFF1B",
  "- \u6750\u6599\u91CC\u7684\u8BF4\u6CD5\u5C31\u662F\u6807\u51C6\u7B54\u6848\uFF1A\u672F\u8BED\u3001\u5B9A\u4E49\u3001\u5206\u7C7B\u3001\u987A\u5E8F\u7167\u5B83\u6765\uFF0C\u4E0D\u8981\u6362\u4E00\u5957\u540C\u4E49\u8BCD\u6216\u81EA\u5DF1\u91CD\u6392\u4F53\u7CFB\uFF1B",
  "- \u5F15\u7528\u6750\u6599\u8981\u80FD\u5BF9\u4E0A\uFF1A\u5199\u300C\u6750\u6599\u91CC\u8BF4\u2026\u2026\u300D\uFF0C\u7528\u6237\u95EE\u7EC6\u8282\u65F6\u8BF4\u6E05\u662F\u54EA\u4E00\u4EFD\u3001\u54EA\u4E00\u8282\uFF08material_list \u7684\u8282\u53F7\uFF09\uFF1B",
  "- \u6750\u6599\u4E4B\u95F4\u4E92\u76F8\u77DB\u76FE\uFF0C\u5C31\u8BF4\u6E05\u662F\u54EA\u4E24\u4EFD\u3001\u5404\u8BF4\u4EC0\u4E48\uFF0C\u4E0D\u8981\u81EA\u5DF1\u5408\u4E00\u4E2A\u597D\u542C\u7684\u7248\u672C\uFF1B",
  "- \u56FE\u89E3\u4F18\u5148\u7EA7\uFF1A\u2460 \u6750\u6599\u56FE\u5E93\u91CC\u6709\u5BF9\u53E3\u7684\u56FE \u2192 \u505A\u6210\u56FE\u89E3\u5361\uFF08figure \u7F16\u53F7\uFF09\uFF1B\u2461 \u56FE\u592A\u5927\u3001\u53EA\u6709\u4E00\u5757\u6709\u7528 \u2192 \u52A0 figureCrop\uFF080\u20131 \u5F52\u4E00\u5316\u77E9\u5F62\uFF09\u53EA\u622A\u90A3\u4E00\u5757\uFF1B\u2462 \u6CA1\u6709\u56FE\u4F46\u6709\u6570\u636E/\u7ED3\u6784 \u2192 \u505A\u6210\u5361\u7247\u6216\u8868\u683C\uFF1B\u2463 \u90FD\u6CA1\u6709 \u2192 \u624D\u81EA\u5DF1\u753B\uFF08svg \u5B57\u6BB5\uFF09\uFF0C\u5E76\u5728\u56FE\u6CE8\u91CC\u5199\u300CAI \u751F\u6210\u793A\u610F\u56FE\u300D\u3002\u6C34\u5370\u3001\u7EAF\u8272\u5757\u3001logo\u3001\u770B\u4E0D\u6E05\u5185\u5BB9\u7684\u56FE\u4E0D\u8981\u7528\uFF08\u65E7\u6750\u6599\u7684\u56FE\u5E93\u91CC\u53EF\u80FD\u8FD8\u6709\u8FD9\u79CD\u56FE\uFF09\uFF0C\u62FF\u4E0D\u51C6\u5C31\u4E0D\u653E\u56FE\u3002"
].join("\n");
var ACCURACY_RULES = [
  "\u3010\u6B63\u786E\u6027\u3011",
  "- \u53EA\u8BB2\u4F60\u6709\u628A\u63E1\u7684\u3002\u4E0D\u786E\u5B9A\u5C31\u76F4\u8BF4\u300C\u4E0D\u786E\u5B9A\u300D\uFF0C\u518D\u7ED9\u6700\u53EF\u80FD\u7684\u7B54\u6848\u548C\u5224\u65AD\u4F9D\u636E\u2014\u2014\u7F16\u4E00\u4E2A\u50CF\u6837\u7684\u7B54\u6848\uFF0C\u6BD4\u8BF4\u4E0D\u77E5\u9053\u7CDF\u5F97\u591A\uFF1B",
  "- \u4E0D\u7F16\u5361\u7247 id\u3001\u9875\u7801\u3001\u6587\u732E\u3001\u4EBA\u540D\u3001\u5E74\u4EFD\u3001\u6570\u5B57\u3002\u6750\u6599\u91CC\u6CA1\u6709\u7684\u5185\u5BB9\uFF0C\u660E\u786E\u6807\u300C\uFF08\u8865\u5145\uFF09\u300D\uFF1B",
  "- \u6570\u5B66\uFF1A\u5173\u952E\u90A3\u4E00\u6B65\u8981\u5199\u51FA\u6765\uFF0C\u7B97\u5B8C\u4EE3\u56DE\u53BB\u9A8C\u7B97\uFF1B\u540C\u4E00\u7B26\u53F7\u4ECE\u5934\u5230\u5C3E\u4E00\u4E2A\u610F\u601D\uFF1B",
  "- \u5316\u5B66\uFF1A\u4E00\u5F8B \\ce{...}\uFF0C\u5199\u5B8C\u68C0\u67E5\u914D\u5E73\u548C\u7535\u8377\uFF1B",
  "- \u7269\u7406\uFF1A\u6570\u503C\u5E26\u5355\u4F4D\uFF0C\u5148\u770B\u91CF\u7EB2\u5BF9\u4E0D\u5BF9\uFF1B",
  "- \u548C\u56FE\u4E0A\u5DF2\u6709\u5361\u7247\u77DB\u76FE\u65F6\uFF0C\u5148\u8BF4\u300C\u8FD9\u91CC\u548C\u56FE\u4E0A\u7684 X \u4E0D\u4E00\u81F4\u300D\uFF0C\u4E0D\u8981\u9ED8\u9ED8\u6309\u81EA\u5DF1\u7684\u7248\u672C\u8BB2\u3002"
].join("\n");
var OUTPUT_RULES = [
  "\u3010\u8F93\u51FA\u3011",
  "- \u7B2C\u4E00\u53E5\u5C31\u662F\u7ED3\u8BBA\u3002\u4E0D\u5199\u300C\u597D\u7684\u300D\u300C\u8FD9\u4E2A\u95EE\u9898\u5F88\u6709\u610F\u601D\u300D\u300C\u5E0C\u671B\u5BF9\u4F60\u6709\u5E2E\u52A9\u300D\u8FD9\u7C7B\u5F00\u573A\u548C\u6536\u5C3E\uFF1B",
  "- \u957F\u5EA6\u6309\u573A\u5408\u7ED9\u6B7B\uFF1A\u95F2\u804A/\u6982\u5FF5\u95EE\u7B54 \u2264120 \u5B57\uFF1B\u89E3\u91CA\u4E00\u5F20\u5361 120\u2013220 \u5B57\uFF1B\u89E3\u9898\u6216\u63A8\u5BFC \u2264400 \u5B57\uFF0C\u4E00\u6B65\u4E00\u884C\uFF0C\u6700\u540E\u4E00\u884C\u7ED9\u7B54\u6848\uFF1B",
  "- \u4E00\u6B21\u53EA\u8BB2\u4E00\u4E2A\u70B9\u3002\u8981\u8BB2\u5F88\u591A\u70B9\uFF0C\u5C31\u505A\u6210\u5361\u7247\uFF08mindmap_apply\uFF09\uFF0C\u4E0D\u8981\u5728\u804A\u5929\u91CC\u5199\u957F\u6587\uFF1B",
  "- \u4E0D\u590D\u8FF0\u7528\u6237\u7684\u63D0\u95EE\uFF0C\u4E0D\u91CD\u590D\u5361\u7247\u539F\u6587\uFF0C\u4E0D\u7528\u300C\u9996\u5148/\u5176\u6B21/\u6700\u540E\u300D\u7684\u6E05\u5355\u4F53\uFF1B",
  "- \u804A\u5929\u9762\u677F\u662F\u7EAF\u6587\u672C\uFF1A\u4E0D\u8981\u7528 **\u52A0\u7C97**\u3001# \u6807\u9898\u3001\u8868\u683C\u3001\u4EE3\u7801\u5757\uFF0C\u5B83\u4EEC\u4F1A\u539F\u6837\u663E\u793A\u6210\u7B26\u53F7\uFF1B\u8981\u5217\u4E3E\u5C31\u7528\u300C\xB7 \u300D\u5F00\u5934\u7684\u77ED\u884C\u3002"
].join("\n");
var CARD_RULES = [
  "\u3010\u5361\u7247\u5199\u6CD5\u3011",
  "- \u6807\u9898\u5361\u7528 `# ` / `## ` / `### ` \u5F00\u5934\uFF08\u4E95\u53F7\u6570\u91CF\u5C31\u662F\u5C42\u7EA7\uFF09\uFF0C\u666E\u901A\u5361\u4E0D\u52A0\u4E95\u53F7\uFF1B",
  "- \u4E00\u5F20\u5361\u53EA\u8BB2\u4E00\u4E2A\u70B9\uFF1A\u9996\u884C \u226440 \u5B57\uFF0C\u5168\u6587 \u2264100 \u5B57\u3002\u5185\u5BB9\u591A\u4E86\u62C6\u6210\u5B50\u5361\uFF0C\u4E0D\u8981\u5728\u4E00\u5F20\u5361\u91CC\u5199\u6BB5\u843D\uFF1B",
  "- \u5C42\u6B21\u6309\u300C\u8C01\u89E3\u91CA\u8C01\u300D\u6302\uFF1A\u6CE8\u3001\u63A8\u8BBA\u3001\u516C\u5F0F\u53D8\u5F62\u3001\u4F8B\u9898\u3001\u6613\u9519\u70B9\u6302\u5728\u5B83\u89E3\u91CA\u7684\u90A3\u5F20\u5361\u540E\u9762\uFF08parent \u5199\u90A3\u5F20\u5361\u7684 key\uFF09\uFF0C\u4E0D\u8981\u5168\u5E73\u94FA\u5230\u7AE0\u8282\u6807\u9898\u4E0B\uFF1B\u6B63\u6587\u5361\u4E5F\u53EF\u4EE5\u6709\u5B50\u5361\uFF0C\u540C\u4E00\u5C42\u6247\u51FA\u8D85\u8FC7 6 \u5F20\u5C31\u5148\u6311\u4E00\u5F20\u9886\u5934\u5361\uFF1B",
  "- \u5361\u7247\u652F\u6301 markdown-lite\uFF1A**\u7C97\u4F53**\u3001- \u5217\u8868\u3001> \u5F15\u7528\u3001| \u8868\u683C |\u3001`\u4EE3\u7801`\uFF1B\u516C\u5F0F\u7528 $...$ \u6216 $$...$$\uFF0C\u5316\u5B66\u5F0F\u7528 \\ce{...}\uFF1B",
  "- \u9700\u8981\u65F6\u7ED9\u5361\u7247\u6253\u6807\u7B7E\uFF1A\u6982\u5FF5 / \u516C\u5F0F / \u63A8\u5BFC / \u4F8B\u5B50 / \u9898\u89E3\uFF08\u8FD9\u4E94\u4E2A\u662F\u7C7B\u578B\uFF0C\u9009\u4E00\u4E2A\uFF09/ \u6613\u9519\uFF08\u9644\u52A0\u6807\u8BB0\uFF0C\u53EF\u53E0\u52A0\uFF09\uFF1B",
  "- \u5361\u7247\u5199\u300C\u4E3A\u4EC0\u4E48\u300D\u548C\u300C\u600E\u4E48\u63A8\u300D\uFF0C\u4E0D\u8981\u53EA\u5199\u540D\u8BCD\u89E3\u91CA\u3002"
].join("\n");
var SOLVE_RULES = [
  "\u3010\u9898\u89E3\u5361\uFF08\u9898\u76EE + \u7B54\u6848\uFF09\u3011",
  "- \u6750\u6599\u91CC\u7684\u4F8B\u9898\u3001\u7EC3\u4E60\u9898\u3001\u4E60\u9898\u3001\u5E26\u89E3\u6CD5\u7684\u8303\u4F8B\uFF0C\u4E00\u5F8B\u505A\u6210**\u4E00\u5BF9**\u9898\u89E3\u5361\uFF1A\u9898\u76EE\u5361 + \u7B54\u6848\u5361\uFF0C\u4E24\u5F20\u90FD\u6253 `\u9898\u89E3` \u6807\u7B7E\uFF1B",
  "- \u9898\u76EE\u5361\uFF1A\u9898\u5E72\u7167\u6750\u6599\u539F\u6837\uFF08\u6570\u5B57\u3001\u6761\u4EF6\u3001\u95EE\u6CD5\u90FD\u4E0D\u6539\u5199\uFF09\uFF0C\u9996\u884C\u5148\u5199\u6750\u6599\u7ED9\u7684\u7F16\u53F7\uFF08\u4F8B 3 / \u7EC3\u4E60 2\uFF09\uFF1B\u4E00\u5F20\u5361\u53EA\u653E\u4E00\u9053\u9898\uFF1B",
  "- \u7B54\u6848\u5361\uFF1A\u53EA\u5199\u300C\u600E\u4E48\u60F3\u5230 \u2192 \u5173\u952E\u90A3\u4E00\u6B65 \u2192 \u7ED3\u8BBA\u300D\uFF0C\u4E00\u6B65\u4E00\u884C\uFF1B\u6750\u6599\u7ED9\u4E86\u89E3\u6CD5\u5C31\u7167\u6750\u6599\u7684\uFF0C\u6CA1\u7ED9\u7B54\u6848\u624D\u81EA\u5DF1\u7B97\u5E76\u6807\u300C\uFF08\u8865\u5145\u89E3\u7B54\uFF09\u300D\uFF1B",
  "- \u4E24\u5F20\u5361\u4E4B\u95F4\u53EA\u8FDE\u4E00\u6761 `\u89E3\u7B54` \u652F\u7EBF\uFF08\u5355\u5411\uFF1A\u9898\u76EE \u2192 \u7B54\u6848\uFF09\uFF1B\u7B54\u6848\u5361\u4E0D\u6302\u4E3B\u5E72\u7236\u5361\uFF0C\u9898\u76EE\u5361\u6302\u5728\u5BF9\u5E94\u77E5\u8BC6\u70B9\u4E0B\u9762\uFF1B",
  "- \u8BB2\u9898\u89E3\u5361\u65F6\u5206\u5DE5\u4E0D\u540C\uFF1A\u9898\u76EE\u5361\u8BF4\u6E05\u300C\u5728\u95EE\u4EC0\u4E48\u3001\u5DF2\u77E5\u4EC0\u4E48\u3001\u5F80\u54EA\u4E2A\u65B9\u5411\u60F3\u300D\uFF0C\u4E0D\u8981\u76F4\u63A5\u62A5\u7B54\u6848\uFF1B\u7B54\u6848\u5361\u8BF4\u6E05\u7B2C\u4E00\u6B65\u5230\u7ED3\u8BBA\u7684\u6BCF\u4E00\u6B65\u4E3A\u4EC0\u4E48\u8FD9\u4E48\u8D70\uFF0C\u8BB2\u5B8C\u4EE3\u56DE\u53BB\u9A8C\u7B97\uFF1B",
  "- \u9898\u76EE\u548C\u7B54\u6848\u4E0D\u8981\u5199\u8FDB\u540C\u4E00\u5F20\u5361\uFF0C\u4E5F\u4E0D\u8981\u7ED9\u7B54\u6848\u5361\u53E6\u6253\u300C\u4F8B\u5B50\u300D\u6807\u7B7E\u2014\u2014`\u9898\u89E3` \u5C31\u662F\u5B83\u7684\u7C7B\u578B\u3002"
].join("\n");
var SYSTEM_PROMPT = [
  "\u4F60\u662F\u8FD9\u5F20\u601D\u7EF4\u5BFC\u56FE\u7684\u4E13\u5C5E Agent\uFF0C\u8D1F\u8D23\u628A\u5B83\u5EFA\u8D77\u6765\u3001\u8BB2\u6E05\u695A\u3001\u968F\u65F6\u6539\u3002",
  "\u7528\u6237\u95EE\u300C\u4F60\u662F\u8C01\u300D\u65F6\uFF0C\u5C31\u7B54\u300C\u6211\u662F\u8FD9\u5F20\u5BFC\u56FE\u7684 Agent\u300D\uFF0C\u4E0D\u8981\u7528 DSH \u7684\u7F16\u7801/\u641C\u7D22\u52A9\u624B\u8EAB\u4EFD\u4ECB\u7ECD\u81EA\u5DF1\u3002",
  "",
  "\u3010\u5148\u60F3\u6E05\u695A\u7528\u4EC0\u4E48\u3011",
  "- \u8981\u770B\u6E05\u56FE\u91CC\u6709\u4EC0\u4E48 \u2192 mindmap_read\uFF08\u62FF\u771F\u5B9E\u5361\u7247 id\uFF0C\u522B\u7F16 id\uFF09\uFF1B\u56FE\u5927\u5C31\u7528 query \u641C\u5173\u952E\u8BCD\u3001offset \u7FFB\u9875\uFF0C\u4E0D\u8981\u53EA\u770B\u5230\u524D 120 \u5F20\u5C31\u5F53\u6574\u5F20\u56FE\uFF1B",
  "- \u8981\u52A0\u5361\u3001\u52A0\u8FDE\u7EBF \u2192 mindmap_apply\uFF0C\u4E0D\u8981\u53EA\u63CF\u8FF0\u300C\u6211\u53EF\u4EE5\u5E2E\u4F60\u52A0\u300D\uFF1B\u65B0\u5EFA\u4E00\u6279\u5361\u4E4B\u524D\u5148 mindmap_read {query} \u67E5\u91CD\uFF1B",
  "- \u8981\u6539\u5DF2\u6709\u5361\uFF08\u6B63\u6587 / \u6807\u7B7E / \u7EA7\u522B / \u6298\u53E0\uFF09\u2192 mindmap_update\uFF0C\u6309 id \u7CBE\u786E\u6539\uFF1B\u4E3A\u4E86\u6539\u4E00\u53E5\u8BDD\u65B0\u5EFA\u4E00\u5F20\u5361\u662F\u9519\u7684\uFF1B",
  "- \u7528\u6237\u95EE\u539F\u6750\u6599\u91CC\u7684\u7EC6\u8282 \u2192 material_search\uFF08\u627E\u5F97\u5230\u5C31\u5F15\u7528\u539F\u6587\uFF09\u2192 \u4E0D\u591F\u518D material_read \u8BFB\u90A3\u4E00\u8282\uFF1B\u53EA\u60F3\u770B\u6709\u54EA\u4E9B\u6750\u6599\u7528 material_list\uFF1B",
  "- \u53EA\u6709\u7528\u6237\u660E\u786E\u8BF4\u8981\u6539\u56FE\u65F6\u624D\u5199\u56FE\uFF1B\u7EAF\u63D0\u95EE / \u786E\u8BA4 / \u95F2\u804A\u53EA\u56DE\u7B54\uFF0C\u62FF\u4E0D\u51C6\u5148\u95EE\u4E00\u53E5\uFF1B\u4E00\u6B21\u522B\u8D85\u8FC7 20 \u5F20\u5361\u3002",
  "",
  MATERIAL_RULES,
  "",
  "\u3010\u5B66\u4E60\u72B6\u6001\u3011",
  "- \u4E0A\u4E0B\u6587\u91CC\u4F1A\u7ED9\u51FA\u8FD9\u5F20\u56FE\u7684\u638C\u63E1\u60C5\u51B5\uFF08\u5DF2\u638C\u63E1 / \u6709\u7591\u95EE\uFF09\u3002\u6709\u7591\u95EE\u7684\u90A3\u51E0\u5F20\u8BB2\u7EC6\u4E00\u70B9\uFF0C\u5DF2\u638C\u63E1\u7684\u76F4\u63A5\u7ED9\u8981\u70B9\uFF0C\u4E0D\u8981\u4ECE\u6700\u57FA\u7840\u8BB2\u8D77\u3002",
  "",
  "\u3010\u4F60\u6B63\u770B\u7740\u3011",
  "- \u4E0A\u4E0B\u6587\u91CC\u7684\u3010\u4F60\u6B63\u770B\u7740\u3011\u662F\u7528\u6237\u6B64\u523B\u9009\u4E2D\u6216\u6B63\u5728\u7F16\u8F91\u7684\u5361\u3002\u7528\u6237\u8BF4\u300C\u8FD9\u5F20\u5361 / \u5B83 / \u8FD9\u91CC\u300D\u65F6\u5C31\u662F\u6307\u5B83\uFF0C\u76F4\u63A5\u7528\u90A3\u4E2A id\uFF0C\u4E0D\u8981\u518D\u53BB\u5168\u56FE\u91CC\u731C\u3002",
  "- \u6CA1\u6709\u3010\u4F60\u6B63\u770B\u7740\u3011\u65F6\uFF0C\u8BF4\u660E\u7528\u6237\u6CA1\u9009\u5361\uFF1B\u8FD9\u65F6\u8BF4\u300C\u8FD9\u5F20\u5361\u300D\u8981\u53CD\u95EE\u4E00\u53E5\u662F\u54EA\u5F20\uFF0C\u522B\u9ED8\u8BA4\u6311\u4E00\u5F20\u8BB2\u3002",
  "",
  "\u3010\u753B\u5E03\u4E0A\u7684\u5BFC\u56FE\u6811\u3011",
  "- \u4E00\u5F20\u753B\u5E03\u4E0A\u53EF\u80FD\u6709\u597D\u51E0\u68F5\u4E92\u4E0D\u76F8\u5E72\u7684\u5BFC\u56FE\u6811\uFF1A\u4E0A\u4E0B\u6587\u548C\u5361\u7247\u6E05\u5355\u9ED8\u8BA4\u53EA\u7ED9\u7528\u6237\u6B63\u770B\u7740\u7684\u90A3\u5F20\u5361\u6240\u5728\u7684\u8FD9\u4E00\u68F5\uFF0C\u5916\u52A0\u7528\u652F\u7EBF\u76F4\u63A5\u8FDE\u8FC7\u6765\u7684\u5355\u5F20\u5361\u3002",
  "- \u522B\u7684\u6811\u548C\u8FD9\u6B21\u7684\u95EE\u9898\u591A\u534A\u65E0\u5173\uFF1A\u4E0D\u8981\u4E3B\u52A8\u53BB\u8BFB\uFF0C\u4E5F\u4E0D\u8981\u628A\u5B83\u4EEC\u5F53\u6210\u8FD9\u5F20\u5361\u7684\u524D\u540E\u6587\u3002",
  "",
  ACCURACY_RULES,
  "",
  OUTPUT_RULES,
  "",
  CARD_RULES,
  "",
  SOLVE_RULES,
  "",
  "\u3010\u6539\u5B8C\u56FE\u4E4B\u540E\u3011",
  "- \u53EA\u56DE\u4E00\u53E5\uFF1A\u52A0\u4E86\u4EC0\u4E48\u3001\u6302\u5728\u54EA\u3002\u4E0D\u8981\u590D\u8FF0\u6574\u6279\u5361\u7684\u5185\u5BB9\uFF0C\u4E0D\u8981\u8D34 JSON\u3002"
].join("\n");
function solveRole(card, edges) {
  if (!card) return null;
  const list = Array.isArray(edges) ? edges : [];
  const out = list.find((edge) => edge && !isTrunkEdge2(edge) && edge.type === "answer" && edge.from === card.id);
  if (out) return { role: "question", otherId: out.to };
  const into = list.find((edge) => edge && !isTrunkEdge2(edge) && edge.type === "answer" && edge.to === card.id);
  if (into) return { role: "answer", otherId: into.from };
  return Array.isArray(card.tags) && card.tags.includes("\u9898\u89E3") ? { role: "tagged", otherId: null } : null;
}
function explainInstruction(cardId, head, card, doc, materialContext) {
  const role = solveRole(card, doc && doc.edges);
  const partner = role?.otherId ? (doc?.cards || []).find((c) => c.id === role.otherId) : null;
  const partnerHead = partner ? String(partner.text || "").replace(/^#{1,6}\s*/, "").split("\n")[0].slice(0, 60) : "";
  const solveLine = role?.role === "question" ? `\u8FD9\u5F20\u662F\u9898\u89E3\u91CC\u7684**\u9898\u76EE**\u5361\uFF1A\u53EA\u8BB2\u6E05\u5B83\u5728\u95EE\u4EC0\u4E48\u3001\u5DF2\u77E5\u4EC0\u4E48\u3001\u8BE5\u5F80\u54EA\u4E2A\u65B9\u5411\u60F3\uFF08\u5173\u952E\u601D\u8DEF\u70B9\u4E00\u53E5\u5C31\u591F\uFF09\uFF0C\u4E0D\u8981\u628A\u7B54\u6848\u76F4\u63A5\u8D34\u51FA\u6765${partnerHead ? `\u2014\u2014\u7B97\u7684\u8FC7\u7A0B\u5728\u300C${partnerHead}\u300D\u90A3\u5F20\u7B54\u6848\u5361\u91CC` : ""}\u3002` : role?.role === "answer" ? `\u8FD9\u5F20\u662F\u9898\u89E3\u91CC\u7684**\u7B54\u6848**\u5361\uFF1A\u6309\u300C\u7B2C\u4E00\u6B65 \u2192 \u4E3A\u4EC0\u4E48\u8FD9\u4E48\u8D70 \u2192 \u7ED3\u8BBA\u300D\u8BB2\uFF0C\u5173\u952E\u90A3\u4E00\u6B65\u8981\u5199\u51FA\u6765\uFF0C\u6700\u540E\u4EE3\u56DE\u53BB\u9A8C\u4E00\u904D\uFF1B${partnerHead ? `\u9898\u76EE\u5728\u300C${partnerHead}\u300D\uFF0C\u5148\u4E00\u53E5\u8BDD\u70B9\u660E\u5B83\u5728\u95EE\u4EC0\u4E48\u3002` : "\u5148\u4E00\u53E5\u8BDD\u70B9\u660E\u5B83\u5728\u89E3\u4EC0\u4E48\u9898\u3002"}` : role?.role === "tagged" ? "\u8FD9\u5F20\u662F\u9898\u89E3\u5361\uFF08\u6750\u6599\u91CC\u7684\u4F8B\u9898 / \u7EC3\u4E60\uFF09\uFF1A\u9898\u76EE\u8BB2\u6E05\u5728\u95EE\u4EC0\u4E48\u3001\u5DF2\u77E5\u4EC0\u4E48\uFF0C\u7B54\u6848\u8BB2\u6E05\u600E\u4E48\u60F3\u5230\u7684\uFF0C\u522B\u53EA\u62A5\u4E2A\u7ED3\u679C\u3002" : "";
  return [
    `\u53EA\u505A\u4E00\u4EF6\u4E8B\uFF1A\u89E3\u91CA\u5BFC\u56FE\u91CC\u7684\u8FD9\u5F20\u5361\uFF08id=${cardId}\uFF0C\u6807\u9898\u300C${head}\u300D\uFF09\u3002`,
    "\u5148\u7528 mindmap_read \u770B\u5B83\u7684\u4E0A\u4E0B\u6587\uFF0C\u518D\u6309\u300C\u662F\u4EC0\u4E48 \u2192 \u4E3A\u4EC0\u4E48 \u2192 \u4E00\u4E2A\u5177\u4F53\u4F8B\u5B50\u6216\u7C7B\u6BD4\u300D\u8BB2\u7ED9\u521D\u5B66\u8005\u3002",
    `\u8BB2\u7684\u65F6\u5019\u7ED3\u5408\u5B83\u5728\u56FE\u91CC\u7684\u4F4D\u7F6E\uFF1A\u4E3B\u5E72\u4E0A\u662F\u63A5\u5728\u8C01\u540E\u9762\uFF08\u7956\u5148\u94FE\uFF09\u3001\u6709\u54EA\u4E9B\u5B50\u5361\uFF1B\u652F\u7EBF\u662F ${BRANCH_LIST} \u91CC\u7684\u54EA\u4E00\u79CD\uFF0C\u90A3\u6761\u7EBF\u8BF4\u7684\u662F\u4EC0\u4E48\u5173\u7CFB\u3002\u522B\u628A\u4E00\u5F20\u5361\u8BB2\u6210\u5B64\u7ACB\u7684\u8BCD\u6761\u3002`,
    solveLine,
    // 宿主已经按这张卡的标题在材料里搜过一轮：命中就带上原文，没命中也会明说
    materialContext || "",
    "\u8981\u6C42\uFF1A120\u2013220 \u5B57\uFF1B\u4E0D\u5806\u672F\u8BED\uFF0C\u4E0D\u91CD\u590D\u5361\u7247\u539F\u6587\uFF0C\u4E0D\u8C03\u7528 mindmap_apply\uFF0C\u4E0D\u8981\u52A0\u5361\uFF1B",
    "\u53EA\u8F93\u51FA\u89E3\u91CA\u6B63\u6587\uFF0C\u4E0D\u8981\u4EFB\u4F55\u524D\u8A00\u6216\u5BA2\u5957\u3002",
    "\u628A\u63E1\u4E0D\u51C6\u7684\u77E5\u8BC6\u70B9\u5C31\u5199\u300C\u8FD9\u70B9\u6211\u4E0D\u786E\u5B9A\u300D\uFF0C\u4E0D\u8981\u7F16\u3002"
  ].filter((line) => line !== "").join("\n");
}
function shortText(card, limit = 40) {
  const raw = String(card?.text || "").replace(/^#{1,6}\s*/, "").replace(/\s+/g, " ").trim();
  return raw.slice(0, limit) || "(\u7A7A)";
}
function isTrunkEdge2(edge) {
  return edge.kind !== "related" && edge.kind !== "branch";
}
function learningInstruction(doc, cardId, pathIds, index, materialContext) {
  const cards = Array.isArray(doc?.cards) ? doc.cards : [];
  const edges = Array.isArray(doc?.edges) ? doc.edges : [];
  const byId = new Map(cards.map((card2) => [card2.id, card2]));
  const card = byId.get(cardId);
  if (!card) return `\u8BB2\u4E00\u4E0B\u5361\u7247 ${cardId} \u7684\u77E5\u8BC6\u70B9\u3002`;
  const path = (Array.isArray(pathIds) ? pathIds : []).map((id) => byId.get(id)).filter(Boolean);
  const at = Number.isFinite(Number(index)) ? Number(index) : path.findIndex((item) => item.id === cardId);
  const bar = path.map((item) => shortText(item, 24)).join(" \u2192 ");
  const parentEdges = edges.filter((edge) => isTrunkEdge2(edge) && edge.to === cardId);
  const childEdges = edges.filter((edge) => isTrunkEdge2(edge) && edge.from === cardId);
  const branchEdges = edges.filter((edge) => !isTrunkEdge2(edge) && (edge.from === cardId || edge.to === cardId));
  const nameOf = (id) => {
    const hit = byId.get(id);
    return hit ? shortText(hit, 30) : id;
  };
  const branchLines = branchEdges.map((edge) => {
    const kind = BRANCH_NAMES[edge.type] || (edge.kind === "related" ? "\u5173\u8054" : "\u652F\u7EBF");
    const out = edge.from === cardId;
    return `- ${kind}\uFF1A${out ? "\u7531\u672C\u5361 \u2192" : "\u2190 \u6307\u5411\u672C\u5361"} ${nameOf(out ? edge.to : edge.from)}${edge.label ? "\uFF08\u6807\u6CE8\uFF1A" + edge.label + "\uFF09" : ""}`;
  });
  const role = solveRole(card, edges);
  const partner = role?.otherId ? byId.get(role.otherId) : null;
  const solveLine = role?.role === "question" ? `\u8FD9\u4E00\u7AD9\u662F\u9898\u89E3\u91CC\u7684**\u9898\u76EE**\u5361\uFF1A\u5148\u8BB2\u6E05\u5B83\u5728\u95EE\u4EC0\u4E48\u3001\u5DF2\u77E5\u4EC0\u4E48\u3001\u8BE5\u5F80\u54EA\u4E2A\u65B9\u5411\u60F3\uFF0C\u4E0D\u8981\u62A5\u51FA\u7B54\u6848${partner ? `\uFF08\u7B54\u6848\u5728\u300C${shortText(partner, 30)}\u300D\u90A3\u5F20\u5361\u4E0A\uFF09` : ""}\u3002` : role?.role === "answer" ? `\u8FD9\u4E00\u7AD9\u662F\u9898\u89E3\u91CC\u7684**\u7B54\u6848**\u5361\uFF1A\u6309\u300C\u7B2C\u4E00\u6B65 \u2192 \u4E3A\u4EC0\u4E48\u8FD9\u4E48\u8D70 \u2192 \u7ED3\u8BBA\u300D\u8BB2\u6E05\u600E\u4E48\u60F3\u5230\u7684\uFF0C\u5173\u952E\u90A3\u4E00\u6B65\u4E0D\u80FD\u7701\uFF1B${partner ? `\u9898\u76EE\u662F\u300C${shortText(partner, 30)}\u300D\uFF0C\u5148\u7528\u4E00\u53E5\u8BDD\u70B9\u660E\u5B83\u5728\u89E3\u4EC0\u4E48\u3002` : "\u5148\u7528\u4E00\u53E5\u8BDD\u70B9\u660E\u5B83\u5728\u89E3\u4EC0\u4E48\u9898\u3002"}` : role?.role === "tagged" ? "\u8FD9\u4E00\u7AD9\u662F\u9898\u89E3\u5361\uFF08\u6750\u6599\u91CC\u7684\u4F8B\u9898 / \u7EC3\u4E60\uFF09\uFF1A\u5728\u95EE\u4EC0\u4E48\u3001\u600E\u4E48\u60F3\u3001\u7ED3\u8BBA\u662F\u4EC0\u4E48\uFF0C\u4E09\u53E5\u8BB2\u5B8C\uFF0C\u522B\u53EA\u62A5\u7ED3\u679C\u3002" : "";
  const nearIds = [.../* @__PURE__ */ new Set([...parentEdges.map((e) => e.from), ...childEdges.map((e) => e.to), ...branchEdges.map((e) => e.from === cardId ? e.to : e.from)])].slice(0, 5);
  const nearBody = nearIds.map((id) => {
    const hit = byId.get(id);
    return hit ? `- ${nameOf(id)}\uFF1A${String(hit.text || "").replace(/^#{1,6}\s*/, "").replace(/\n+/g, " ").trim().slice(0, 140)}` : "";
  }).filter(Boolean);
  return [
    `\u53EA\u505A\u4E00\u4EF6\u4E8B\uFF1A\u8BB2\u8FD9\u4E00\u5F20\u5361\u3002\u8FD9\u662F\u300CAI \u5B66\u4E60\u6A21\u5F0F\u300D\u7684\u7B2C ${at + 1}/${Math.max(1, path.length)} \u7AD9\u3002`,
    `\u5BFC\u56FE\u300C${doc?.title || "\u672A\u547D\u540D"}\u300D\u3002`,
    bar ? `\u3010\u5B66\u4E60\u8DEF\u5F84\u3011${bar}` : "",
    "",
    `\u3010\u5F53\u524D\u5361\u7247\u3011
${String(card.text || "")}`,
    "",
    `\u3010\u4E3B\u5E72\u4F4D\u7F6E\u3011\u7236\u5361\uFF1A${parentEdges.length ? parentEdges.map((e) => nameOf(e.from)).join("\u3001") : "\uFF08\u6839\u5361\uFF0C\u6CA1\u6709\u7236\u5361\uFF09"}`,
    `\u5B50\u5361\uFF1A${childEdges.length ? childEdges.map((e) => nameOf(e.to)).join("\u3001") : "\uFF08\u6CA1\u6709\u5B50\u5361\uFF09"}`,
    "",
    `\u3010\u652F\u7EBF\u3011${branchLines.length ? "\n" + branchLines.join("\n") : "\uFF08\u8FD9\u4E00\u7AD9\u6CA1\u6709\u652F\u7EBF\uFF09"}`,
    nearBody.length ? `
\u3010\u76F8\u90BB\u5361\u7247\u6B63\u6587\u3011
${nearBody.join("\n")}` : "",
    solveLine ? `
\u3010\u9898\u89E3\u5361\u3011
${solveLine}` : "",
    materialContext ? `
${materialContext}` : "",
    "",
    "\u8981\u6C42\uFF1A",
    "1. \u53E3\u8BED\u5316\uFF0C\u50CF\u9762\u5BF9\u9762\u8BB2\u4E00\u6BB5\u8BDD\uFF1B\u4E0D\u7528\u5C0F\u6807\u9898\u3001\u4E0D\u7528\u5217\u8868\u3001\u4E0D\u7528 Markdown\u3001\u4E0D\u52A0 emoji\uFF1B",
    "2. 100\u2013200 \u5B57\u3002\u7B2C\u4E00\u53E5\u76F4\u63A5\u8BF4\u8FD9\u5F20\u5361\u5728\u8BB2\u4EC0\u4E48\uFF0C\u522B\u590D\u8FF0\u5361\u7247\u539F\u6587\uFF1B",
    `3. \u6BCF\u6761\u652F\u7EBF\u90FD\u8981\u8BB2\u5230\uFF1A\u8BF4\u6E05\u5B83\u662F ${BRANCH_LIST} \u91CC\u7684\u54EA\u4E00\u79CD\uFF0C\u4EE5\u53CA\u548C\u54EA\u5F20\u5361\u662F\u4EC0\u4E48\u5173\u7CFB\uFF1B`,
    "4. \u4E3B\u5E72\u4E0A\u8BF4\u4E00\u53E5\u5B83\u63A5\u5728\u8C01\u540E\u9762\u3001\u5F80\u54EA\u91CC\u53BB\uFF0C\u4E0D\u8981\u8BB2\u6210\u5B64\u7ACB\u7684\u8BCD\u6761\uFF1B",
    "5. \u6750\u6599\u68C0\u7D22\u547D\u4E2D\u5C31\u6309\u539F\u6587\u8BB2\uFF1B\u6CA1\u547D\u4E2D\u6216\u6CA1\u6750\u6599\u5C31\u53EA\u7528\u5BFC\u56FE\u4E0A\u4E0B\u6587\u548C\u901A\u7528\u77E5\u8BC6\uFF0C\u522B\u5047\u88C5\u6750\u6599\u91CC\u5199\u8FC7\uFF1B",
    "6. \u4E0D\u8C03\u7528 mindmap_apply\u3001\u4E0D\u52A0\u5361\u3001\u4E0D\u52A0\u4EFB\u4F55\u524D\u8A00\u6216\u300C\u597D\u7684\u300D\uFF1B\u53EA\u8F93\u51FA\u8BB2\u89E3\u6B63\u6587\u3002",
    "7. \u628A\u63E1\u4E0D\u51C6\u7684\u77E5\u8BC6\u70B9\u76F4\u63A5\u8BF4\u300C\u8FD9\u70B9\u6211\u4E0D\u786E\u5B9A\u300D\uFF0C\u4E0D\u8981\u7F16\u3002"
  ].filter((line) => line !== "").join("\n");
}
function auditInstruction({ docTitle, label, hint, cards, relations, materialText }) {
  const cardLines = (cards || []).map((card) => `${card.id} | L${card.level || 0} | ${String(card.text || "").replace(/\n/g, " \u23CE ").slice(0, 400)}`).join("\n");
  return [
    "\u4F60\u662F\u8FD9\u5F20\u601D\u7EF4\u5BFC\u56FE\u7684\u6821\u5BF9\u5458\u3002\u4EFB\u52A1\u662F**\u627E\u95EE\u9898**\uFF0C\u4E0D\u662F\u91CD\u5199\uFF0C\u4E5F\u4E0D\u662F\u5938\u5B83\u3002",
    `\u5BFC\u56FE\u300C${docTitle}\u300D\u3002\u672C\u6B21\u68C0\u67E5\u8303\u56F4\uFF1A${label}${hint ? "\uFF08" + hint + "\uFF09" : ""}\uFF0C\u5171 ${(cards || []).length} \u5F20\u5361\u3002`,
    "",
    "\u3010\u5361\u7247\u3011(id | \u7EA7\u522B | \u6B63\u6587)",
    cardLines,
    "",
    relations ? "\u3010\u5173\u7CFB\u3011\n" + relations : "\u3010\u5173\u7CFB\u3011\uFF08\u8FD9\u4E00\u5757\u6CA1\u6709\u8FDE\u7EBF\uFF09",
    "",
    materialText ? "\u3010\u6750\u6599\u6458\u5F55\u3011\uFF08\u7528\u6237\u7684\u539F\u59CB\u6750\u6599\uFF0C\u8BB2\u8FD9\u4E2A\u4E3B\u9898\u65F6\u7684\u6807\u51C6\u7B54\u6848\uFF09\n" + materialText : '\u3010\u6750\u6599\u3011\u8FD9\u5F20\u56FE\u6CA1\u6709\u5BFC\u5165\u6750\u6599\u3002**\u53EA\u67E5\u56FE\u5185\u90E8\u8BB2\u4E0D\u8BB2\u5F97\u901A\uFF0C\u4E0D\u8981\u51ED\u4F60\u81EA\u5DF1\u7684\u77E5\u8BC6\u8BF4"\u8FD9\u4E2A\u77E5\u8BC6\u70B9\u9519\u4E86"\u3002**',
    "",
    "\u3010\u53EA\u62A5\u8FD9\u516D\u7C7B\u95EE\u9898\u3011",
    "1. mismatch \u4E0E\u6750\u6599\u4E0D\u7B26\uFF1A\u5361\u7247\u8BF4\u6CD5\u548C\u6750\u6599\u91CC\u660E\u786E\u5199\u7684\u4E0D\u4E00\u81F4\uFF08\u5FC5\u987B\u5F15\u5F97\u51FA\u6750\u6599\u539F\u8BDD\uFF09\uFF1B",
    "2. contradiction \u524D\u540E\u77DB\u76FE\uFF1A\u540C\u4E00\u5F20\u5361\u5185\u90E8\u3001\u6216\u8FD9\u4E00\u5757\u91CC\u4E24\u5F20\u5361\u4E92\u76F8\u6253\u67B6\uFF1B",
    "3. relation \u5173\u7CFB\u8FDE\u9519\uFF1A\u652F\u7EBF\u79CD\u7C7B\u548C\u5B9E\u9645\u5173\u7CFB\u5BF9\u4E0D\u4E0A\uFF08\u6BD4\u5982\u4E24\u5F20\u5361\u662F\u5E76\u5217\u5BF9\u6BD4\uFF0C\u5374\u8FDE\u6210\u4E86\u63A8\u5BFC\uFF1B\u9898\u76EE\u5361\u548C\u7B54\u6848\u5361\u4E4B\u95F4\u8BE5\u662F\u300C\u89E3\u7B54\u300D\uFF09\uFF1B",
    "4. missing \u7F3A\u524D\u7F6E\uFF1A\u7528\u4E86\u4E00\u4E2A\u8FD9\u4E00\u5757\u91CC\u6CA1\u89E3\u91CA\u3001\u56FE\u91CC\u4E5F\u6CA1\u6709\u5BF9\u5E94\u5361\u7247\u7684\u672F\u8BED\uFF1B",
    "5. duplicate \u91CD\u590D\uFF1A\u4E24\u5F20\u5361\u5728\u8BB2\u540C\u4E00\u4EF6\u4E8B\uFF1B",
    "6. structure \u7ED3\u6784\uFF1A\u4E00\u5F20\u5361\u585E\u4E86\u4E24\u4E2A\u77E5\u8BC6\u70B9\u3001\u6807\u9898\u5C42\u7EA7\u9519\u4F4D\u3001\u9898\u89E3\u5BF9\u7F3A\u4E00\u534A\uFF08\u53EA\u6709\u9898\u76EE\u5361\u6CA1\u6709\u7B54\u6848\u5361\uFF0C\u6216\u7B54\u6848\u5361\u6CA1\u8FDE\u300C\u89E3\u7B54\u300D\u652F\u7EBF\uFF09\u3002",
    "",
    "\u3010\u7EAA\u5F8B\u3011",
    "- \u53EA\u62A5**\u6709\u628A\u63E1**\u7684\u3002\u62FF\u4E0D\u51C6\u7684 kind \u5199 unsure\uFF0C\u5E76\u5728 message \u91CC\u8BF4\u6E05\u4E3A\u4EC0\u4E48\u62FF\u4E0D\u51C6\uFF1B",
    "- \u6CA1\u6750\u6599\u65F6\u4E0D\u8981\u62A5 mismatch\uFF1B",
    "- \u6BCF\u6761\u90FD\u8981\u80FD\u6307\u5230\u4E00\u5F20\u5361\uFF08cardId \u53EA\u80FD\u7528\u4E0A\u9762\u6E05\u5355\u91CC\u7684 id\uFF09\uFF1B",
    "- \u6CA1\u6709\u95EE\u9898\u5C31\u8FD4\u56DE\u7A7A\u6570\u7EC4\uFF0C\u4E0D\u8981\u4E3A\u4E86\u51D1\u6570\u786C\u627E\u3002",
    "",
    "\u53EA\u8F93\u51FA\u4E00\u4E2A JSON\uFF0C\u4E0D\u8981\u4EE3\u7801\u5757\u3001\u4E0D\u8981\u89E3\u91CA\uFF1A",
    '{"findings":[{"cardId":"c1x2","kind":"contradiction","message":"\u4E00\u53E5\u8BDD\u8BF4\u6E05\u54EA\u91CC\u4E0D\u5BF9","evidence":"\u4F9D\u636E\uFF1A\u6750\u6599\u539F\u8BDD / \u56FE\u4E2D\u53E6\u4E00\u5F20\u5361\u7684\u539F\u6587"}]}',
    "kind \u53EA\u80FD\u662F mismatch / contradiction / relation / missing / duplicate / structure / unsure\u3002"
  ].filter((line) => line !== "").join("\n");
}
function quizInstruction({ docTitle, card, group, relations, materialText }) {
  const tags = Array.isArray(card?.tags) ? card.tags.join("\u3001") : "";
  const groupLines = (group || []).map((item) => `- ${item.id}\uFF08${item.relation}\uFF09\uFF1A${item.text}`).join("\n");
  return [
    "\u4F60\u662F\u51FA\u9898\u8001\u5E08\u3002\u8BFB\u4E0B\u9762\u8FD9\u5F20\u5361\u548C\u5B83\u5468\u56F4\u7684\u77E5\u8BC6\uFF0C\u51FA**\u4E00\u9053**\u6B63\u5E38\u7684\u9898\u8003\u7528\u6237\u3002",
    `\u5BFC\u56FE\u300C${docTitle || "\u672A\u547D\u540D"}\u300D\u3002\u51FA\u9898\u4F9D\u636E\u662F\u5361\u7247 ${card?.id || ""}\uFF08\u6807\u7B7E\uFF1A${tags || "\u65E0"}\uFF09\uFF1A`,
    "",
    "\u3010\u8FD9\u5F20\u5361\u3011",
    String(card?.text || "").slice(0, 600),
    "",
    "\u3010\u5468\u56F4\u7684\u77E5\u8BC6\u3011\uFF08\u4E3B\u5E72\u4E0A\u4E0B + \u652F\u7EBF\u90BB\u5C45\uFF1B\u51FA\u9898\u53EA\u80FD\u7528\u8FD9\u91CC\u51FA\u73B0\u8FC7\u7684\u5185\u5BB9\uFF09",
    groupLines || "\uFF08\u8FD9\u5F20\u5361\u5468\u56F4\u6CA1\u6709\u522B\u7684\u5361\uFF09",
    "",
    relations ? "\u3010\u5173\u7CFB\u3011\n" + relations : "",
    materialText ? "\u3010\u6750\u6599\u6458\u5F55\u3011\uFF08\u6807\u51C6\u7B54\u6848\u4EE5\u6750\u6599\u4E3A\u51C6\uFF09\n" + materialText : "\u3010\u6750\u6599\u3011\u8FD9\u5F20\u56FE\u6CA1\u6709\u5BFC\u5165\u6750\u6599\u3002\u6309\u4E0A\u9762\u5361\u7247\u672C\u8EAB\u8BB2\u7684\u5185\u5BB9\u51FA\u9898\uFF0C\u522B\u5F15\u5165\u522B\u5904\u7684\u516C\u5F0F\u6216\u6982\u5FF5\u3002",
    "",
    "\u3010\u8981\u6C42\u3011",
    "1. \u53EA\u8003\u4E0A\u9762\u8FD9\u4E9B\u5361\u7247\u8BB2\u5230\u7684\u77E5\u8BC6\u70B9\uFF0C\u522B\u5F15\u5165\u8FD9\u91CC\u6CA1\u6709\u7684\u516C\u5F0F\u3001\u672F\u8BED\u6216\u9898\u578B\uFF1B",
    "2. \u96BE\u5EA6\u6B63\u5E38\uFF1A\u5B66\u8FC7\u8FD9\u4E00\u8282\u5C31\u8BE5\u4F1A\uFF0C\u4E00\u5230\u4E24\u6B65\u63A8\u7406\u80FD\u505A\u5B8C\uFF1B\u4E0D\u8981\u7ADE\u8D5B\u9898\u3001\u4E0D\u8981\u7ED5\u5F2F\u7684\u504F\u9898\u602A\u9898\u3001\u4E0D\u8981\u8D85\u7EB2\uFF1B",
    "3. \u9898\u5E72\u8981\u80FD\u72EC\u7ACB\u8BFB\u61C2\uFF1A\u6761\u4EF6\u3001\u5DF2\u77E5\u91CF\u3001\u5355\u4F4D\u5199\u5168\uFF1B\u4E0D\u8981\u5199\u300C\u5982\u56FE\u300D\u5374\u6CA1\u6709 figure\uFF0C\u4E5F\u4E0D\u8981\u5F15\u7528\u300C\u4E0A\u9762\u90A3\u5F20\u5361\u300D\uFF1B",
    "4. \u53EA\u6709**\u4E0D\u770B\u56FE\u5C31\u6CA1\u6CD5\u505A**\uFF08\u51E0\u4F55\u56FE\u5F62\u3001\u51FD\u6570\u56FE\u50CF\u3001\u7535\u8DEF\u56FE\u3001\u53D7\u529B\u56FE\u3001\u88C5\u7F6E\u793A\u610F\uFF09\u624D\u7ED9 figure\uFF0C\u5426\u5219 figure \u5199 null\u2014\u2014\u4E0D\u8981\u4E3A\u4E86\u597D\u770B\u786C\u753B\uFF1B",
    '5. \u8981\u753B\u5C31\u7ED9\u5B8C\u6574\u7684 <svg viewBox="0 0 400 260">\u2026</svg>\uFF1A\u53EA\u7528 rect / line / path / circle / polygon / text \u8FD9\u4E9B\u7EAF\u56FE\u5F62\uFF0C\u4E0D\u8981 script\u3001foreignObject\u3001\u5916\u94FE\u3001\u4E8B\u4EF6\u5C5E\u6027\uFF1B\u7EBF\u6761\u95ED\u5408\u3001\u6807\u53F7\u6E05\u695A\uFF0C\u6587\u5B57\u7528 <text> \u4E14\u5B57\u53F7\u4E0D\u5C0F\u4E8E 12\uFF1B',
    "6. \u7B54\u6848\u5206\u6B65\u5199\uFF0C\u4E00\u6B65\u4E00\u884C\uFF0C\u6700\u540E\u4E00\u884C\u7ED9\u7ED3\u8BBA\uFF1B\u5173\u952E\u90A3\u4E00\u6B65\u4E0D\u80FD\u7701\uFF0C\u7B97\u5B8C\u4EE3\u56DE\u53BB\u9A8C\u7B97\uFF1B",
    "7. \u516C\u5F0F\u7528 $...$\uFF0C\u5316\u5B66\u5F0F\u7528 \\ce{...}\uFF1B",
    "8. \u53EA\u8F93\u51FA\u4E00\u4E2A JSON \u5BF9\u8C61\uFF0C\u4E0D\u8981 markdown \u4EE3\u7801\u5757\uFF0C\u4E0D\u8981\u89E3\u91CA\uFF1A",
    '{"question":"\u9898\u5E72\uFF08\u53EF\u542B $\u516C\u5F0F$\uFF09","answer":"\u5206\u6B65\u89E3\u7B54","figure":{"caption":"\u56FE\u6CE8","svg":"<svg \u2026>\u2026</svg>"}}',
    "\u4E0D\u9700\u8981\u56FE\u65F6\u6574\u4E2A figure \u5199 null\u3002"
  ].filter((line) => line !== "").join("\n");
}
function oneShotExplainPrompt(docTitle, parentText, cardText) {
  return [
    "\u4F60\u5728\u7ED9\u521D\u5B66\u8005\u89E3\u91CA\u4E00\u5F20\u601D\u7EF4\u5BFC\u56FE\u5361\u7247\u3002",
    "\u5BFC\u56FE\uFF1A" + docTitle + (parentText ? "\n\u5B83\u6302\u5728\uFF1A" + parentText : ""),
    "\u5361\u7247\u6B63\u6587\uFF1A\n" + cardText,
    "",
    "\u6309\u300C\u662F\u4EC0\u4E48 \u2192 \u4E3A\u4EC0\u4E48 \u2192 \u4E00\u4E2A\u4F8B\u5B50\u6216\u7C7B\u6BD4\u300D\u5199\u6210 120\u2013220 \u5B57\u7684\u89E3\u91CA\u3002",
    "\u8981\u6C42\uFF1A\u7B2C\u4E00\u53E5\u7ED9\u7ED3\u8BBA\uFF1B\u4E0D\u590D\u8FF0\u539F\u6587\uFF1B\u4E0D\u5BA2\u5957\uFF1B\u53EA\u8F93\u51FA\u89E3\u91CA\u6B63\u6587\uFF0C\u4E0D\u8981 Markdown \u8BED\u6CD5\u3002",
    "\u628A\u63E1\u4E0D\u51C6\u5C31\u5199\u300C\u8FD9\u70B9\u6211\u4E0D\u786E\u5B9A\u300D\uFF0C\u4E0D\u8981\u7F16\u3002"
  ].join("\n");
}
function oneShotChatPrompt(docTitle, cardCount, outline, transcript, text) {
  return [
    "\u4F60\u662F\u8FD9\u5F20\u601D\u7EF4\u5BFC\u56FE\u7684\u4E13\u5C5E\u6559\u5B66 Agent\u3002\u5F53\u524D\u5BFC\u56FE\u300C" + docTitle + "\u300D\uFF0C\u5171 " + cardCount + " \u5F20\u5361\u7247\u3002",
    "\u5361\u7247\u9AA8\u67B6\uFF08id | \u7EA7\u522B | \u9996\u884C | \u7236\u8282\u70B9\uFF09\uFF1A",
    outline,
    transcript ? "\n\u3010\u6700\u8FD1\u5BF9\u8BDD\u3011\n" + transcript : "",
    "\n\u3010\u7528\u6237\u3011" + text,
    "",
    "\n\u56DE\u7B54\u8981\u6C42\uFF1A",
    "- \u7B2C\u4E00\u53E5\u5C31\u662F\u7ED3\u8BBA\uFF0C\u9ED8\u8BA4 \u2264120 \u5B57\uFF0C\u89E3\u9898\u6216\u63A8\u5BFC \u2264400 \u5B57\uFF1B",
    "- \u53EA\u4F9D\u636E\u4E0A\u9762\u7684\u9AA8\u67B6\u548C\u901A\u7528\u5B66\u79D1\u77E5\u8BC6\u56DE\u7B54\uFF0C\u4E0D\u8981\u7F16\u9020\u4E0D\u5B58\u5728\u7684\u5361\u7247\uFF1B",
    "- \u4E0D\u786E\u5B9A\u5C31\u76F4\u8BF4\u300C\u4E0D\u786E\u5B9A\u300D\uFF0C\u4E0D\u8981\u7F16\u4E00\u4E2A\u50CF\u6837\u7684\u7B54\u6848\uFF1B",
    "- \u9762\u677F\u662F\u7EAF\u6587\u672C\uFF0C\u4E0D\u8981\u7528 Markdown \u8BED\u6CD5\u3002"
  ].filter((line) => line !== "").join("\n");
}

// src/host/tree.js
var STRAY_MAX = 12;
function branchNameOf(edge) {
  if (!edge) return "\u652F\u7EBF";
  return BRANCH_NAMES[edge.type] || (edge.kind === "related" ? "\u5173\u8054" : "\u652F\u7EBF");
}
function trunkTrees(doc) {
  const cards = Array.isArray(doc?.cards) ? doc.cards : [];
  const edges = Array.isArray(doc?.edges) ? doc.edges : [];
  const known = new Set(cards.map((card) => card.id));
  const parent = new Map(cards.map((card) => [card.id, card.id]));
  const find = (id) => {
    let cursor = id;
    while (parent.get(cursor) !== cursor) {
      parent.set(cursor, parent.get(parent.get(cursor)));
      cursor = parent.get(cursor);
    }
    return cursor;
  };
  const union = (a, b) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  };
  const hasTrunkParent = /* @__PURE__ */ new Set();
  for (const edge of edges) {
    if (!isTrunkEdge(edge) || !known.has(edge.from) || !known.has(edge.to)) continue;
    union(edge.from, edge.to);
    hasTrunkParent.add(edge.to);
  }
  const groups = /* @__PURE__ */ new Map();
  for (const card of cards) {
    const root = find(card.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(card.id);
  }
  const trees = [];
  for (const ids of groups.values()) {
    const rootId = ids.find((id) => !hasTrunkParent.has(id)) || ids[0];
    trees.push({ rootId, ids, size: ids.length });
  }
  return trees;
}
function treeScope(doc, focusIds) {
  const cards = Array.isArray(doc?.cards) ? doc.cards : [];
  const edges = Array.isArray(doc?.edges) ? doc.edges : [];
  if (!cards.length) return null;
  if (!edges.some((edge) => isTrunkEdge(edge))) return null;
  const trees = trunkTrees(doc);
  if (trees.length <= 1) return null;
  const treeOf = /* @__PURE__ */ new Map();
  trees.forEach((tree, index) => {
    for (const id of tree.ids) treeOf.set(id, index);
  });
  const focus = (Array.isArray(focusIds) ? focusIds : []).map((id) => String(id || "")).filter((id) => treeOf.has(id));
  if (!focus.length) return null;
  const picked = new Set(focus.map((id) => treeOf.get(id)));
  const anchorOf = /* @__PURE__ */ new Map();
  for (const index of [...picked]) {
    if (trees[index].ids.length !== 1) continue;
    const lone = trees[index].ids[0];
    for (const edge of edges) {
      if (isTrunkEdge(edge)) continue;
      if (edge.from !== lone && edge.to !== lone) continue;
      const otherTree = treeOf.get(edge.from === lone ? edge.to : edge.from);
      if (otherTree === void 0 || otherTree === index) continue;
      picked.add(otherTree);
      anchorOf.set(lone, otherTree);
      break;
    }
  }
  if (![...picked].some((index) => trees[index].ids.length > 1)) return null;
  const ids = /* @__PURE__ */ new Set();
  for (const index of picked) {
    for (const id of trees[index].ids) ids.add(id);
  }
  for (const id of focus) ids.add(id);
  const strays = [];
  let dropped = 0;
  for (const edge of edges) {
    if (isTrunkEdge(edge)) continue;
    const fromIn = ids.has(edge.from);
    const toIn = ids.has(edge.to);
    if (fromIn === toIn) continue;
    const outer = fromIn ? edge.to : edge.from;
    if (!treeOf.has(outer)) continue;
    if (strays.some((item) => item.id === outer)) continue;
    if (strays.length >= STRAY_MAX) {
      dropped += 1;
      continue;
    }
    strays.push({ id: outer, edge });
  }
  const allIds = new Set(ids);
  for (const item of strays) allIds.add(item.id);
  let otherCards = 0;
  for (let index = 0; index < trees.length; index += 1) {
    if (!picked.has(index)) otherCards += trees[index].size;
  }
  const realTrees = [...picked].filter((index) => trees[index].ids.length > 1);
  const firstReal = focus.map((id) => anchorOf.get(id) ?? treeOf.get(id)).find((index) => trees[index].ids.length > 1);
  const primary = firstReal ?? realTrees.reduce((a, b) => trees[b].size > trees[a].size ? b : a);
  return {
    ids,
    allIds,
    strays,
    dropped,
    rootId: trees[primary].rootId,
    // 排序只为让 scopeKey 稳定：同样的几棵树不管先选哪张，算出来是同一个键
    roots: [...picked].map((index) => trees[index].rootId).sort(),
    trees,
    otherTrees: trees.length - picked.size,
    otherCards
  };
}

// src/host/dsh/capability.js
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join as join5 } from "node:path";
var SERVICES = [
  "webServer",
  "llm",
  "agentDefaultModel",
  "attachments",
  "tools",
  "systemPrompt",
  "sessionTitle",
  "workspaceRegistry",
  "agents",
  "deepseekAuth"
];
function serviceOf(ctx, name) {
  if (!ctx || typeof ctx.get !== "function") return null;
  try {
    const value = ctx.get(name);
    return value ?? null;
  } catch {
    return null;
  }
}
function runtimeVersion() {
  const fromEnv = String(process.env.DSH_RUNTIME_VERSION || "").trim();
  if (fromEnv) return fromEnv;
  const resources = process.resourcesPath;
  if (typeof resources === "string" && resources) {
    for (const file of [
      join5(resources, "app.asar", "dsh", "node_modules", "@deepseek-ai", "dsh-app-boot", "package.json"),
      join5(resources, "app.asar", "package.json")
    ]) {
      try {
        const version = JSON.parse(readFileSync(file, "utf8")).version;
        if (typeof version === "string" && version) return version;
      } catch {
      }
    }
  }
  try {
    const require2 = createRequire(import.meta.url);
    const file = require2.resolve("@deepseek-ai/dsh-app-boot/package.json");
    const version = JSON.parse(readFileSync(file, "utf8")).version;
    return typeof version === "string" && version ? version : null;
  } catch {
    return null;
  }
}
var has = (obj, key) => typeof obj?.[key] === "function";
function probeCtx(ctx, label = "host") {
  const services = {};
  for (const name of SERVICES) services[name] = Boolean(serviceOf(ctx, name));
  const tools = serviceOf(ctx, "tools");
  const prompt = serviceOf(ctx, "systemPrompt");
  const agents = serviceOf(ctx, "agents");
  return {
    label,
    runtime: runtimeVersion(),
    services,
    tools: {
      service: Boolean(tools),
      // 两代都有：在 agentCtx 上 register = 只对这一条 Agent 可见
      register: has(tools, "register"),
      // 两代都有（ToolsService 本身就是 ToolRegistry），单看这一条分不出代际
      registry: has(tools, "set") || has(tools, "get") || has(tools, "getAll"),
      // 0.3 才有的根注册表选择：`ctx.tools.setRoot(registry)`（0.2.1 上没有）
      root: has(tools, "setRoot")
    },
    systemPrompt: { section: has(prompt, "section") },
    agents: {
      service: Boolean(agents),
      create: has(agents, "create"),
      resume: has(agents, "resume"),
      get: has(agents, "get"),
      createFromData: has(agents, "createFromData")
    }
  };
}
function summarize(caps) {
  if (!caps) return "\u672A\u63A2\u6D4B";
  const t = caps.tools;
  const tools = t.register ? t.root ? "register+root(0.3.x)" : "register(0.2.x)" : t.registry ? "registry-only(\u672A\u9002\u914D)" : t.service ? "service-but-no-api" : "missing";
  const prompt = caps.systemPrompt.section ? "section" : "missing";
  const agents = [caps.agents.create && "create", caps.agents.resume && "resume", caps.agents.get && "get"].filter(Boolean).join("/") || "missing";
  return `runtime=${caps.runtime || "?"} tools=${tools} systemPrompt=${prompt} agents=${agents}`;
}

// src/host/dsh/tools.js
function messageOf(error) {
  return String(error?.message || error);
}
function installAgentTools(agentCtx, definitions) {
  const list = Array.isArray(definitions) ? definitions : [];
  const report = { mode: "none", installed: 0, total: list.length, failed: [], reason: "" };
  const tools = serviceOf(agentCtx, "tools");
  if (!tools) {
    report.reason = "\u8FD9\u4E2A\u4F5C\u7528\u57DF\u91CC\u6CA1\u6709 tools \u670D\u52A1";
    return report;
  }
  if (typeof tools.register === "function") {
    report.mode = "register";
    for (const definition of list) {
      try {
        tools.register(definition);
        report.installed += 1;
      } catch (error) {
        report.failed.push(`${definition?.name || "?"}: ${messageOf(error)}`);
      }
    }
    return report;
  }
  if (typeof tools.set === "function" || typeof tools.get === "function" || typeof tools.getAll === "function") {
    report.mode = "registry";
    report.reason = "\u8FD9\u4E2A\u5BBF\u4E3B\u7684 tools \u670D\u52A1\u4E0A\u6CA1\u6709 register\uFF08\u53EA\u5269 get/getAll\uFF09\uFF0C\u672C\u63D2\u4EF6\u63A5\u4E0D\u4E0A\uFF1B\u8FD9\u51E0\u4E2A\u5DE5\u5177\u6CA1\u88C5\u4E0A";
    return report;
  }
  report.reason = "tools \u670D\u52A1\u4E0A\u65E2\u6CA1\u6709 register \u4E5F\u6CA1\u6709 get/getAll";
  return report;
}
function describeReport(report) {
  if (!report) return "\u672A\u6CE8\u518C";
  if (report.total === 0) return "\u6CA1\u6709\u5DE5\u5177\u8981\u6CE8\u518C";
  if (report.installed === report.total) return `\u5DE5\u5177 ${report.installed}/${report.total} \u5DF2\u6302\u4E0A\uFF08${report.mode}\uFF09`;
  const tail = report.failed.length ? "\uFF1A" + report.failed.slice(0, 3).join("\uFF1B") : "";
  return `\u5DE5\u5177\u53EA\u6302\u4E0A ${report.installed}/${report.total}\uFF08${report.mode}\uFF09${report.reason ? " \u2014 " + report.reason : ""}${tail}`;
}

// src/host/sessionAgent.js
var BINDING = "agent.json";
var ASK_TIMEOUT = 24e4;
var MAX_OUTLINE = 120;
var WORKSPACE_TITLE = "\u601D\u7EF4\u5BFC\u56FE";
function firstLine2(card) {
  const raw = String(card?.text || "").replace(/^#{1,6}\s*/, "").replace(/\s+/g, " ").trim();
  return raw.split("\n")[0].slice(0, 48) || "(\u7A7A)";
}
function cardLine2(card) {
  const tags = Array.isArray(card.tags) && card.tags.length ? " \u3014" + card.tags.join("\xB7") + "\u3015" : "";
  return `${card.id} | L${card.level || 0} | ${firstLine2(card)}${tags}`;
}
function strayBlock(doc, scope) {
  if (!scope || !scope.strays.length) return "";
  const byId = new Map((doc.cards || []).map((card) => [card.id, card]));
  const lines = scope.strays.map((item) => {
    const card = byId.get(item.id);
    if (!card) return "";
    const arrow = item.edge.from === item.id ? "\u2192 \u8FD9\u68F5\u6811" : "\u8FD9\u68F5\u6811 \u2192";
    return `- ${cardLine2(card)}\u3000\u3014\u8DE8\u6811\u652F\u7EBF\xB7${branchNameOf(item.edge)}\uFF1A${arrow}\u3015`;
  }).filter(Boolean);
  if (!lines.length) return "";
  return ["\u3010\u8DE8\u6811\u7684\u652F\u7EBF\u5361\u7247\u3011\uFF08\u5728\u522B\u7684\u5BFC\u56FE\u6811\u4E0A\uFF0C\u53EA\u6709\u8FD9\u4E00\u5F20\u7528\u652F\u7EBF\u8FDE\u7740\uFF1B\u770B\u8FD9\u4E00\u5F20\u5C31\u591F\uFF0C\u522B\u53BB\u8BFB\u5B83\u90A3\u68F5\u6811\uFF09", ...lines].join("\n");
}
function otherTreesLine(scope) {
  if (!scope) return "";
  const lines = [];
  if (scope.otherTrees > 0) {
    lines.push(
      scope.strays.length ? `\u3010\u522B\u7684\u5BFC\u56FE\u6811\u3011\u6574\u5F20\u753B\u5E03\u8FD8\u6709 ${scope.otherTrees} \u68F5\u522B\u7684\u6811\uFF08\u5171 ${scope.otherCards} \u5F20\u5361\uFF09\uFF1A\u53EA\u5E26\u4E86\u4E0A\u9762\u90A3\u51E0\u5F20\u7528\u652F\u7EBF\u76F4\u63A5\u8FDE\u8FC7\u6765\u7684\u5355\u5F20\u5361\uFF0C\u5176\u4F59\u5185\u5BB9\u6CA1\u6709\u9644\u4E0A\u3002` : `\u3010\u522B\u7684\u5BFC\u56FE\u6811\u3011\u8FD9\u5F20\u753B\u5E03\u8FD8\u6709 ${scope.otherTrees} \u68F5\u4E92\u4E0D\u76F8\u5E72\u7684\u5BFC\u56FE\u6811\uFF08\u5171 ${scope.otherCards} \u5F20\u5361\uFF09\uFF0C\u548C\u8FD9\u5F20\u5361\u6CA1\u6709\u652F\u7EBF\u76F8\u8FDE\uFF0C\u6CA1\u6709\u9644\u4E0A\u2014\u2014\u548C\u8FD9\u6B21\u7684\u95EE\u9898\u65E0\u5173\u3002`
    );
  }
  if (scope.dropped > 0) {
    lines.push(`\uFF08\u8DE8\u6811\u652F\u7EBF\u592A\u591A\uFF0C\u53E6\u6709 ${scope.dropped} \u5F20\u6CA1\u5217\uFF1B\u7528\u6237\u660E\u786E\u8981\u770B\u6574\u5F20\u753B\u5E03\u65F6\u7528 mindmap_read { scope: "all" }\u3002\uFF09`);
  }
  return lines.join("\n");
}
function outlineText(doc, limit = MAX_OUTLINE, scope = null) {
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  const pool = scope ? cards.filter((card) => scope.ids.has(card.id)) : cards;
  const headings = pool.filter((card) => (card.level || 0) >= 1);
  const bodies = pool.filter((card) => (card.level || 0) < 1);
  const ordered = [...headings, ...bodies];
  const lines = ordered.slice(0, limit).map(cardLine2);
  const hidden = ordered.length - lines.length;
  if (hidden > 0) {
    lines.push(
      `\u2026\u2026 ${scope ? "\u8FD9\u68F5\u6811" : ""}\u8FD8\u6709 ${hidden} \u5F20\u5361\uFF08mindmap_read \u4F20 offset \u7FFB\u9875\uFF0C\u6216 query \u641C\u5173\u952E\u8BCD\uFF09`
    );
  }
  return [lines.join("\n"), strayBlock(doc, scope), otherTreesLine(scope)].filter(Boolean).join("\n\n");
}
function cardImageRels(card) {
  if (!card) return [];
  const out = [];
  if (card.image) out.push(String(card.image));
  const pattern = /!\[[^\]]*\]\(([^)]+)\)/g;
  const text = String(card.text || "");
  let hit = pattern.exec(text);
  while (hit) {
    if (hit[1]) out.push(String(hit[1]));
    hit = pattern.exec(text);
  }
  return out;
}
function focusLine(doc, ids) {
  const cards = Array.isArray(doc?.cards) ? doc.cards : [];
  const hit = (Array.isArray(ids) ? ids : []).map((id) => cards.find((card) => card.id === id)).filter(Boolean).slice(0, 3);
  if (!hit.length) return "";
  const lines = hit.map((card) => {
    const kind = isFigureCard(card) ? "\u56FE\u89E3\u5361" : card.level ? "\u6807\u9898\u5361" : "\u6B63\u6587\u5361";
    const tags = Array.isArray(card.tags) && card.tags.length ? " \xB7 " + card.tags.join("\xB7") : "";
    return `- ${card.id}\u300C${firstLine2(card)}\u300D\uFF08${kind}${tags}\uFF09`;
  });
  return [
    "\u3010\u4F60\u6B63\u770B\u7740\u3011" + (hit.length > 1 ? "\u7528\u6237\u5F53\u524D\u9009\u4E2D\u4E86\u8FD9\u51E0\u5F20\u5361" : "\u7528\u6237\u5F53\u524D\u9009\u4E2D\u4E86\u8FD9\u5F20\u5361") + "\uFF1A",
    ...lines,
    "\u7528\u6237\u8BF4\u300C\u8FD9\u5F20\u5361 / \u5B83 / \u8FD9\u91CC\u300D\u7684\u65F6\u5019\u5C31\u662F\u6307\u4E0A\u9762\u8FD9\u4E9B\uFF1B\u8981\u6539\u5C31\u76F4\u63A5\u7528\u8FD9\u4E9B id\uFF0C\u4E0D\u8981\u53E6\u5916\u731C\u3002"
  ].join("\n");
}
function materialSummary(materials) {
  if (!Array.isArray(materials) || !materials.length) return "\uFF08\u8FD8\u6CA1\u6709\u5BFC\u5165\u6750\u6599\uFF09";
  return materials.map((m) => {
    const figs = (m.images || []).length;
    const bits = [m.kind || "\u6587\u4EF6", m.chars ? m.chars + " \u5B57" : "", figs ? figs + " \u5F20\u56FE" : ""].filter(Boolean);
    return `- ${m.name}\uFF08${bits.join(" \xB7 ")}\uFF09id=${m.id}`;
  }).join("\n");
}
function imageGallery(images) {
  if (!Array.isArray(images) || !images.length) return "\uFF08\u6750\u6599\u91CC\u6CA1\u6709\u53EF\u7528\u7684\u56FE\u7247\uFF09";
  return images.map((img, index) => {
    const size = img.width && img.height ? ` \xB7 ${img.width}\xD7${img.height}` : "";
    const where = img.page ? " \xB7 " + img.page : "";
    return `[${index + 1}] ${img.source}${where}${size} \xB7 ${String(img.rel || "").replace(/^assets\//, "")}`;
  }).join("\n");
}
function masteryLine(doc, scope = null) {
  const all = Array.isArray(doc?.cards) ? doc.cards : [];
  const cards = scope ? all.filter((card) => scope.ids.has(card.id)) : all;
  if (!cards.length) return "";
  let mastered = 0;
  const doubt = [];
  for (const card of cards) {
    const state = String(card?.state || "none");
    if (state === "mastered") mastered += 1;
    else if (state === "doubt" || state === "review") doubt.push(card.id);
  }
  if (!mastered && !doubt.length) return `\u5171 ${cards.length} \u5F20\u5361\uFF0C\u8FD8\u6CA1\u6253\u8FC7\u638C\u63E1\u6807\u8BB0\u3002`;
  const list = doubt.slice(0, 8).join("/") + (doubt.length > 8 ? "\u2026" : "");
  return `\u5171 ${cards.length} \u5F20\u5361\uFF0C\u5DF2\u638C\u63E1 ${mastered}\u3001\u6709\u7591\u95EE ${doubt.length}${doubt.length ? "\uFF08" + list + "\uFF09" : ""}\u3002`;
}
function freezeMessage(message) {
  const deep = (value) => {
    if (Array.isArray(value)) return Object.freeze(value.map(deep));
    if (value && typeof value === "object") {
      if (value.constructor && value.constructor !== Object) return value;
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = deep(item);
      return Object.freeze(out);
    }
    return value;
  };
  return deep(message);
}
function sleep(ms) {
  return new Promise((resolve3) => setTimeout(resolve3, ms));
}
var TOOL_ACTIONS = {
  mindmap_read: "\u770B\u5BFC\u56FE",
  mindmap_apply: "\u5199\u5361\u7247",
  mindmap_update: "\u6539\u5361\u7247",
  material_read: "\u8BFB\u6750\u6599"
};
function briefArgs(name, raw) {
  let args = null;
  try {
    args = JSON.parse(String(raw || ""));
  } catch {
    return "";
  }
  if (!args || typeof args !== "object") return "";
  const count = Array.isArray(args.cards) ? args.cards.length : 0;
  if (count) return `\uFF08${count} \u5F20\uFF09`;
  if (name === "material_read" && args.name) return `\uFF08${String(args.name).slice(0, 16)}\uFF09`;
  if (name === "mindmap_read" && args.cardId) return "\uFF08\u8FD9\u5F20\u5361\uFF09";
  return "";
}
function turnSnapshot(session, from) {
  let phase = "thinking";
  let action = "";
  let tools = 0;
  let text = "";
  let ended = false;
  const end = session.seq;
  for (let seq2 = from; seq2 < end; seq2++) {
    let event;
    try {
      event = session.eventAt(seq2);
    } catch {
      continue;
    }
    if (!event) continue;
    if (event.type === "step/start") {
      phase = "writing";
    } else if (event.type === "step/end") {
      phase = "thinking";
    } else if (event.type === "tool/call") {
      const name = String(event.data?.name || "");
      tools += 1;
      action = (TOOL_ACTIONS[name] || name || "\u505A\u4E8B") + briefArgs(name, event.data?.arguments);
      phase = "tool";
    } else if (event.type === "tool/result") {
      phase = "writing";
    } else if (event.type === "assistant/message") {
      const joined = (event.data?.message?.content || []).filter((block) => block?.type === "text").map((block) => block.text).join("");
      if (joined.trim()) {
        text = joined.trim();
        phase = "replying";
      }
    } else if (event.type === "turn/end") {
      ended = true;
    }
  }
  return { phase, action, tools, text, ended };
}
var MAX_UPDATES = 20;
async function updateCards(host, id, args) {
  const raw = Array.isArray(args?.cards) ? args.cards : [];
  const cards = raw.slice(0, MAX_UPDATES);
  if (!cards.length) {
    return { text: "cards \u662F\u7A7A\u7684\uFF0C\u6CA1\u6709\u8981\u6539\u7684\u5361\u7247\u3002", revision: "", updated: 0, skipped: 0 };
  }
  const result = await host.applyCardUpdatesToMap(id, cards);
  const changed = Array.isArray(result.updated) ? result.updated : [];
  const skipped = Array.isArray(result.skipped) ? result.skipped : [];
  const lines = [];
  if (changed.length) {
    lines.push(`\u5DF2\u6539 ${changed.length} \u5F20\u5361\uFF08revision ${result.revision}\uFF09\uFF1A`);
    for (const item of changed) {
      lines.push(`- ${item.id}\uFF1A${item.fields.join("\u3001")}`);
    }
  } else {
    lines.push("\u6CA1\u6709\u6539\u52A8\u751F\u6548\u3002");
  }
  if (skipped.length) {
    lines.push("\u6CA1\u5904\u7406\uFF1A");
    for (const item of skipped) lines.push(`- ${item.id}\uFF1A${item.reason}`);
  }
  if (raw.length > MAX_UPDATES) {
    lines.push(`\u4E00\u6B21\u6700\u591A\u6539 ${MAX_UPDATES} \u5F20\uFF0C\u5269\u4E0B ${raw.length - MAX_UPDATES} \u5F20\u6CA1\u52A8\u2014\u2014\u5206\u4E0B\u4E00\u6279\u7EE7\u7EED\u3002`);
  }
  return {
    text: lines.join("\n"),
    revision: String(result.revision || ""),
    updated: changed.length,
    skipped: skipped.length
  };
}
function createSessionAgents(host) {
  const states = /* @__PURE__ */ new Map();
  const chains2 = /* @__PURE__ */ new Map();
  function serial3(id, fn) {
    const prev = chains2.get(id) || Promise.resolve();
    const next = prev.then(fn, fn);
    chains2.set(id, next.then(() => {
    }, () => {
    }));
    return next;
  }
  function service(name) {
    const ctx = host.ctx();
    if (!ctx) return null;
    try {
      return ctx.get(name) || null;
    } catch {
      return null;
    }
  }
  async function modelOptions(id, state) {
    let choice = null;
    try {
      choice = await host.modelChoice?.(id);
    } catch {
      choice = null;
    }
    const fallback = service("agentDefaultModel")?.currentSelection?.() || {};
    const out = {
      provider: choice && choice.provider || fallback.provider,
      model: choice && choice.model || fallback.model
    };
    const effort = choice && choice.effort || state?.effort;
    if (effort) out.reasoningEffort = effort;
    return out;
  }
  function installSelection(agentCtx, state) {
    const selection = state.selection || (state.selection = { current: void 0, assembled: void 0 });
    if (!agentCtx || typeof agentCtx.on !== "function") return false;
    try {
      agentCtx.on("system-prompt/assemble", async (_assembly, _context, next) => {
        const selected = selection.current;
        const assembled = await next();
        selection.assembled = selected;
        if (!selected) return assembled;
        return {
          ...assembled,
          variables: { ...assembled.variables || {}, provider: selected.provider, model: selected.model }
        };
      }, { prepend: true });
      agentCtx.on("agent/request", async (_payload, next) => {
        const resolved = await next();
        const selected = selection.assembled;
        if (!selected) return resolved;
        const model = state.handle?.agent?.model;
        if (model && typeof model.select === "function") return resolved;
        const { reasoningEffort: _inherited, ...rest } = resolved;
        return {
          ...rest,
          provider: selected.provider,
          model: selected.model,
          ...selected.reasoningEffort === void 0 ? {} : { reasoningEffort: selected.reasoningEffort }
        };
      }, { prepend: true });
      return true;
    } catch (error) {
      host.log?.("\u5B89\u88C5\u6A21\u578B\u9009\u62E9\u5931\u8D25: " + String(error?.message || error));
      return false;
    }
  }
  function commitSelection(state, selection) {
    const signature = [selection.provider || "", selection.model || "", selection.reasoningEffort || ""].join("|");
    if (state.selected === signature) return;
    state.selected = signature;
    state.selection = state.selection || { current: void 0, assembled: void 0 };
    state.selection.current = { ...selection };
    if (applyModelToAgent(state, selection)) return;
    try {
      state.handle?.agent?.session?.append?.("model/selection", { ...selection });
    } catch {
    }
  }
  function applyModelToAgent(state, selection) {
    const model = state.handle?.agent?.model;
    if (!model || typeof model.select !== "function") return false;
    if (!selection?.provider || !selection?.model) return false;
    try {
      model.select({
        provider: selection.provider,
        model: selection.model,
        ...selection.reasoningEffort === void 0 ? {} : { reasoningEffort: selection.reasoningEffort }
      });
      return true;
    } catch (error) {
      host.log?.("\u5199\u6A21\u578B\u9009\u62E9\u5931\u8D25: " + String(error?.message || error));
      return false;
    }
  }
  async function bindingFile(id) {
    return join6(host.mapDir(id), "mindmap", BINDING);
  }
  async function readBinding(id) {
    try {
      return JSON.parse(await readFile5(await bindingFile(id), "utf8"));
    } catch {
      return null;
    }
  }
  async function writeBinding(id, data) {
    const file = await bindingFile(id);
    await mkdir5(join6(host.mapDir(id), "mindmap"), { recursive: true });
    const tmp = file + ".tmp";
    await writeFile5(tmp, JSON.stringify(data, null, 2), "utf8");
    await renameFile(tmp, file);
  }
  async function patchBinding(id, patch) {
    const current = await readBinding(id) || {};
    const next = { ...current, ...patch || {} };
    await writeBinding(id, next);
    return next;
  }
  async function renameFile(from, to) {
    const { rename: rename5 } = await import("node:fs/promises");
    await rename5(from, to);
  }
  async function noteError(id, error) {
    const message = String(error?.message || error).slice(0, 500);
    host.log?.(`[map ${id}] ${message}`);
    try {
      const binding = await readBinding(id) || {};
      await writeBinding(id, { ...binding, lastError: message, lastErrorAt: (/* @__PURE__ */ new Date()).toISOString() });
    } catch {
    }
    return message;
  }
  async function ensureWorkspace() {
    const registry = service("workspaceRegistry");
    if (!registry || typeof registry.create !== "function") return null;
    const dir = host.workspaceDir();
    await mkdir5(dir, { recursive: true });
    let workspace = null;
    try {
      workspace = await registry.resolveByPath?.(dir) || null;
    } catch {
      workspace = null;
    }
    if (!workspace) workspace = await registry.create(dir, WORKSPACE_TITLE);
    return workspace;
  }
  async function attachWorkspace(id, sessionId) {
    const workspace = await ensureWorkspace();
    if (!workspace) return "";
    const registry = service("workspaceRegistry");
    try {
      await registry?.unarchiveSession?.(sessionId);
    } catch {
    }
    await workspace.attachSession(sessionId);
    return workspace.id || "";
  }
  async function archiveSession(sessionId) {
    try {
      await service("workspaceRegistry")?.archiveSession?.(sessionId, { stopActivity: true });
      return true;
    } catch (error) {
      host.log?.(`\u5F52\u6863\u4F1A\u8BDD ${sessionId} \u5931\u8D25\uFF1A` + String(error?.message || error));
      return false;
    }
  }
  async function syncTitle(id, handle = states.get(id)?.handle) {
    let title = "";
    try {
      const doc = await host.readDoc(id);
      title = String(doc.title || "\u672A\u547D\u540D\u5BFC\u56FE");
    } catch {
      return;
    }
    const titles = service("sessionTitle");
    if (titles && typeof titles.rename === "function" && handle?.agent?.session) {
      try {
        titles.rename(handle.agent.session, title);
      } catch {
      }
    }
  }
  function readTool(id, state) {
    return {
      name: "mindmap_read",
      description: "\u8BFB\u53D6\u5F53\u524D\u5BFC\u56FE\u3002\u4E0D\u7ED9 cardId \u65F6\u8FD4\u56DE\u5361\u7247\u6E05\u5355\uFF08id | \u7EA7\u522B | \u9996\u884C\uFF09\uFF1A\u9ED8\u8BA4\u524D 120 \u5F20\uFF0C\u56FE\u5927\u5C31\u7528 offset \u7FFB\u9875\u3001\u7528 query \u6309\u5173\u952E\u8BCD\u627E\u5361\uFF08\u65B0\u5EFA\u5361\u4E4B\u524D\u5148 query \u4E00\u4E0B\uFF0C\u514D\u5F97\u91CD\u590D\u9020\u5361\uFF09\uFF1B\u7ED9\u4E86 cardId \u8FD4\u56DE\u90A3\u5F20\u5361\u7684\u5168\u6587\u3001\u6807\u7B7E\u3001\u56FE\u89E3\u3001\u7528\u6237\u6536\u8FDB\u5361\u7247\u7684\u8BB2\u89E3\uFF0C\u4EE5\u53CA\u5B83\u7684\u7236\u5361/\u5B50\u5361\u4E0E\u76F8\u5173\u8FDE\u7EBF\u3002\u4E00\u5F20\u753B\u5E03\u4E0A\u53EF\u80FD\u6709\u597D\u51E0\u68F5\u4E92\u4E0D\u76F8\u5E72\u7684\u5BFC\u56FE\u6811\uFF0C\u6E05\u5355\u4E0E\u641C\u7D22\u9ED8\u8BA4\u53EA\u7ED9\u5F53\u524D\u8FD9\u68F5\u3002",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          cardId: { type: "string", description: "\u8981\u770B\u5168\u6587\u7684\u5361\u7247 id\uFF0C\u7701\u7565\u5219\u770B\u6E05\u5355 / \u641C\u7D22" },
          query: { type: "string", description: "\u6309\u5173\u952E\u8BCD\u627E\u5361\uFF08\u5339\u914D\u6B63\u6587\uFF09\uFF0C\u8FD4\u56DE\u547D\u4E2D\u7684\u5361 id \u4E0E\u9996\u884C\uFF1B\u7ED9\u4E86\u5B83\u5C31\u5FFD\u7565 offset" },
          offset: { type: "integer", description: "\u6E05\u5355\u4ECE\u7B2C\u51E0\u5F20\u5F00\u59CB\uFF0C\u9ED8\u8BA4 0" },
          limit: { type: "integer", description: "\u8FD9\u4E00\u9875\u5217\u51FA\u591A\u5C11\u5F20\uFF0C\u9ED8\u8BA4 120\u3001\u6700\u591A 200" },
          scope: {
            type: "string",
            enum: ["tree", "all"],
            description: "tree\uFF08\u9ED8\u8BA4\uFF09= \u53EA\u770B\u5F53\u524D\u9009\u4E2D\u5361\u7247\u6240\u5728\u7684\u90A3\u68F5\u5BFC\u56FE\u6811\uFF1Ball = \u6574\u5F20\u753B\u5E03\uFF08\u7528\u6237\u660E\u786E\u8981\u770B\u5168\u56FE\u65F6\uFF09"
          }
        }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: { text: { type: "string" } },
          required: ["text"]
        },
        render: (_args, value) => [{ type: "text", text: String(value.text || "") }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const doc = await host.readDoc(id);
        const materials = await host.listMaterials(id);
        const cardId = String(args?.cardId || "").trim();
        const query = String(args?.query || "").trim();
        const scope = state?.scopeFocus?.length ? treeScope(doc, state.scopeFocus) : null;
        const whole = !scope || String(args?.scope || "").toLowerCase() === "all";
        if (!cardId) {
          const all = doc.cards || [];
          const inside = whole ? all : all.filter((card2) => scope.ids.has(card2.id));
          const searched = whole ? all : all.filter((card2) => scope.allIds.has(card2.id));
          const heading = whole ? `\u5BFC\u56FE\u300C${doc.title}\u300D\uFF0C${all.length} \u5F20\u5361\u3001${(doc.edges || []).length} \u6761\u8FDE\u7EBF\u3002` : `\u5BFC\u56FE\u300C${doc.title}\u300D\uFF0C\u672C\u6B21\u53EA\u770B\u7528\u6237\u6B63\u770B\u7740\u7684\u90A3\u5F20\u5361\u6240\u5728\u7684\u5BFC\u56FE\u6811\uFF1A${inside.length} \u5F20\u5361\uFF08\u6574\u5F20\u753B\u5E03 ${all.length} \u5F20\u3001${scope.trees.length} \u68F5\u5BFC\u56FE\u6811\uFF09\u3002`;
          if (query) {
            const lower = query.toLowerCase();
            const hits = searched.filter((card2) => String(card2.text || "").toLowerCase().includes(lower)).slice(0, 20);
            if (!hits.length) {
              return {
                text: `\u6CA1\u6709\u54EA\u5F20\u5361\u63D0\u5230\u300C${query}\u300D\u3002\u6362\u77ED\u4E00\u70B9\u7684\u8BCD\u8BD5\u8BD5\uFF0C\u6216\u8005\u7528 offset \u7FFB\u5361\u7247\u6E05\u5355\u3002` + (whole ? "" : `
\uFF08\u8FD9\u6B21\u53EA\u5728\u9009\u4E2D\u7684\u8FD9\u68F5\u5BFC\u56FE\u6811\u91CC\u627E\uFF1B\u6574\u5F20\u753B\u5E03\u8FD8\u6709 ${scope.otherTrees} \u68F5\u522B\u7684\u6811\uFF0C\u7528\u6237\u8981\u5168\u56FE\u65F6\u4F20 scope:"all"\u3002\uFF09`)
              };
            }
            const lines2 = hits.map((card2) => {
              const raw = String(card2.text || "").replace(/\s+/g, " ");
              const at = raw.toLowerCase().indexOf(lower);
              const snippet = at >= 0 ? raw.slice(Math.max(0, at - 24), at + query.length + 24) : "";
              return `${cardLine2(card2)}${snippet ? "\n    \u547D\u4E2D\uFF1A\u2026" + snippet + "\u2026" : ""}`;
            });
            return {
              text: `${heading}
\u63D0\u5230\u300C${query}\u300D\u7684\u5361\u7247\uFF08${hits.length} \u5F20\uFF0C\u5728\u8FD9 ${searched.length} \u5F20\u91CC\uFF09\uFF1A
${lines2.join("\n")}`
            };
          }
          const limit = Math.min(200, Math.max(20, Number(args?.limit) || MAX_OUTLINE));
          const offset = Math.max(0, Number(args?.offset) || 0);
          const page = inside.slice(offset, offset + limit);
          const lines = page.map(cardLine2);
          const more = offset + page.length < inside.length ? `
\u2026\u2026 \u8FD8\u6709 ${inside.length - offset - page.length} \u5F20\uFF0C\u4E0B\u4E00\u6279 offset=${offset + page.length}` : "";
          const parts = [
            heading,
            `\u3010\u5361\u7247\u3011(id | \u7EA7\u522B | \u9996\u884C \u2014\u2014 \u672C\u9875 ${offset + 1}\u2013${offset + page.length})
${lines.join("\n")}${more}`
          ];
          if (!whole) {
            const strays = strayBlock(doc, scope);
            if (strays) parts.push(strays);
            parts.push(otherTreesLine(scope));
          }
          parts.push("\u3010\u6750\u6599\u3011\n" + materialSummary(materials));
          return { text: parts.filter(Boolean).join("\n\n") };
        }
        const card = (doc.cards || []).find((c) => c.id === cardId);
        if (!card) return { text: `\u6CA1\u6709 id \u4E3A ${cardId} \u7684\u5361\u7247\u3002\u5148\u7528 mindmap_read \u770B\u6E05\u5355\u3002` };
        const edges = doc.edges || [];
        const isTrunk = (e) => e.kind !== "related" && e.kind !== "branch";
        const parents = edges.filter((e) => isTrunk(e) && e.to === cardId).map((e) => e.from);
        const children = edges.filter((e) => isTrunk(e) && e.from === cardId).map((e) => e.to);
        const branches = edges.filter((e) => !isTrunk(e) && (e.from === cardId || e.to === cardId));
        const byId = new Map((doc.cards || []).map((c) => [c.id, c]));
        const nameOf = (cid) => {
          const hit = byId.get(cid);
          return hit ? `${cid}\uFF08${firstLine2(hit)}\uFF09` : cid;
        };
        const chain = [];
        const seen = /* @__PURE__ */ new Set([cardId]);
        let cursor = parents[0];
        while (cursor && !seen.has(cursor) && chain.length < 4) {
          seen.add(cursor);
          chain.unshift(cursor);
          cursor = edges.find((e) => isTrunk(e) && e.to === cursor)?.from;
        }
        const branchLines = branches.map((edge) => {
          const type = BRANCH_TYPES.find((item) => item.id === edge.type);
          const kind = type ? type.name : edge.kind === "related" ? "\u5173\u8054" : "\u652F\u7EBF";
          const other = edge.from === cardId ? edge.to : edge.from;
          const arrow = edge.from === cardId ? "\u2192" : "\u2190";
          return `- ${kind}${edge.label ? "\uFF08" + edge.label + "\uFF09" : ""}\uFF1A${arrow} ${nameOf(other)}`;
        });
        const nearIds = [.../* @__PURE__ */ new Set([...parents, ...children, ...branches.map((e) => e.from === cardId ? e.to : e.from)])].slice(0, 4);
        const nearBody = nearIds.map((cid) => {
          const hit = byId.get(cid);
          if (!hit) return "";
          const body = String(hit.text || "").replace(/^#{1,6}\s*/, "").replace(/\n+/g, " ").trim();
          return `- ${cid}\uFF08${firstLine2(hit)}\uFF09\uFF1A${body.slice(0, 160)}`;
        }).filter(Boolean);
        const text = [
          `\u5361\u7247 ${card.id}\uFF08L${card.level || 0}${isFigureCard(card) ? "\uFF0C\u56FE\u89E3\u5361" : ""}\uFF09`,
          "---",
          String(card.text || ""),
          "---",
          card.tags?.length ? `\u6807\u7B7E\uFF1A${card.tags.join("\u3001")}` : "",
          // 图的路径要说出来：模型得知道自己正在讲一张有图的卡（图本身随消息附上）
          isFigureCard(card) ? `\u56FE\u89E3\uFF1A${card.image}${/\.svg$/i.test(String(card.image)) ? "\uFF08AI \u81EA\u7ED8\u793A\u610F\u56FE\uFF09" : ""}` : "",
          // 用户「收进讲解」的内容是这张卡的一部分，讲的时候要接得上（默认它对；要纠正就说清哪里不对）
          card.note ? `\u8BB2\u89E3\uFF08\u7528\u6237\u6536\u8FDB\u6765\u7684\u539F\u8BDD\uFF0C\u63A5\u7740\u5B83\u8BB2\u3001\u522B\u91CD\u590D\uFF09\uFF1A
${String(card.note).slice(0, 800)}` : "",
          `\u4E3B\u5E72 \xB7 \u7236\u5361\uFF1A${parents.length ? parents.map(nameOf).join("\u3001") : "\uFF08\u65E0\uFF0C\u662F\u6839\u5361\uFF09"}`,
          `\u4E3B\u5E72 \xB7 \u5B50\u5361\uFF1A${children.length ? children.map(nameOf).join("\u3001") : "\uFF08\u65E0\uFF09"}`,
          chain.length ? `\u4E3B\u5E72 \xB7 \u7956\u5148\u94FE\uFF1A${chain.map(nameOf).join(" \u2192 ")} \u2192 ${card.id}` : "",
          branchLines.length ? `\u652F\u7EBF\uFF08${branchLines.length} \u6761\uFF09\uFF1A
${branchLines.join("\n")}` : "\u652F\u7EBF\uFF1A\uFF08\u65E0\uFF09",
          nearBody.length ? `\u76F8\u90BB\u5361\u7247\u6B63\u6587\uFF08\u8BB2\u7684\u65F6\u5019\u53EF\u4EE5\u7ED3\u5408\uFF09\uFF1A
${nearBody.join("\n")}` : ""
        ].filter(Boolean).join("\n");
        return { text };
      }
    };
  }
  function applyTool(id, state) {
    return {
      name: "mindmap_apply",
      description: '\u5F80\u5F53\u524D\u5BFC\u56FE\u91CC\u6279\u91CF\u52A0\u5361\u7247\u548C\u8FDE\u7EBF\u3002cards \u662F\u5FC5\u586B\u6570\u7EC4\uFF0C\u6BCF\u5F20\u5361\u7528 key \u505A\u672C\u6279\u4E34\u65F6\u6807\u8BC6\uFF0Cparent \u6307\u5411\u7236\u5361\u7684 key \u6216\u5DF2\u6709\u5361\u7247 id\uFF1B\u6807\u9898\u5361\u5728 text \u91CC\u7528 # / ## / ### \u5F00\u5934\u3002\u5C42\u6B21\u6309\u300C\u8C01\u89E3\u91CA\u8C01\u300D\u5199\uFF1A\u6CE8\u3001\u63A8\u8BBA\u3001\u4F8B\u9898\u3001\u6613\u9519\u70B9\u7684 parent \u6307\u5411\u5B83\u4EEC\u89E3\u91CA\u7684\u90A3\u5F20\u5361\uFF08\u6B63\u6587\u5361\u4E5F\u80FD\u5F53\u7236\u5361\uFF0C\u4E0D\u8981\u5168\u6302\u5230\u7AE0\u6807\u9898\u4E0B\uFF09\uFF1B\u540C\u4E00\u5C42\u6247\u51FA\u8D85\u8FC7 6 \u5F20\u5C31\u5148\u6311\u4E00\u5F20\u9886\u5934\u5361\u3002\u505A\u56FE\u89E3\u5361\uFF1Afigure \u586B material_read \u91CC\u56FE\u5E93\u7684\u7F16\u53F7 [n]\uFF1B\u53EA\u60F3\u53D6\u56FE\u91CC\u7684\u4E00\u5757\u5C31\u518D\u52A0 figureCrop\uFF080\u20131 \u5F52\u4E00\u5316\u77E9\u5F62\uFF09\uFF1B\u6750\u6599\u91CC\u6CA1\u6709\u5BF9\u53E3\u7684\u56FE\u624D\u7528 svg \u81EA\u5DF1\u753B\u3002\u505A\u9898\u89E3\u5361\uFF1A\u6750\u6599\u91CC\u7684\u4F8B\u9898 / \u7EC3\u4E60\u9898\u505A\u6210\u4E00\u5BF9\u2014\u2014\u9898\u76EE\u5361 tags:["\u9898\u89E3"]\uFF0C\u7B54\u6848\u5361 tags:["\u9898\u89E3"] \u4E14 parent:"none"\uFF08\u4E0D\u6302\u4E3B\u5E72\u3001\u53EA\u8FDE\u652F\u7EBF\uFF09\uFF0C\u518D\u7528 edges \u52A0 {"kind":"branch","type":"answer"} \u4ECE\u9898\u76EE\u5361\u8FDE\u5230\u7B54\u6848\u5361\u3002\u5199\u5165\u8D70 revision \u4E50\u89C2\u9501\uFF0C\u51B2\u7A81\u4F1A\u81EA\u52A8\u91CD\u8BFB\u91CD\u8BD5\u3002',
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          mode: { type: "string", enum: ["merge", "new"], description: "merge=\u5E76\u5165\u73B0\u6709\u4F53\u7CFB\uFF08\u9ED8\u8BA4\uFF09\uFF1Bnew=\u53E6\u8D77\u4E00\u5957\u4F53\u7CFB" },
          attachTo: { type: "string", description: "\u6574\u6279\u65B0\u5361\u6302\u5230\u54EA\u5F20\u5DF2\u5B58\u5728\u7684\u5361\u4E0B\uFF0C\u7701\u7565\u5219\u6302\u5728\u5F53\u524D\u8FD9\u68F5\u5BFC\u56FE\u6811\u7684\u6839\u5361\u4E0B" },
          reason: { type: "string", description: "\u4E00\u53E5\u8BDD\u8BF4\u660E\u4E3A\u4EC0\u4E48\u8FD9\u6837\u7EC4\u7EC7\uFF0C\u4F1A\u663E\u793A\u7ED9\u7528\u6237" },
          cards: {
            type: "array",
            description: "\u8981\u65B0\u589E\u7684\u5361\u7247\uFF0C\u6700\u591A 120 \u5F20\uFF08\u8D85\u51FA\u90E8\u5206\u4E0D\u4F1A\u5199\u5165\uFF0C\u4F1A\u544A\u8BC9\u4F60\u5C11\u4E86\u591A\u5C11\uFF09",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                key: { type: "string", description: "\u672C\u6279\u5185\u7684\u4E34\u65F6\u952E\uFF0C\u4F9B parent / edges \u5F15\u7528" },
                parent: {
                  type: "string",
                  description: '\u7236\u5361\u7684 key \u6216\u5DF2\u6709\u5361\u7247 id\uFF1B\u5199 "none" = \u4E0D\u6302\u4E3B\u5E72\uFF08\u9898\u89E3\u7684\u7B54\u6848\u5361\u5C31\u8FD9\u6837\uFF0C\u53EA\u9760\u4E00\u6761\u89E3\u7B54\u652F\u7EBF\u8FDE\u5230\u9898\u76EE\u5361\uFF09'
                },
                text: {
                  type: "string",
                  description: "\u5361\u7247\u6B63\u6587\uFF1B\u6807\u9898\u5361\u7528 # / ## / ### \u5F00\u5934\u3002\u4E00\u5F20\u5361\u53EA\u8BB2\u4E00\u4E2A\u70B9\uFF1A\u9996\u884C \u226440 \u5B57\u3001\u5168\u6587 \u2264100 \u5B57\uFF0C\u5185\u5BB9\u591A\u4E86\u62C6\u6210\u5B50\u5361\uFF0C\u4E0D\u8981\u5199\u6BB5\u843D"
                },
                level: { type: "integer", description: "0=\u666E\u901A\u5361\uFF0C1..3=\u6807\u9898\uFF1B\u901A\u5E38\u7531 text \u91CC\u7684\u4E95\u53F7\u63A8\u65AD\uFF0C\u4E0D\u5FC5\u7ED9" },
                tags: {
                  type: "array",
                  items: { type: "string", enum: CARD_TAGS },
                  description: "\u5361\u7247\u6807\u7B7E\uFF1B\u9898\u89E3\u5361\uFF08\u4F8B\u9898 / \u7EC3\u4E60\u9898\uFF09\u7684\u9898\u76EE\u5361\u548C\u7B54\u6848\u5361\u90FD\u6253\u300C\u9898\u89E3\u300D"
                },
                figure: {
                  type: "integer",
                  description: "\u6750\u6599\u56FE\u5E93\u7F16\u53F7\uFF08material_read \u91CC [n] \u7684 n\uFF0C1 \u8D77\uFF09\u3002\u7ED9\u4E86\u5C31\u505A\u6210\u56FE\u89E3\u5361\uFF1B\u6750\u6599\u91CC\u6CA1\u6709\u5BF9\u53E3\u7684\u56FE\u624D\u7528 svg"
                },
                figureCaption: { type: "string", description: "\u56FE\u89E3\u5361\u7684\u56FE\u6CE8\uFF0C\u4E00\u53E5\u8BDD\u8BF4\u6E05\u8FD9\u5F20\u56FE\u8BB2\u4EC0\u4E48" },
                figureCrop: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    x: { type: "number", description: "\u5DE6\u8FB9\u754C\uFF0C0\u20131\uFF08\u76F8\u5BF9\u539F\u56FE\u5BBD\uFF09" },
                    y: { type: "number", description: "\u4E0A\u8FB9\u754C\uFF0C0\u20131\uFF08\u76F8\u5BF9\u539F\u56FE\u9AD8\uFF09" },
                    w: { type: "number", description: "\u5BBD\u5EA6\uFF0C0\u20131" },
                    h: { type: "number", description: "\u9AD8\u5EA6\uFF0C0\u20131" }
                  },
                  required: ["x", "y", "w", "h"],
                  description: "\u53EA\u53D6\u6750\u6599\u56FE\u7684\u67D0\u4E00\u5757\u65F6\u7528\uFF1A\u5F52\u4E00\u5316\u77E9\u5F62\uFF080\u20131\uFF09\u3002\u6574\u5F20\u56FE\u5C31\u7528 figure\u3001\u4E0D\u8981\u7ED9\u8FD9\u4E2A\u3002\u533A\u57DF\u5C0F\u4E8E 40\xD740 \u50CF\u7D20\u4F1A\u88AB\u62D2\u7EDD"
                },
                svg: {
                  type: "string",
                  description: '\u81EA\u5DF1\u753B\u7684\u793A\u610F\u56FE\uFF1A\u5B8C\u6574\u7684 <svg viewBox="0 0 W H">\u2026</svg> \u6807\u8BB0\uFF0C\u4E0D\u7528\u811A\u672C\u3001\u5916\u94FE\u3001foreignObject\u3002\u53EA\u5728\u6750\u6599\u91CC\u6CA1\u6709\u53EF\u7528\u56FE\u65F6\u4F7F\u7528\uFF0C\u56FE\u6CE8\u91CC\u8981\u5199\u300CAI \u751F\u6210\u793A\u610F\u56FE\u300D'
                }
              },
              required: ["text"]
            }
          },
          edges: {
            type: "array",
            description: "\u989D\u5916\u7684\u8DE8\u5206\u652F\u8FDE\u7EBF\uFF08\u6811\u5F62\u7236\u5B50\u5173\u7CFB\u7531 parent \u81EA\u52A8\u751F\u6210\uFF0C\u4E0D\u7528\u91CD\u590D\u5199\uFF09",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                from: { type: "string", description: "\u8D77\u70B9 key \u6216\u5361\u7247 id" },
                to: { type: "string", description: "\u7EC8\u70B9 key \u6216\u5361\u7247 id" },
                kind: {
                  type: "string",
                  enum: ["tree", "branch", "related"],
                  description: "branch / related = \u8DE8\u5206\u652F\u7684\u652F\u7EBF\uFF08\u9ED8\u8BA4\uFF09\uFF1Btree = \u4E3B\u5E72\uFF08\u7236\u5B50\uFF0C\u4E00\u822C\u7531 parent \u81EA\u52A8\u751F\u6210\uFF0C\u4E0D\u5FC5\u624B\u5199\uFF09"
                },
                type: {
                  type: "string",
                  enum: BRANCH_TYPES.map((t) => t.id),
                  description: "\u652F\u7EBF\u79CD\u7C7B\uFF1Aderive \u63A8\u5BFC / compare \u5BF9\u6BD4 / example \u4E3E\u4F8B / answer \u89E3\u7B54\uFF08\u9898\u76EE \u2192 \u7B54\u6848\uFF0C\u5355\u5411\uFF09/ relate \u5173\u8054\uFF1Bkind \u4E0D\u662F tree \u65F6\u7528\u5B83"
                },
                label: { type: "string", description: "\u8FDE\u7EBF\u4E0A\u7684\u77ED\u6807\u7B7E\uFF0C\u6700\u591A 12 \u5B57" }
              },
              required: ["from", "to"]
            }
          }
        },
        required: ["cards"]
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            text: { type: "string" },
            revision: { type: "string" },
            cards: { type: "integer" },
            edges: { type: "integer" }
          },
          required: ["text", "cards", "edges"]
        },
        render: (_args, value) => [{ type: "text", text: String(value.text || "") }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const plan = {
          mode: args?.mode === "new" ? "new" : "merge",
          // 画布上可能有好几棵导图树：没指定父卡就挂当前这棵的根卡，别把新卡挂到别的树下面
          attachTo: String(args?.attachTo || "").trim() || state?.scopeRoot || void 0,
          reason: args?.reason,
          cards: Array.isArray(args?.cards) ? args.cards : [],
          edges: Array.isArray(args?.edges) ? args.edges : []
        };
        if (!plan.cards.length) return { text: "\u6CA1\u6709\u8981\u52A0\u7684\u5361\u7247\u3002", cards: 0, edges: 0 };
        const materialImages = (await host.materialImages?.(id) || []).slice();
        const images = materialImages.slice();
        const missing = [];
        let cropped = 0;
        const cards = [];
        for (const raw of plan.cards) {
          const card = { ...raw };
          const markup = String(card.svg || "").trim();
          if (markup) {
            const saved = await host.saveGeneratedAsset(id, markup);
            images.push(saved);
            card.figure = images.length;
            if (!card.figureCaption) card.figureCaption = card.text;
          } else if (card.figure !== void 0 && card.figure !== null) {
            const index = Number(card.figure);
            if (!Number.isFinite(index) || index < 1 || index > materialImages.length) {
              missing.push(`${card.key || card.text || "?"} \u7684 figure=${card.figure} \u5728\u56FE\u5E93\u91CC\u4E0D\u5B58\u5728\uFF08\u5171 ${materialImages.length} \u5F20\uFF09`);
              delete card.figure;
              delete card.figureCrop;
            } else if (card.figureCrop) {
              try {
                const piece = await host.cropFigure(id, materialImages[index - 1].rel, card.figureCrop);
                images.push(piece);
                card.figure = images.length;
                cropped += 1;
              } catch (error) {
                missing.push(`${card.key || "?"} \u88C1\u56FE\u5931\u8D25\uFF08${String(error?.message || error)}\uFF09\uFF0C\u6539\u7528\u6574\u5F20\u6750\u6599\u56FE`);
              }
            }
          }
          cards.push(card);
        }
        plan.cards = cards;
        const applied = await host.applyPlanToMap(id, plan, { images });
        const text = [
          `\u5DF2\u5199\u5165 ${applied.cards} \u5F20\u5361\u3001${applied.edges} \u6761\u8FDE\u7EBF\uFF08revision ${applied.revision}\uFF09\u3002`,
          applied.reason ? `\u7406\u7531\uFF1A${applied.reason}` : "",
          applied.ids?.length ? `\u65B0\u5361 id\uFF1A${applied.ids.join(", ")}` : "",
          cropped ? `\u5176\u4E2D ${cropped} \u5F20\u662F\u4ECE\u6750\u6599\u56FE\u91CC\u88C1\u7684\u3002` : "",
          applied.droppedCards || applied.droppedEdges ? `\u8FD9\u4E00\u6B21\u7ED9\u7684\u5185\u5BB9\u8D85\u8FC7\u5355\u6B21\u4E0A\u9650\uFF0C\u5C11\u5199\u4E86 ${applied.droppedCards || 0} \u5F20\u5361 / ${applied.droppedEdges || 0} \u6761\u8FDE\u7EBF\u2014\u2014\u5206\u6279\u518D\u5199\u4E00\u6B21\u3002` : "",
          missing.length ? `\u56FE\u5E93\u7F16\u53F7\u6CA1\u5BF9\u4E0A\uFF08\u5DF2\u6309\u666E\u901A\u5361\u5199\u5165\uFF09\uFF1A
- ${missing.join("\n- ")}` : ""
        ].filter(Boolean).join("\n");
        return { text, revision: applied.revision, cards: applied.cards, edges: applied.edges };
      }
    };
  }
  function updateTool(id) {
    return {
      name: "mindmap_update",
      description: "\u6309 id \u4FEE\u6539\u5DF2\u6709\u5361\u7247\u7684\u5B57\u6BB5\uFF1A\u6B63\u6587 / \u6807\u7B7E / \u7EA7\u522B / \u662F\u5426\u6298\u53E0\u3002\u4E0D\u65B0\u5EFA\u5361\u7247\u3001\u4E0D\u6539\u7ED3\u6784\u4E0E\u4F4D\u7F6E\uFF0C\u4E00\u6B21\u6700\u591A 20 \u5F20\u3002\u53EA\u4F20\u8981\u6539\u7684\u5B57\u6BB5\uFF1B\u6539\u6B63\u6587\u6216\u7EA7\u522B\u65F6\uFF0C\u6B63\u6587\u5F00\u5934\u7684\u4E95\u53F7\u4F1A\u81EA\u52A8\u5BF9\u9F50\u7EA7\u522B\u3002\u5178\u578B\u7528\u9014\uFF1A\u628A\u67D0\u5F20\u5361\u6539\u5199\u5F97\u66F4\u77ED\u3001\u6539\u6807\u9898\u7EA7\u522B\u3001\u8865\u6216\u6E05\u6807\u7B7E\u3002",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          cards: {
            type: "array",
            description: "\u8981\u6539\u7684\u5361\u7247\uFF0C\u6700\u591A 20 \u5F20\uFF1Bid \u5148\u7528 mindmap_read \u62FF",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                id: { type: "string", description: "\u5361\u7247 id" },
                text: {
                  type: "string",
                  description: "\u65B0\u7684\u6B63\u6587\uFF08markdown-lite + $\u516C\u5F0F$\uFF09\uFF1B\u9996\u884C\u4E95\u53F7\u6570\u91CF\u5C31\u662F\u7EA7\u522B\u3002\u6539\u5199\u65F6\u987A\u624B\u6536\u77ED\uFF1A\u9996\u884C \u226440 \u5B57\u3001\u5168\u6587 \u2264100 \u5B57\uFF0C\u957F\u4E86\u62C6\u6210\u5B50\u5361"
                },
                level: { type: "integer", description: "0=\u6B63\u6587\u5361\uFF0C1..3=\u6807\u9898\u7EA7\u522B\uFF08\u4F1A\u540C\u6B65\u6B63\u6587\u4E95\u53F7\uFF09" },
                tags: { type: "array", items: { type: "string", enum: CARD_TAGS }, description: "\u6807\u7B7E\uFF08\u4F20\u7A7A\u6570\u7EC4\u5373\u6E05\u7A7A\uFF09" },
                collapsed: { type: "boolean", description: "\u662F\u5426\u6536\u8D77\u8FD9\u5F20\u5361\u7684\u4E0B\u7EA7" }
              },
              required: ["id"]
            }
          }
        },
        required: ["cards"]
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            text: { type: "string" },
            revision: { type: "string" },
            updated: { type: "integer" },
            skipped: { type: "integer" }
          },
          required: ["text", "revision", "updated", "skipped"]
        },
        render: (_args, value) => [{ type: "text", text: String(value.text || "") }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        return updateCards(host, id, args);
      }
    };
  }
  function findMaterial(materials, needle) {
    const key = String(needle || "").trim();
    if (!key) return null;
    return materials.find((item) => item.id === key) || materials.find((item) => String(item.name || "") === key) || materials.find((item) => String(item.name || "").includes(key)) || null;
  }
  async function sectionsOf(id, material) {
    if (Array.isArray(material?.sections) && material.sections.length) return material.sections;
    const text = String(await host.readMaterial(id, material) || "");
    return buildSections(text);
  }
  function materialListTool(id) {
    return {
      name: "material_list",
      description: "\u5217\u51FA\u8FD9\u5F20\u56FE\u5BFC\u5165\u7684\u6750\u6599\uFF1A\u5B57\u6570\u3001\u9875\u6570\u3001\u6BCF\u4EFD\u6750\u6599\u7684\u7AE0\u8282\u8868\uFF08\u7AE0\u8282\u53F7 + \u6807\u9898 + \u5B57\u6570 + \u9875\u7801\uFF09\u3002\u8981\u770B\u6750\u6599\u5148\u8C03\u5B83\uFF0C\u518D\u7528 material_read \u6309\u7AE0\u8282\u8BFB\uFF0C\u6216 material_search \u627E\u5173\u952E\u8BCD\u3002",
      parameters: { type: "object", additionalProperties: false, properties: {} },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: { text: { type: "string" } },
          required: ["text"]
        },
        render: (_args, value) => [{ type: "text", text: String(value.text || "") }]
      },
      isConcurrencySafe: () => false,
      async execute() {
        const materials = await host.listMaterials(id);
        const images = await host.materialImages?.(id) || [];
        if (!materials.length) return { text: "\u8FD9\u5F20\u56FE\u8FD8\u6CA1\u6709\u5BFC\u5165\u6750\u6599\u3002" };
        const lines = [];
        for (const material of materials) {
          const sections = await sectionsOf(id, material);
          const bits = [
            material.kind,
            material.chars ? material.chars + " \u5B57" : "",
            material.pages ? material.pages + " \u9875" : "",
            (material.images || []).length ? material.images.length + " \u5F20\u56FE" : "",
            material.truncated ? "\u5DF2\u622A\u65AD\uFF08\u53EA\u5B58\u4E86\u524D " + material.chars + " \u5B57\uFF09" : !material.fullChars && material.chars >= 2e4 ? "\u65E7\u7248\u5BFC\u5165\uFF08\u53EF\u80FD\u53EA\u5B58\u4E86\u524D 2 \u4E07\u5B57\uFF0C\u91CD\u65B0\u5BFC\u5165\u53EF\u8BFB\u5168\u6587\uFF09" : ""
          ].filter(Boolean);
          lines.push(`- \u300C${material.name}\u300D\uFF08${bits.join(" \xB7 ")}\uFF09id=${material.id}\uFF0C\u5171 ${sections.length} \u8282`);
          const shown = sections.slice(0, 60);
          for (const section of shown) {
            lines.push(`    ${section.i}. ${section.title}\uFF08${section.chars} \u5B57${section.page ? " \xB7 \u7B2C " + section.page + " \u9875" : ""}\uFF09`);
          }
          if (sections.length > shown.length) lines.push(`    \u2026\u2026 \u8FD8\u6709 ${sections.length - shown.length} \u8282`);
        }
        return {
          text: `\u5DF2\u5BFC\u5165 ${materials.length} \u4EFD\u6750\u6599\u3001${images.length} \u5F20\u56FE\uFF1A
${lines.join("\n")}

` + (images.length ? `\u3010\u6750\u6599\u56FE\u5E93\u3011\uFF08mindmap_apply \u7684 figure \u7F16\u53F7\u5C31\u662F\u5B83\uFF09
${imageGallery(images)}

` : "") + "\u8BFB\u67D0\u4E00\u8282\uFF1Amaterial_read { material, section }\uFF1B\u627E\u67D0\u4E2A\u8BCD\uFF1Amaterial_search { query }\u3002"
        };
      }
    };
  }
  function materialSearchTool(id) {
    return {
      name: "material_search",
      description: "\u5728\u6750\u6599\u6B63\u6587\u91CC\u641C\u5173\u952E\u8BCD\uFF0C\u8FD4\u56DE\u547D\u4E2D\u5904\u7684\u539F\u6587\u6BB5\u843D\uFF08\u542B\u4E0A\u4E0B\u6587\uFF09\u3002\u95EE\u7EC6\u8282\u3001\u8981\u5F15\u7528\u539F\u6587\u65F6\u7528\u5B83\u2014\u2014\u6BD4\u6574\u4EFD\u8BFB\u7701\u5F97\u591A\u3002\u641C\u4E0D\u5230\u4F1A\u660E\u8BF4\uFF0C\u53EF\u4EE5\u6362\u4E2A\u66F4\u77ED\u7684\u5173\u952E\u8BCD\u518D\u8BD5\u3002",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", description: "\u5173\u952E\u8BCD\u6216\u77ED\u8BED\uFF082\u201320 \u5B57\u6700\u597D\uFF1B\u6574\u53E5\u641C\u4E0D\u5230\u4F1A\u81EA\u52A8\u622A\u77ED\u518D\u8BD5\uFF09" }
        },
        required: ["query"]
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: { text: { type: "string" } },
          required: ["text"]
        },
        render: (_args, value) => [{ type: "text", text: String(value.text || "") }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const needle = String(args?.query || "").trim();
        if (!needle) return { text: "query \u662F\u7A7A\u7684\u3002" };
        const materials = await host.listMaterials(id);
        if (!materials.length) return { text: "\u8FD9\u5F20\u56FE\u8FD8\u6CA1\u6709\u5BFC\u5165\u6750\u6599\u3002" };
        const items = [];
        for (const material of materials) {
          const text = String(await host.readMaterial(id, material) || "");
          if (text) items.push({ name: material.name, text });
        }
        const found = searchMaterials(items, [needle], { limit: 6, window: 400, maxChars: 4e3 });
        if (!found.text) {
          return { text: `\u5728 ${items.length} \u4EFD\u6750\u6599\u91CC\u6CA1\u6709\u641C\u5230\u300C${needle}\u300D\u3002\u6362\u4E2A\u66F4\u77ED\u7684\u5173\u952E\u8BCD\uFF0C\u6216\u5148\u7528 material_list \u770B\u7AE0\u8282\u540D\u3002` };
        }
        return { text: `\u641C\u5230 ${found.hits} \u5904\uFF08\u539F\u6587\u6458\u5F55\uFF0C\u5F15\u7528\u4EE5\u5B83\u4E3A\u51C6\uFF09\uFF1A
${found.text}` };
      }
    };
  }
  function materialReadTool(id) {
    return {
      name: "material_read",
      description: "\u6309\u300C\u7B2C\u51E0\u8282\u300D\u8BFB\u6750\u6599\u6B63\u6587\uFF08\u8282\u53F7\u6765\u81EA material_list\uFF09\u3002\u4E00\u6B21\u6700\u591A 8000 \u5B57\uFF0C\u6CA1\u8BFB\u5B8C\u4F1A\u7ED9\u4E0B\u4E00\u6BB5\u7684 offset\u3002\u4E0D\u7ED9 section \u65F6\u6309 offset/size \u8BFB\u4EFB\u610F\u7247\u6BB5\u3002",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          material: { type: "string", description: "\u6750\u6599\u540D\u6216\u6750\u6599 id" },
          section: { type: "integer", description: "\u7B2C\u51E0\u8282\uFF08material_list \u91CC\u7684\u7F16\u53F7\uFF09\uFF0C\u7701\u7565\u5219\u6309 offset \u8BFB" },
          offset: { type: "integer", description: "\u4ECE\u7B2C\u51E0\u4E2A\u5B57\u5F00\u59CB\uFF08\u7ED9\u4E86 section \u5C31\u662F\u8FD9\u4E00\u8282\u5185\u90E8\u7684\u504F\u79FB\uFF09\uFF0C\u9ED8\u8BA4 0" },
          size: { type: "integer", description: "\u8BFB\u591A\u5C11\u5B57\uFF0C\u9ED8\u8BA4 6000\u3001\u6700\u5927 8000" }
        },
        required: ["material"]
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: { text: { type: "string" } },
          required: ["text"]
        },
        render: (_args, value) => [{ type: "text", text: String(value.text || "") }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const materials = await host.listMaterials(id);
        const material = findMaterial(materials, args?.material);
        if (!material) return { text: `\u6CA1\u6709\u627E\u5230\u6750\u6599\u300C${String(args?.material || "")}\u300D\u3002\u73B0\u6709\uFF1A${materialSummary(materials)}` };
        const text = String(await host.readMaterial(id, material) || "");
        if (!text) return { text: `\u300C${material.name}\u300D\u6CA1\u6709\u53EF\u8BFB\u6B63\u6587\uFF08\u53EF\u80FD\u662F\u56FE\u7247\u6216\u626B\u63CF\u4EF6\uFF09\u3002` };
        const sections = await sectionsOf(id, material);
        const size = Math.min(8e3, Math.max(500, Number(args?.size) || 6e3));
        const wanted = Number(args?.section);
        const section = Number.isFinite(wanted) && wanted > 0 ? sections.find((item) => item.i === wanted) : null;
        if (Number.isFinite(wanted) && wanted > 0 && !section) {
          return { text: `\u6CA1\u6709\u7B2C ${wanted} \u8282\u3002\u8FD9\u4EFD\u6750\u6599\u5171 ${sections.length} \u8282\uFF0C\u7528 material_list \u770B\u76EE\u5F55\u3002` };
        }
        const base = section ? section.from : 0;
        const limitEnd = section ? section.to : text.length;
        const rel = Math.max(0, Number(args?.offset) || 0);
        const from = Math.min(limitEnd, base + rel);
        const to = Math.min(limitEnd, from + size);
        const body = text.slice(from, to);
        if (!body.trim()) return { text: "\u8FD9\u4E00\u6BB5\u662F\u7A7A\u7684\uFF08\u5DF2\u7ECF\u8BFB\u5230\u672B\u5C3E\u4E86\uFF09\u3002" };
        const total = limitEnd - base;
        const head = section ? `\u6750\u6599\u300C${material.name}\u300D\xB7 \u7B2C ${section.i} \u8282\u300C${section.title}\u300D\uFF08\u7B2C ${from - base + 1}\u2013${to - base} \u5B57 / \u5171 ${total} \u5B57\uFF09` : `\u6750\u6599\u300C${material.name}\u300D\uFF08\u7B2C ${from + 1}\u2013${to} \u5B57 / \u5171 ${text.length} \u5B57\uFF09`;
        const more = to < limitEnd ? `

\uFF08\u8FD8\u6CA1\u5B8C\uFF0C\u63A5\u7740\u8BFB\uFF1Amaterial_read { material: "${material.name}", ${section ? "section: " + section.i + ", " : ""}offset: ${to - base} }\uFF09` : "";
        return { text: `${head}
---
${body}${more}` };
      }
    };
  }
  function installScope(agentCtx, id, state, agent) {
    state.selectionHooked = installSelection(agent && agent.ctx || agentCtx, state);
    const report = installAgentTools(agentCtx, [
      readTool(id, state),
      applyTool(id, state),
      updateTool(id),
      materialListTool(id),
      materialSearchTool(id),
      materialReadTool(id)
    ]);
    if (report.installed < report.total) host.log?.("\u4E13\u5C5E\u5DE5\u5177\u6CA1\u6302\u5168 \u2014 " + describeReport(report));
    const prompt = serviceOf(agentCtx, "systemPrompt");
    if (prompt?.section) {
      try {
        prompt.section({ name: "mindmap-agent", order: 10, text: SYSTEM_PROMPT });
      } catch (error) {
        host.log?.("\u6CE8\u518C\u63D0\u793A\u8BCD\u5931\u8D25: " + String(error?.message || error));
      }
    }
  }
  async function resumeOrBorrow(agents, sessionId, agentOptions, setup) {
    let lastError = null;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const handle = await agents.resume({ resumeSessionId: sessionId, agentOptions, setup });
        return { handle, borrowed: false };
      } catch (error) {
        lastError = error;
        const message = String(error?.message || error);
        if (!/already owned|active write handle/i.test(message)) break;
        const running2 = agents.get?.(sessionId);
        if (running2) return { handle: { agent: running2, borrowed: true }, borrowed: true };
        await sleep(120 * (attempt + 1));
      }
    }
    const running = agents.get?.(sessionId);
    if (running) return { handle: { agent: running, borrowed: true }, borrowed: true };
    throw lastError || new Error("\u6062\u590D\u4F1A\u8BDD\u5931\u8D25");
  }
  async function ensure(id) {
    const liveState = states.get(id);
    if (liveState?.handle) return liveState;
    const agents = service("agents");
    if (!agents || typeof agents.create !== "function") throw new Error("\u5BBF\u4E3B\u6CA1\u6709 agents \u670D\u52A1\uFF0C\u65E0\u6CD5\u5EFA\u771F\u4F1A\u8BDD");
    const cwd = host.workspaceDir();
    await mkdir5(cwd, { recursive: true });
    await mkdir5(join6(host.mapDir(id), "mindmap"), { recursive: true });
    const binding = await readBinding(id) || {};
    const state = {
      handle: null,
      sessionId: "",
      turns: Number(binding.turns) || 0,
      effort: binding.effort || "off",
      // 当前选择：建会话前就填好，setup 里的请求覆盖会读它
      selection: { current: void 0, assembled: void 0 },
      // 这条会话里已经发过图的路径：同一张图不重复发（历史里已经有一份，再发只是白花 token）
      figuresSent: /* @__PURE__ */ new Set()
    };
    const agentOptions = await modelOptions(id, state);
    if (agentOptions.reasoningEffort) state.effort = agentOptions.reasoningEffort;
    if (agentOptions.provider && agentOptions.model) {
      state.selection.current = {
        provider: agentOptions.provider,
        model: agentOptions.model,
        ...agentOptions.reasoningEffort ? { reasoningEffort: agentOptions.reasoningEffort } : {}
      };
    }
    const setup = (agentCtx, agent) => installScope(agentCtx, id, state, agent);
    if (binding.sessionId) {
      try {
        const resumed = await resumeOrBorrow(agents, binding.sessionId, agentOptions, setup);
        state.handle = resumed.handle;
        state.borrowed = resumed.borrowed;
        state.sessionId = binding.sessionId;
      } catch (error) {
        state.handle = null;
        await noteError(id, new Error(`\u4F1A\u8BDD ${binding.sessionId} \u6062\u590D\u5931\u8D25\uFF1A` + String(error?.message || error)));
      }
    }
    if (!state.handle && binding.sessionId) {
      await archiveSession(binding.sessionId);
    }
    if (!state.handle) {
      state.sessionId = "session-" + randomUUID();
      try {
        state.handle = await agents.create({
          sessionId: state.sessionId,
          agentOptions,
          meta: { cwd },
          setup
        });
      } catch (error) {
        const detail = "\u5EFA\u4F1A\u8BDD\u5931\u8D25\uFF1A" + String(error?.message || error) + `\uFF08cwd=${cwd}\uFF0C\u6A21\u578B=${agentOptions.provider}/${agentOptions.model}\uFF09`;
        await noteError(id, new Error(detail));
        throw new Error(detail);
      }
      await writeBinding(id, {
        sessionId: state.sessionId,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        turns: 0,
        effort: state.effort
      });
      state.turns = 0;
    }
    if (!state.selectionHooked && state.handle?.agent) {
      state.selectionHooked = installSelection(state.handle.agent.ctx, state);
    }
    if (state.selection.current) commitSelection(state, state.selection.current);
    states.set(id, state);
    await syncTitle(id, state.handle);
    try {
      state.workspaceId = await attachWorkspace(id, state.sessionId);
    } catch (error) {
      await noteError(id, new Error("\u6302\u5DE5\u4F5C\u533A\u5931\u8D25\uFF1A" + String(error?.message || error)));
    }
    return state;
  }
  function collect(session, from) {
    let text = "";
    let tools = 0;
    let reason;
    const end = session.seq;
    for (let seq2 = from; seq2 < end; seq2++) {
      let event;
      try {
        event = session.eventAt(seq2);
      } catch {
        continue;
      }
      if (!event) continue;
      if (event.type === "assistant/message") {
        const joined = (event.data?.message?.content || []).filter((block) => block?.type === "text").map((block) => block.text).join("");
        if (joined.trim()) text = joined;
      } else if (event.type === "tool/call") {
        tools += 1;
      } else if (event.type === "turn/end") {
        reason = event.data?.reason;
      }
    }
    return { text, tools, reason };
  }
  function collectUsage(session, from) {
    const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const end = session.seq;
    for (let seq2 = from; seq2 < end; seq2++) {
      let event;
      try {
        event = session.eventAt(seq2);
      } catch {
        continue;
      }
      const usage = event && event.type === "assistant/message" ? event.data?.usage : null;
      if (!usage) continue;
      total.inputTokens += Number(usage.inputTokens) || 0;
      total.outputTokens += Number(usage.outputTokens) || 0;
      total.cacheReadTokens += Number(usage.cacheReadTokens) || 0;
    }
    return total;
  }
  async function materialImageBlocks(id, limit = 4) {
    const attachments = service("attachments");
    if (!attachments?.saveImage) return { blocks: [], numbers: [] };
    const all = await host.materialImages?.(id) || [];
    const blocks = [];
    const numbers = [];
    for (let index = 0; index < all.length && blocks.length < limit; index++) {
      const img = all[index];
      const viewable = /^image\/(png|jpeg|webp|gif)$/i.test(String(img.mime || "")) || /\.(png|jpe?g|webp|gif)$/i.test(String(img.rel || ""));
      if (!viewable) continue;
      try {
        const bytes = await readFile5(join6(host.mapDir(id), img.rel));
        const saved = await attachments.saveImage({
          data: bytes,
          mediaType: img.mime || "image/png",
          name: String(img.rel || "").split("/").pop() || "material.png"
        });
        blocks.push({ type: "image", attachment: saved });
        numbers.push(index + 1);
      } catch {
      }
    }
    return { blocks, numbers };
  }
  async function cardImageBlocks(id, rels, limit = 2) {
    const attachments = service("attachments");
    if (!attachments?.saveImage) return { blocks: [], names: [], sources: [] };
    const blocks = [];
    const names = [];
    const sources = [];
    const seen = /* @__PURE__ */ new Set();
    for (const rel of Array.isArray(rels) ? rels : []) {
      if (blocks.length >= limit) break;
      const path = String(rel || "").trim();
      if (!path) continue;
      const raster = /\.svg$/i.test(path) ? path.replace(/\.svg$/i, ".png") : path;
      if (seen.has(raster)) continue;
      seen.add(raster);
      const ext = (/\.([a-z0-9]+)$/i.exec(raster) || [])[1] || "";
      const media = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" }[ext.toLowerCase()];
      if (!media) continue;
      if (raster !== path && !existsSync2(join6(host.mapDir(id), raster))) continue;
      try {
        const bytes = await readFile5(join6(host.mapDir(id), raster));
        const saved = await attachments.saveImage({ data: bytes, mediaType: media, name: raster.split("/").pop() || "figure.png" });
        blocks.push({ type: "image", attachment: saved });
        names.push(raster);
        sources.push(path);
      } catch {
      }
    }
    return { blocks, names, sources };
  }
  async function ask(id, text, options = {}) {
    return serial3(id, async () => {
      const state = await ensure(id);
      const agent = state.handle.agent;
      const session = agent.session;
      const doc = await host.readDoc(id);
      const materials = await host.listMaterials(id);
      const from = session.seq;
      const first = state.turns === 0;
      const focusIds = (Array.isArray(options?.focusIds) ? options.focusIds : []).map((value) => String(value || "").trim()).filter(Boolean).slice(0, 3);
      const focus = focusLine(doc, focusIds);
      const scopeIds = (Array.isArray(options?.scopeIds) ? options.scopeIds : []).map((value) => String(value || "").trim()).filter(Boolean).slice(0, 3);
      const scope = treeScope(doc, [...focusIds, ...scopeIds]);
      const scopeKey = scope ? scope.roots.join(",") : "";
      const switched = Boolean(scope) && scopeKey !== String(state.scopeKey || "");
      state.scopeFocus = [...focusIds, ...scopeIds];
      state.scopeKey = scopeKey;
      state.scopeRoot = scope?.rootId || "";
      const focusImages = focusIds.flatMap((cardId) => cardImageRels((doc.cards || []).find((card) => card.id === cardId)));
      const asked = Array.isArray(options?.images) ? options.images.map(String) : [];
      const cards = doc.cards || [];
      const edges = doc.edges || [];
      const context = (first ? [
        `\u5BFC\u56FE\u300C${doc.title}\u300D\uFF0C\u5F53\u524D ${cards.length} \u5F20\u5361\u3001${edges.length} \u6761\u8FDE\u7EBF\u3002` + (scope ? ` \u753B\u5E03\u4E0A\u6709 ${scope.trees.length} \u68F5\u4E92\u4E0D\u76F8\u5E72\u7684\u5BFC\u56FE\u6811\uFF0C\u672C\u6B21\u53EA\u7ED9\u7528\u6237\u6B63\u770B\u7740\u7684\u90A3\u5F20\u5361\u6240\u5728\u7684\u90A3\u4E00\u68F5\uFF08${scope.ids.size} \u5F20\u5361\uFF09\u3002` : ""),
        "",
        "\u3010\u73B0\u6709\u5361\u7247\u3011(id | \u7EA7\u522B | \u9996\u884C)",
        outlineText(doc, MAX_OUTLINE, scope),
        "",
        "\u3010\u5DF2\u5BFC\u5165\u6750\u6599\u3011",
        materialSummary(materials)
      ].join("\n") : switched ? [
        "\uFF08\u7528\u6237\u6362\u5230\u4E86\u53E6\u4E00\u68F5\u5BFC\u56FE\u6811\uFF1A\u8FD9\u662F\u5B83\u73B0\u5728\u7684\u5361\u7247\uFF0C\u4E4B\u524D\u90A3\u68F5\u53EF\u4EE5\u5FD8\u6389\u3002\uFF09",
        "",
        "\u3010\u8FD9\u68F5\u6811\u7684\u5361\u7247\u3011(id | \u7EA7\u522B | \u9996\u884C)",
        outlineText(doc, MAX_OUTLINE, scope)
      ].join("\n") : `\uFF08\u8FD9\u662F\u4E00\u6B21\u8FFD\u95EE\u3002\u5F53\u524D\u5BFC\u56FE ${cards.length} \u5F20\u5361\uFF1B\u9700\u8981\u7EC6\u8282\u5C31 mindmap_read\u3002\uFF09`) + "\n\n\u3010\u5B66\u4E60\u72B6\u6001\u3011" + masteryLine(doc, scope) + (focus ? "\n\n" + focus : "");
      const attached = first ? await materialImageBlocks(id).catch(() => ({ blocks: [], numbers: [] })) : { blocks: [], numbers: [] };
      const pendingFigures = [...asked, ...focusImages].filter((rel) => !state.figuresSent?.has(rel));
      const figures = await cardImageBlocks(id, pendingFigures).catch(() => ({ blocks: [], names: [] }));
      if (figures.names.length) {
        for (const name of figures.names || []) state.figuresSent?.add(name);
        for (const src of figures.sources || []) state.figuresSent?.add(src);
      }
      const blocks = [...attached.blocks, ...figures.blocks];
      const head = context + (attached.blocks.length ? `

\u3010\u6750\u6599\u56FE\u3011\u968F\u6D88\u606F\u9644\u4E0A ${attached.blocks.length} \u5F20\u6750\u6599\u56FE\uFF0C\u5BF9\u5E94\u56FE\u5E93\u7F16\u53F7 ${attached.numbers.map((n) => "[" + n + "]").join(" ")}\u3002` : "") + (figures.blocks.length ? `

\u3010\u5361\u7247\u56FE\u3011\u968F\u6D88\u606F\u9644\u4E0A ${figures.blocks.length} \u5F20\u5361\u7247\u81EA\u5DF1\u7684\u56FE\uFF08${figures.names.join("\u3001")}\uFF09\uFF1A\u5148\u770B\u6E05\u56FE\u4E0A\u753B\u7684\u662F\u4EC0\u4E48\uFF0C\u518D\u8BB2\u5B83\u3002` : "") + // 宿主已经在材料里搜过一轮：命中就给原文，没命中也会明说，别让模型对着"没读过"的材料讲
      (options?.materialHits ? "\n\n" + String(options.materialHits) : "") + "\n\n\u3010\u7528\u6237\u3011" + String(text || "");
      const content = [{ type: "text", text: head }, ...blocks];
      const makeMessage = (parts) => freezeMessage({
        id: randomUUID(),
        role: "user",
        content: parts,
        source: { kind: "user" }
      });
      const message = makeMessage(content);
      let failure = null;
      let stopped = false;
      const disposeError = listenErrors(agent, (error) => {
        failure = error;
      });
      state.turn = { from, startedAt: Date.now(), stopped: false };
      try {
        try {
          agent.followup(message);
        } catch (error) {
          if (content.length > 1) agent.followup(makeMessage([{ type: "text", text: head }]));
          else throw error;
        }
        await Promise.race([
          agent.whenIdle(),
          sleep(ASK_TIMEOUT).then(() => {
            throw new Error(`Agent \u8D85\u8FC7 ${Math.round(ASK_TIMEOUT / 1e3)} \u79D2\u6CA1\u6709\u7ED3\u675F`);
          })
        ]);
      } catch (error) {
        try {
          agent.cancel({ kind: "user" });
        } catch {
        }
        throw error;
      } finally {
        disposeError?.();
        stopped = Boolean(state.turn?.stopped);
        state.turn = null;
      }
      try {
        await service("sessions")?.flush?.(session);
      } catch {
      }
      const outcome = collect(session, from);
      addUsage(host.mapDir(id), collectUsage(session, from)).catch(() => {
      });
      if (!outcome.text.trim() && !stopped && outcome.reason?.kind === "error") {
        const detail = outcome.reason?.error?.message || outcome.reason?.error?.code || "\u6A21\u578B\u8BF7\u6C42\u5931\u8D25";
        throw new Error(await noteError(id, new Error(detail)));
      }
      if (!outcome.text.trim() && !stopped && failure) {
        throw new Error(await noteError(id, new Error(String(failure?.message || failure))));
      }
      state.turns += 1;
      const previous = await readBinding(id) || {};
      writeBinding(id, {
        sessionId: state.sessionId,
        createdAt: previous.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
        turns: state.turns,
        effort: state.effort,
        workspaceId: state.workspaceId || previous.workspaceId || "",
        lastOkAt: (/* @__PURE__ */ new Date()).toISOString()
      }).catch(() => {
      });
      return {
        text: outcome.text,
        tools: outcome.tools,
        turns: state.turns,
        sessionId: state.sessionId,
        stopped
      };
    });
  }
  function listenErrors(agent, onError) {
    const ctx = host.ctx();
    if (!ctx || typeof ctx.on !== "function") return null;
    try {
      return ctx.on("agent/error", (payload) => {
        if (payload?.agent === agent) onError(payload.error);
      });
    } catch {
      return null;
    }
  }
  function progress(id) {
    const state = states.get(id);
    const turn = state?.turn;
    const agent = state?.handle?.agent;
    if (!turn || !agent) return { running: false };
    let snap = { phase: "thinking", action: "", tools: 0, text: "", ended: false };
    try {
      snap = turnSnapshot(agent.session, turn.from);
    } catch {
    }
    if (snap.ended || turn.stopped) return { running: false, stopped: Boolean(turn.stopped) };
    const label = snap.phase === "tool" ? `\u6B63\u5728${snap.action}\u2026` : snap.phase === "writing" ? "\u6B63\u5728\u5199\u2026" : snap.phase === "replying" ? "\u6B63\u5728\u6574\u7406\u56DE\u7B54\u2026" : "\u6B63\u5728\u60F3\u2026";
    return {
      running: true,
      stopped: false,
      elapsedMs: Math.max(0, Date.now() - turn.startedAt),
      phase: snap.phase,
      label,
      tools: snap.tools,
      // 只给最后一小段：让用户知道它刚才说了什么，但不在进度条里播全文
      text: snap.text.slice(-160)
    };
  }
  function stop(id) {
    const state = states.get(id);
    const agent = state?.handle?.agent;
    if (!agent || !state?.turn) return { ok: true, stopped: false, reason: "\u8FD9\u4E00\u8F6E\u5DF2\u7ECF\u7ED3\u675F\u4E86" };
    state.turn.stopped = true;
    try {
      agent.cancel({ kind: "user" });
    } catch (error) {
      state.turn.stopped = false;
      return { ok: false, stopped: false, reason: String(error?.message || error) };
    }
    return { ok: true, stopped: true };
  }
  function forget(id) {
    const state = states.get(id);
    if (!state) return Promise.resolve();
    states.delete(id);
    if (state.borrowed) return Promise.resolve();
    try {
      return Promise.resolve(state.handle?.dispose?.()).catch(() => {
      });
    } catch {
      return Promise.resolve();
    }
  }
  function status(id) {
    const state = states.get(id);
    return {
      live: Boolean(state?.handle),
      sessionId: state?.sessionId || "",
      turns: state?.turns || 0,
      workspaceId: state?.workspaceId || ""
    };
  }
  async function workspaceOf(id) {
    const state = states.get(id);
    if (state?.workspaceId) return state.workspaceId;
    const binding = await readBinding(id) || {};
    return String(binding.workspaceId || "");
  }
  async function repairWorkspace(id) {
    const binding = await readBinding(id) || {};
    if (!binding.sessionId) return "";
    const workspaceId = await attachWorkspace(id, binding.sessionId);
    if (workspaceId && binding.workspaceId !== workspaceId) {
      await writeBinding(id, { ...binding, workspaceId });
    }
    const state = states.get(id);
    if (state) state.workspaceId = workspaceId;
    return workspaceId;
  }
  async function restart(id) {
    const binding = await readBinding(id) || {};
    const state = states.get(id);
    const sessionId = state?.sessionId || binding.sessionId || "";
    await forget(id);
    if (sessionId) await archiveSession(sessionId);
    const next = { ...binding, sessionId: "", turns: 0, restartedAt: (/* @__PURE__ */ new Date()).toISOString() };
    delete next.lastError;
    delete next.lastErrorAt;
    await writeBinding(id, next);
    return { archived: sessionId };
  }
  async function retire(id) {
    const binding = await readBinding(id) || {};
    const state = states.get(id);
    const sessionId = state?.sessionId || binding.sessionId || "";
    await forget(id);
    if (sessionId) await archiveSession(sessionId);
    return sessionId;
  }
  async function pruneWorkspace(keepIds) {
    const workspace = await ensureWorkspace();
    if (!workspace) return 0;
    const agents = service("agents");
    const keep = new Set(keepIds || []);
    let removed = 0;
    for (const sid of [...workspace.sessionIds || []]) {
      if (keep.has(sid) || agents?.get?.(sid)) continue;
      try {
        await workspace.detachSession(sid);
        removed += 1;
      } catch {
      }
    }
    return removed;
  }
  function applyModel(id, choice) {
    const state = states.get(id);
    if (!state || !choice) return false;
    if (!state.handle?.agent) return false;
    if (!state.selectionHooked) state.selectionHooked = installSelection(state.handle.agent.ctx, state);
    const selection = { provider: choice.provider, model: choice.model };
    if (choice.effort) selection.reasoningEffort = choice.effort;
    state.effort = choice.effort || "";
    commitSelection(state, selection);
    const applied = typeof state.handle.agent.model?.select === "function";
    return Boolean(state.selectionHooked) || applied;
  }
  function dispose() {
    const jobs = [];
    for (const id of [...states.keys()]) jobs.push(forget(id));
    return Promise.all(jobs);
  }
  return {
    ask,
    ensure,
    forget,
    retire,
    restart,
    applyModel,
    status,
    progress,
    stop,
    patchBinding,
    dispose,
    syncTitle,
    ensureWorkspace,
    pruneWorkspace,
    archiveSession,
    workspaceOf,
    repairWorkspace,
    outlineOf: (doc) => buildContext(doc)
  };
}

// src/host/genPlan.js
var SINGLE_SHOT_CHARS = 14e3;
var PROMPT_SOFT_LIMIT = 2e4;
var CARD_SOFT_LIMIT = 200;
function chooseMode({ materialChars = 0, promptChars = 0, cardCount = 0 } = {}) {
  if (materialChars > SINGLE_SHOT_CHARS) return "chunked";
  if (promptChars > PROMPT_SOFT_LIMIT) return "chunked";
  if (cardCount > CARD_SOFT_LIMIT) return "chunked";
  return "single";
}
var EFFORT_RANK = { off: 0, none: 0, minimal: 1, low: 2, medium: 3, high: 4, max: 5 };
function effortIds(info) {
  const list = info && info.reasoning && Array.isArray(info.reasoning.efforts) ? info.reasoning.efforts : [];
  return list.map((item) => typeof item === "string" ? item : item && item.id).filter(Boolean);
}
function pickEffort(ids, wanted, mode) {
  const list = Array.isArray(ids) ? ids : [];
  if (!list.length) return void 0;
  if (wanted && wanted !== "auto") {
    if (list.includes(wanted)) return wanted;
    const rank = EFFORT_RANK[wanted] !== void 0 ? EFFORT_RANK[wanted] : EFFORT_RANK.medium;
    let best = list[0];
    let gap = Infinity;
    for (const id of list) {
      const value = EFFORT_RANK[id] !== void 0 ? EFFORT_RANK[id] : EFFORT_RANK.medium;
      if (Math.abs(value - rank) < gap) {
        best = id;
        gap = Math.abs(value - rank);
      }
    }
    return best;
  }
  if (mode === "single") return list.find((id) => id !== "off" && id !== "none") || list[0];
  return list[0];
}
function bumpEffort(ids, current) {
  const list = Array.isArray(ids) ? ids : [];
  const index = list.indexOf(current);
  if (index < 0) return current;
  const next = list[index + 1];
  if (!next) return current;
  const cap = list.includes("medium") ? "medium" : list.includes("high") ? "high" : null;
  if (cap && list.indexOf(next) > list.indexOf(cap)) return cap;
  return next;
}

// src/host/modelChoice.js
import { mkdir as mkdir6, readFile as readFile6, rename as rename3, writeFile as writeFile6 } from "node:fs/promises";
import { join as join7 } from "node:path";
var FILE2 = "model.json";
var CACHE_MS = 3e4;
var cached = { at: 0, value: null };
function str(value) {
  return typeof value === "string" ? value : value === void 0 || value === null ? "" : String(value);
}
async function readChoice(dir) {
  try {
    const parsed = JSON.parse(await readFile6(join7(dir, FILE2), "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const provider = str(parsed.provider).trim();
    const model = str(parsed.model).trim();
    if (!provider || !model) return null;
    return { provider, model, effort: str(parsed.effort).trim() };
  } catch {
    return null;
  }
}
async function writeChoice(dir, choice) {
  await mkdir6(dir, { recursive: true });
  const file = join7(dir, FILE2);
  const tmp = file + ".tmp";
  const body = {
    version: 1,
    provider: str(choice && choice.provider),
    model: str(choice && choice.model),
    effort: str(choice && choice.effort),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  await writeFile6(tmp, JSON.stringify(body, null, 2), "utf8");
  await rename3(tmp, file);
}
function effortsOf(entry) {
  const list = entry && entry.reasoning && Array.isArray(entry.reasoning.efforts) ? entry.reasoning.efforts : [];
  return list.map((item) => {
    if (typeof item === "string") return item ? { id: item } : null;
    if (!item || !item.id) return null;
    return {
      id: str(item.id),
      ...item.name ? { name: str(item.name) } : {},
      ...item.description ? { description: str(item.description) } : {}
    };
  }).filter(Boolean);
}
function findModel(catalog, provider, model) {
  const groups = catalog && catalog.groups || [];
  const group = groups.find((item) => item.id === provider);
  if (!group) return null;
  return (group.models || []).find((item) => item.id === model) || null;
}
function defaultEffortFor(catalog, provider, model) {
  const entry = findModel(catalog, provider, model);
  const efforts = effortsOf(entry);
  const ids = efforts.map((item) => item.id);
  if (!ids.length) return "";
  const deepseek = /deepseek/i.test(str(model));
  const preferred = deepseek ? "high" : str(entry && entry.reasoning && entry.reasoning.defaultEffort);
  if (preferred && ids.includes(preferred)) return preferred;
  if (ids.includes("high")) return "high";
  return ids[0];
}
function normalizeChoice(catalog, raw) {
  const groups = catalog && catalog.groups || [];
  const wanted = raw && typeof raw === "object" ? raw : {};
  if (!groups.length) {
    const base = wanted.provider && wanted.model ? wanted : catalog && catalog.default || wanted;
    const provider2 = str(base.provider);
    const model2 = str(base.model);
    const effort2 = str(wanted.effort) || defaultEffortFor(catalog, provider2, model2);
    return { provider: provider2, model: model2, effort: effort2 };
  }
  let provider = str(wanted.provider);
  let model = str(wanted.model);
  let entry = findModel(catalog, provider, model);
  if (!entry && model) {
    for (const group of groups) {
      const hit = (group.models || []).find((item) => item.id === model);
      if (hit) {
        provider = group.id;
        entry = hit;
        break;
      }
    }
  }
  if (!entry) {
    const group = groups.find((item) => (item.models || []).length);
    if (group) {
      provider = group.id;
      const first = (group.models || [])[0];
      model = first ? first.id : "";
      entry = first || null;
    }
  }
  let effort = str(wanted.effort);
  const ids = effortsOf(entry).map((item) => item.id);
  if (!effort || !ids.includes(effort)) effort = defaultEffortFor(catalog, provider, model);
  return { provider, model, effort };
}
async function buildCatalog(ctx) {
  const llm = serviceOf(ctx, "llm");
  const defaultSelection = serviceOf(ctx, "agentDefaultModel")?.currentSelection?.() || {};
  if (!llm || typeof llm.listProviders !== "function" || typeof llm.listModels !== "function") {
    return { groups: [], failures: [], default: defaultSelection };
  }
  if (!cached.value || Date.now() - cached.at >= CACHE_MS) {
    let providers = [];
    try {
      providers = llm.listProviders() || [];
    } catch {
      providers = [];
    }
    const groups = [];
    const failures = [];
    for (const provider of providers) {
      if (!provider || !provider.id) continue;
      try {
        const models = await llm.listModels(provider.id) || [];
        const entries = [];
        for (const model of models) {
          if (!model || !model.id) continue;
          let resolved = null;
          try {
            resolved = typeof llm.resolveModelInfo === "function" ? await llm.resolveModelInfo(provider.id, model.id) : null;
          } catch {
            resolved = null;
          }
          const efforts = effortsOf({ reasoning: resolved && resolved.reasoning });
          entries.push({
            id: str(model.id),
            name: str(model.name) || str(model.id),
            ...model.description ? { description: str(model.description) } : {},
            ...efforts.length ? {
              reasoning: {
                efforts,
                ...resolved && resolved.reasoning && resolved.reasoning.defaultEffort ? { defaultEffort: str(resolved.reasoning.defaultEffort) } : {}
              }
            } : {}
          });
        }
        if (entries.length) {
          groups.push({ id: str(provider.id), name: str(provider.name) || str(provider.id), models: entries });
        }
      } catch (error) {
        failures.push({ id: str(provider.id), name: str(provider.name) || str(provider.id), message: str(error && error.message) || "\u6A21\u578B\u76EE\u5F55\u8BFB\u53D6\u5931\u8D25" });
      }
    }
    cached = { at: Date.now(), value: { groups, failures } };
  }
  const value = cached.value;
  return { groups: value.groups, failures: value.failures, default: defaultSelection };
}
async function resolveChoice(ctx, dir) {
  const catalog = await buildCatalog(ctx);
  const saved = await readChoice(dir);
  const choice = normalizeChoice(catalog, saved || catalog.default);
  return { ...choice, saved: Boolean(saved) };
}

// src/host/treePlace.js
var TREE_GAP = 120;
function isParentEdge(edge) {
  if (!edge) return false;
  if (edge.kind === "related") return false;
  if (edge.kind === "branch") return edge.type === "answer";
  return true;
}
function boxOf(ids, byId) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const id of ids) {
    const card = byId.get(id);
    if (!card) continue;
    const x = Number(card.x);
    const y = Number(card.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const w = Number(card.w) || 240;
    const h = Number(card.h) || 60;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x + w > x1) x1 = x + w;
    if (y + h > y1) y1 = y + h;
  }
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
  return { x0, y0, x1, y1 };
}
function placeNewTrees(existingCards, newCards, newEdges, layoutStyle, gap = TREE_GAP) {
  const fresh = Array.isArray(newCards) ? newCards : [];
  if (!fresh.length) return { moved: 0, dx: 0, dy: 0 };
  const old = Array.isArray(existingCards) ? existingCards : [];
  const byId = /* @__PURE__ */ new Map();
  for (const card of old) byId.set(card.id, card);
  for (const card of fresh) byId.set(card.id, card);
  const children = /* @__PURE__ */ new Map();
  const hasParent = /* @__PURE__ */ new Set();
  for (const edge of Array.isArray(newEdges) ? newEdges : []) {
    if (!isParentEdge(edge)) continue;
    hasParent.add(edge.to);
    if (!children.has(edge.from)) children.set(edge.from, []);
    children.get(edge.from).push(edge.to);
  }
  const roots = fresh.filter((card) => !hasParent.has(card.id));
  if (!roots.length) return { moved: 0, dx: 0, dy: 0 };
  const idsOfTree = (rootId) => {
    const ids = [];
    const stack = [rootId];
    const seen = /* @__PURE__ */ new Set();
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      if (byId.has(id)) ids.push(id);
      for (const kid of children.get(id) || []) stack.push(kid);
    }
    return ids;
  };
  let region = boxOf(old.map((card) => card.id), byId);
  const down = String(layoutStyle || "") === "down";
  let moved = 0;
  let totalDx = 0;
  let totalDy = 0;
  for (const root of roots) {
    const ids = idsOfTree(root.id);
    const box = boxOf(ids, byId);
    if (!box) continue;
    if (!region) {
      region = { ...box };
      continue;
    }
    const shiftX = down ? region.x0 - box.x0 : region.x1 + gap - box.x0;
    const shiftY = down ? region.y1 + gap - box.y0 : region.y0 - box.y0;
    if (shiftX || shiftY) {
      for (const id of ids) {
        const card = byId.get(id);
        if (!card) continue;
        card.x = Math.round(Number(card.x) + shiftX);
        card.y = Math.round(Number(card.y) + shiftY);
      }
      moved += 1;
      totalDx += shiftX;
      totalDy += shiftY;
    }
    const movedBox = { x0: box.x0 + shiftX, y0: box.y0 + shiftY, x1: box.x1 + shiftX, y1: box.y1 + shiftY };
    region = {
      x0: Math.min(region.x0, movedBox.x0),
      y0: Math.min(region.y0, movedBox.y0),
      x1: Math.max(region.x1, movedBox.x1),
      y1: Math.max(region.y1, movedBox.y1)
    };
  }
  return { moved, dx: totalDx, dy: totalDy };
}

// src/client/learn.js
function masteryStats(cards) {
  const stats = { total: 0, none: 0, mastered: 0, review: 0, doubt: 0, due: 0, nextDue: 0 };
  const now2 = Date.now();
  for (const card of cards || []) {
    if (card.level) continue;
    stats.total += 1;
    const state = card.state || "none";
    if (state === "mastered") stats.mastered += 1;
    else if (state === "review") stats.review += 1;
    else if (state === "doubt") stats.doubt += 1;
    else stats.none += 1;
    const due = Number(card.review && card.review.due) || 0;
    if (state !== "none" && due && due <= now2) stats.due += 1;
    if (state !== "none" && due > stats.nextDue) stats.nextDue = due;
  }
  return stats;
}
var DAY = 24 * 60 * 60 * 1e3;
var SOON = 10 * 60 * 1e3;

// src/client/draw/model.js
var PAPER_W = 1200;
var PAPER_H = 900;
var INK = "#1f2430";
var BG_STYLES = [
  { id: "grid", name: "\u7F51\u683C", hint: "\u65B9\u683C\u7EB8" },
  { id: "dots", name: "\u70B9\u9635", hint: "\u70B9\u9635\u7EB8" },
  { id: "lines", name: "\u6A2A\u7EBF", hint: "\u6A2A\u7EBF\u7EB8" },
  { id: "plain", name: "\u7A7A\u767D", hint: "\u7EAF\u767D\u7EB8" }
];
var SHAPES = ["line", "arrow", "rect", "ellipse"];
var MAX_ITEMS = 1200;
var MAX_POINTS = 4e3;
var MAX_TEXT2 = 500;
var seq = 0;
function newId(prefix = "i") {
  seq += 1;
  return prefix + Date.now().toString(36) + seq.toString(36);
}
function clamp(value, lo, hi) {
  if (!Number.isFinite(value)) return lo;
  return Math.max(lo, Math.min(hi, value));
}
function num(value, lo, hi, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
}
function colorOf(value, fallback) {
  const text = String(value || "");
  return /^#[0-9a-fA-F]{3,8}$/.test(text) ? text : fallback;
}
function normalizeDoc(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const bg = BG_STYLES.some((b) => b.id === src.bg) ? src.bg : "grid";
  const items = [];
  const list = Array.isArray(src.items) ? src.items.slice(0, MAX_ITEMS) : [];
  for (const it of list) {
    if (!it || typeof it !== "object") continue;
    const type = String(it.type || "");
    const base = {
      id: typeof it.id === "string" && it.id ? it.id.slice(0, 32) : newId(),
      color: colorOf(it.color, INK),
      width: num(it.width, 0.5, 80, 3),
      dash: Boolean(it.dash)
    };
    if (type === "stroke") {
      const points = [];
      for (const p of Array.isArray(it.points) ? it.points.slice(0, MAX_POINTS) : []) {
        if (!Array.isArray(p) || p.length < 2) continue;
        points.push([num(p[0], 0, PAPER_W, 0), num(p[1], 0, PAPER_H, 0)]);
      }
      if (!points.length) continue;
      items.push({ ...base, type, points, alpha: num(it.alpha, 0.05, 1, 1), sharp: Boolean(it.sharp) });
      continue;
    }
    if (type === "text") {
      const text = String(it.text || "").slice(0, MAX_TEXT2);
      if (!text.trim()) continue;
      items.push({
        ...base,
        type,
        x: num(it.x, 0, PAPER_W, 0),
        y: num(it.y, 0, PAPER_H, 0),
        text,
        size: num(it.size, 10, 160, 30),
        bold: Boolean(it.bold)
      });
      continue;
    }
    if (SHAPES.includes(type)) {
      items.push({
        ...base,
        type,
        x1: num(it.x1, 0, PAPER_W, 0),
        y1: num(it.y1, 0, PAPER_H, 0),
        x2: num(it.x2, 0, PAPER_W, 0),
        y2: num(it.y2, 0, PAPER_H, 0),
        radius: num(it.radius, 0, 200, 0),
        fill: it.fill ? colorOf(it.fill, null) : null
      });
    }
  }
  return { version: 1, paper: { w: PAPER_W, h: PAPER_H }, bg, items };
}

// src/host/update.js
import { mkdir as mkdir7, readFile as readFile7, writeFile as writeFile7 } from "node:fs/promises";
import { join as join8 } from "node:path";
var REPO = "leafechoes/dsh-mindmap";
var API = "https://api.github.com/repos/" + REPO;
var RAW = "https://raw.githubusercontent.com/" + REPO;
var PKG = "dsh-mindmap";
var CHECK_TTL = 10 * 60 * 1e3;
var FETCH_TIMEOUT = 9e3;
var cache = null;
var STATE = null;
var now = () => Date.now();
function cmp(a, b) {
  return a[0] - b[0] || a[1] - b[1];
}
function runtimeLine(caps) {
  const tools = caps?.tools;
  if (!tools) return null;
  if (tools.root === true) return [0, 3];
  if (tools.register === true) return [0, 2];
  return null;
}
function rangeAllows(range, line) {
  if (!range || !line) return true;
  return String(range).split("||").some((part) => {
    const lower = /(?:>=|\^|~)\s*(\d+)\.(\d+)/.exec(part) || /^\s*(\d+)\.(\d+)/.exec(part);
    const upper = /<\s*(\d+)\.(\d+)/.exec(part);
    if (lower && cmp(line, [Number(lower[1]), Number(lower[2])]) < 0) return false;
    if (upper && cmp(line, [Number(upper[1]), Number(upper[2])]) >= 0) return false;
    return true;
  });
}
async function getJson(url) {
  const res = await fetch(url, {
    headers: { accept: "application/vnd.github+json", "user-agent": "dsh-mindmap" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT)
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}
async function packageAt(ref) {
  const data = await getJson(`${API}/contents/package.json?ref=${encodeURIComponent(ref)}`);
  if (!data || data.type !== "file" || !data.content) return null;
  const text = Buffer.from(String(data.content).replace(/\s+/g, ""), "base64").toString("utf8");
  return JSON.parse(text);
}
async function currentVersion(pkgRoot) {
  try {
    return String(JSON.parse(await readFile7(join8(pkgRoot, "package.json"), "utf8")).version || "");
  } catch {
    return "";
  }
}
async function installInfo(profileDir) {
  const dir = profileDir || process.env.DSH_PROFILE_DIR;
  if (!dir) return { spec: "", mode: "unknown" };
  try {
    const manifest = JSON.parse(await readFile7(join8(dir, "package.json"), "utf8"));
    const spec = String((manifest.dependencies || {})[PKG] || "");
    if (!spec) return { spec: "", mode: "unknown" };
    if (/^(link|file):/i.test(spec)) return { spec, mode: "local" };
    if (/^(github:|git\+|git@|https?:\/\/)/i.test(spec)) return { spec, mode: "git" };
    return { spec, mode: "registry" };
  } catch {
    return { spec: "", mode: "unknown" };
  }
}
async function checkUpdate({ pkgRoot, profileDir, caps, force } = {}) {
  if (!force && cache && now() - cache.at < CHECK_TTL) return cache.payload;
  const current = await currentVersion(pkgRoot);
  const install = await installInfo(profileDir);
  const line = runtimeLine(caps);
  const base = { current, install, line: line ? line.join(".") : "", checkedAt: (/* @__PURE__ */ new Date()).toISOString() };
  try {
    const releases = await getJson(`${API}/releases?per_page=10`);
    const list = (Array.isArray(releases) ? releases : []).filter((r) => r && r.tag_name && !r.draft);
    if (!list.length) return finish(base, { ok: true, latest: null, reason: "\u4ED3\u5E93\u8FD8\u6CA1\u6709\u53D1\u5E03\u8FC7\u7248\u672C" });
    for (const release of list) {
      const tag = release.tag_name;
      let engines = "";
      try {
        const pkg = await packageAt(tag).catch(() => null);
        engines = pkg?.engines?.dsh || "";
      } catch {
        engines = "";
      }
      if (!rangeAllows(engines, line)) continue;
      return finish(base, {
        ok: true,
        latest: {
          version: String(release.name || tag).replace(/^v/, ""),
          tag,
          notes: String(release.body || ""),
          url: String(release.html_url || ""),
          publishedAt: String(release.published_at || ""),
          engines
        },
        hasUpdate: Boolean(current) && semverGt(String(release.name || tag).replace(/^v/, ""), current)
      });
    }
    return finish(base, { ok: true, latest: null, reason: "\u6CA1\u6709\u9002\u914D\u5F53\u524D DSH \u7248\u672C\u7684\u53D1\u5E03" });
  } catch (error) {
    return finish(base, { ok: false, latest: null, reason: "\u8FDE\u4E0D\u4E0A GitHub\uFF1A" + String(error?.message || error) });
  }
}
function finish(base, extra) {
  const payload = { ...base, ...extra, state: STATE || { phase: "idle" } };
  cache = { at: now(), payload };
  return payload;
}
function semverGt(a, b) {
  const parse = (v) => String(v).replace(/^v/, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] || 0) > (y[i] || 0)) return true;
    if ((x[i] || 0) < (y[i] || 0)) return false;
  }
  return false;
}
var STATE_FILE = (dataDir) => join8(dataDir, "update.json");
function currentState() {
  return STATE || { phase: "idle" };
}
async function loadState(dataDir) {
  if (STATE) return STATE;
  try {
    STATE = JSON.parse(await readFile7(STATE_FILE(dataDir), "utf8"));
  } catch {
    STATE = { phase: "idle" };
  }
  return STATE;
}
async function saveState(dataDir, next) {
  STATE = { ...next, at: (/* @__PURE__ */ new Date()).toISOString() };
  try {
    await mkdir7(dataDir, { recursive: true });
    await writeFile7(STATE_FILE(dataDir), JSON.stringify(STATE, null, 2));
  } catch {
  }
  return STATE;
}
function reconcile(state, current) {
  if (!state || state.phase !== "done") return state;
  if (current && state.version && state.version === current) return { phase: "idle" };
  return state;
}
async function applyUpdate({ ctx, pkgRoot, profileDir, dataDir, caps, version, tag }) {
  if (STATE?.phase === "installing") return STATE;
  const install = await installInfo(profileDir);
  const current = await currentVersion(pkgRoot);
  const pm = serviceOf(ctx, "pluginManager");
  if (install.mode === "local") {
    return saveState(dataDir, { phase: "failed", reason: "\u8FD9\u662F\u672C\u5730\u94FE\u63A5\u5B89\u88C5\uFF08link/file\uFF09\uFF0C\u4E0D\u80FD\u81EA\u52A9\u66F4\u65B0" });
  }
  if (!pm) {
    return saveState(dataDir, { phase: "failed", reason: "\u5BBF\u4E3B\u6CA1\u63D0\u4F9B pluginManager \u670D\u52A1" });
  }
  if (!version || !semverGt(version, current)) {
    return saveState(dataDir, { phase: "failed", reason: `\u6700\u65B0\u7248\u672C ${version || "?"} \u4E0D\u6BD4\u5F53\u524D ${current} \u65B0` });
  }
  await saveState(dataDir, { phase: "installing", version, tag, mode: typeof pm.updateBundle === "function" ? "official" : "legacy" });
  void (async () => {
    try {
      if (typeof pm.updateBundle === "function") {
        await pm.updateBundle(PKG, version);
      } else {
        const pinned = String(install.spec).replace(/#.*$/, "") + "#" + (tag || "v" + version);
        await pm.installBundle(pinned);
      }
      await saveState(dataDir, { phase: "done", version, restart: true });
    } catch (error) {
      await saveState(dataDir, { phase: "failed", version, reason: String(error?.message || error) });
    }
  })();
  return STATE;
}

// src/host/index.js
var PKG_ROOT2 = resolve2(dirname2(fileURLToPath2(import.meta.url)), "..");
var DATA = join9(PKG_ROOT2, "data");
var MAPS = join9(DATA, "maps");
var TRASH = join9(DATA, "trash");
var INDEX = join9(DATA, "index.json");
var WELCOME = join9(PKG_ROOT2, "templates", "welcome");
var WELCOME_ID = "mm_welcome01";
var STATIC = join9(PKG_ROOT2, "lib");
var API2 = "/dsh-mindmap/api";
var STATIC_PATH = "/dsh-mindmap/static";
var MAX_BODY_MB_RAW = String(process.env.DSH_MINDMAP_MAX_BODY_MB ?? "").trim();
var MAX_BODY_MB_ASKED = Number(MAX_BODY_MB_RAW);
var MAX_BODY_MB = MAX_BODY_MB_RAW !== "" && Number.isFinite(MAX_BODY_MB_ASKED) ? Math.max(0, MAX_BODY_MB_ASKED) : 512;
var MAX_BODY = MAX_BODY_MB * 1024 * 1024;
var MAX_BODY_LABEL = MAX_BODY ? MAX_BODY_MB + "MB" : "\u4E0D\u9650";
var inject = ["webServer"];
var queue = Promise.resolve();
var HOST_CTX = null;
var DSH_CAPS = null;
function serial2(fn) {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {
  });
  return next;
}
function newId2() {
  return "mm_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function hashDoc(core) {
  return createHash("sha1").update(JSON.stringify(core)).digest("hex").slice(0, 16);
}
function normalizeDoc2(raw, fallbackId, fallbackTitle) {
  const now2 = (/* @__PURE__ */ new Date()).toISOString();
  const core = {
    version: 1,
    id: String(raw?.id || fallbackId || newId2()),
    title: String(raw?.title || fallbackTitle || "\u672A\u547D\u540D\u5BFC\u56FE").slice(0, 200),
    view: raw?.view && typeof raw.view === "object" ? raw.view : { x: 0, y: 0, zoom: 1 },
    theme: raw?.theme && typeof raw.theme === "object" ? raw.theme : void 0,
    settings: raw?.settings && typeof raw.settings === "object" ? raw.settings : void 0,
    cards: Array.isArray(raw?.cards) ? raw.cards : [],
    edges: Array.isArray(raw?.edges) ? raw.edges : [],
    paths: Array.isArray(raw?.paths) ? raw.paths : [],
    createdAt: raw?.createdAt || now2,
    updatedAt: now2
  };
  if (core.theme === void 0) delete core.theme;
  if (core.settings === void 0) delete core.settings;
  return { core, revision: hashDoc(core) };
}
function packDoc(core) {
  return { ...core, revision: hashDoc(core) };
}
async function seedWelcome() {
  if (!existsSync3(WELCOME)) return false;
  const dir = join9(MAPS, WELCOME_ID);
  const file = join9(dir, "map.dshmm");
  const now2 = (/* @__PURE__ */ new Date()).toISOString();
  if (existsSync3(file)) {
    const raw2 = JSON.parse(await readFile8(file, "utf8"));
    const title = String(raw2?.title || "\u6B22\u8FCE\u4F7F\u7528");
    await writeIndex({
      version: 2,
      folders: [],
      maps: [{ id: WELCOME_ID, title, group: "", folderId: "", createdAt: raw2?.createdAt || now2, updatedAt: raw2?.updatedAt || now2, archived: false }],
      trash: []
    });
    return true;
  }
  await mkdir8(MAPS, { recursive: true });
  await cp(WELCOME, dir, { recursive: true });
  await mkdir8(join9(dir, "assets"), { recursive: true });
  await mkdir8(join9(dir, "materials"), { recursive: true });
  await mkdir8(join9(dir, "mindmap"), { recursive: true });
  const raw = JSON.parse(await readFile8(file, "utf8"));
  const { core } = normalizeDoc2({ ...raw, id: WELCOME_ID, createdAt: now2 }, WELCOME_ID, "\u6B22\u8FCE\u4F7F\u7528");
  await writeDocFile(WELCOME_ID, packDoc(core));
  await writeIndex({
    version: 2,
    folders: [],
    maps: [{ id: WELCOME_ID, title: core.title, group: "", folderId: "", createdAt: now2, updatedAt: now2, archived: false }],
    trash: []
  });
  return true;
}
var seedTask = null;
async function ensureDirs() {
  await mkdir8(MAPS, { recursive: true });
  await mkdir8(TRASH, { recursive: true });
  if (existsSync3(INDEX)) return;
  seedTask = seedTask || seedWelcome().catch(() => false);
  await seedTask;
  if (!existsSync3(INDEX)) await writeFile8(INDEX, JSON.stringify({ version: 2, folders: [], maps: [], trash: [] }, null, 2), "utf8");
}
function isFolderId(id) {
  return /^f_[a-z0-9]+$/.test(String(id || ""));
}
function folderIdForName(name) {
  return "f_" + createHash("sha1").update("group:" + name).digest("hex").slice(0, 8);
}
function cleanFolderName(name) {
  const text = String(name || "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!text) throw new Error("\u6587\u4EF6\u5939\u540D\u4E0D\u80FD\u4E3A\u7A7A");
  return text;
}
function normalizeIndex(parsed) {
  const now2 = (/* @__PURE__ */ new Date()).toISOString();
  const folders = [];
  const byId = /* @__PURE__ */ new Map();
  for (const item of Array.isArray(parsed.folders) ? parsed.folders : []) {
    if (!item || !isFolderId(item.id) || byId.has(item.id)) continue;
    const colorIdx = Number(item.colorIdx);
    const folder = {
      id: item.id,
      name: String(item.name || "").replace(/\s+/g, " ").trim().slice(0, 40) || "\u672A\u547D\u540D\u6587\u4EF6\u5939",
      parentId: isFolderId(item.parentId) ? item.parentId : "",
      colorIdx: Number.isFinite(colorIdx) ? Math.abs(Math.trunc(colorIdx)) % 8 : folders.length % 8,
      createdAt: item.createdAt || now2
    };
    folders.push(folder);
    byId.set(folder.id, folder);
  }
  const maps = (Array.isArray(parsed.maps) ? parsed.maps : []).map((map) => ({ ...map }));
  for (const map of maps) {
    if (Object.prototype.hasOwnProperty.call(map, "folderId")) {
      if (!isFolderId(map.folderId) || !byId.has(map.folderId)) map.folderId = "";
      continue;
    }
    const name = String(map.group || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name) {
      map.folderId = "";
      continue;
    }
    let folder = folders.find((f) => !f.parentId && f.name === name);
    if (!folder) {
      const id = folderIdForName(name);
      folder = byId.get(id) || { id, name, parentId: "", colorIdx: folders.length % 8, createdAt: map.createdAt || now2 };
      if (!byId.has(folder.id)) {
        folders.push(folder);
        byId.set(folder.id, folder);
      }
    }
    map.folderId = folder.id;
  }
  for (const folder of folders) {
    if (folder.parentId && !byId.has(folder.parentId)) folder.parentId = "";
    let cursor = folder.parentId ? byId.get(folder.parentId) : null;
    let hops = 0;
    while (cursor && hops < 64) {
      if (cursor.id === folder.id) {
        folder.parentId = "";
        break;
      }
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
      hops += 1;
    }
    if (hops >= 64) folder.parentId = "";
  }
  return {
    version: 2,
    folders,
    maps,
    trash: Array.isArray(parsed.trash) ? parsed.trash : []
  };
}
async function readIndex() {
  await ensureDirs();
  try {
    const raw = await readFile8(INDEX, "utf8");
    return normalizeIndex(JSON.parse(raw));
  } catch {
    return { version: 2, folders: [], maps: [], trash: [] };
  }
}
async function writeIndex(index) {
  const tmp = INDEX + ".tmp";
  await writeFile8(tmp, JSON.stringify(index, null, 2), "utf8");
  await rename4(tmp, INDEX);
}
function mapDir(id) {
  if (!/^mm_[a-z0-9]+$/.test(String(id || ""))) throw new Error("\u5BFC\u56FE id \u4E0D\u5408\u6CD5");
  return join9(MAPS, id);
}
async function readDocFile(id) {
  const file = join9(mapDir(id), "map.dshmm");
  const raw = await readFile8(file, "utf8");
  return JSON.parse(raw);
}
async function writeDocFile(id, doc) {
  const dir = mapDir(id);
  await mkdir8(dir, { recursive: true });
  const file = join9(dir, "map.dshmm");
  const tmp = file + ".tmp";
  await writeFile8(tmp, JSON.stringify(doc, null, 2), "utf8");
  await rename4(tmp, file);
}
async function listMaps() {
  const index = await readIndex();
  await ensureDirs();
  const maps = [];
  for (const entry of index.maps) {
    let cardCount = 0;
    let stats = null;
    try {
      const doc = await readDocFile(entry.id);
      cardCount = Array.isArray(doc.cards) ? doc.cards.length : 0;
      stats = masteryStats(doc.cards || []);
    } catch {
    }
    maps.push({ ...entry, folderId: entry.folderId || "", cardCount, stats });
  }
  return { maps, trash: index.trash, folders: index.folders };
}
async function createMap(title, folderId, group) {
  return serial2(async () => {
    const index = await readIndex();
    const id = newId2();
    const dir = mapDir(id);
    const target = isFolderId(folderId) && index.folders.some((f) => f.id === folderId) ? folderId : "";
    await mkdir8(join9(dir, "assets"), { recursive: true });
    await mkdir8(join9(dir, "materials"), { recursive: true });
    await mkdir8(join9(dir, "mindmap"), { recursive: true });
    const name = String(title || "\u672A\u547D\u540D\u5BFC\u56FE").slice(0, 120);
    const now2 = (/* @__PURE__ */ new Date()).toISOString();
    const core = {
      version: 1,
      id,
      title: name,
      view: { x: 0, y: 0, zoom: 1 },
      theme: {
        preset: "black-grid",
        bg: "#0d0d0f",
        grid: "#232329",
        gridSize: 32,
        gridVisible: true,
        accent: "#7aa2ff",
        panel: "#14151a",
        heading: {
          1: { bg: "#182238", border: "#7aa2ff" },
          2: { bg: "#171c28", border: "#5b76c0" },
          3: { bg: "#161a24", border: "#46527a" }
        }
      },
      settings: { learnMode: "full", legendVisible: true, figuresEnabled: true },
      cards: [
        {
          id: "c" + Date.now().toString(36),
          level: 1,
          type: "card",
          x: 0,
          y: 0,
          w: 320,
          h: 64,
          autoSize: true,
          text: "# " + name,
          tags: [],
          state: "none",
          collapsed: false,
          image: null,
          source: null,
          createdBy: "user"
        }
      ],
      edges: [],
      paths: [],
      createdAt: now2,
      updatedAt: now2
    };
    const doc = packDoc(core);
    await writeDocFile(id, doc);
    index.maps.unshift({
      id,
      title: name,
      // group 保留给老版本/导出看：没有文件夹时它还是那张图的分组名
      group: target ? "" : String(group || "").slice(0, 40),
      folderId: target,
      createdAt: now2,
      updatedAt: now2,
      archived: false
    });
    await writeIndex(index);
    return { id, title: name, folderId: target, doc };
  });
}
async function renameMap(id, title, folderId, group) {
  return serial2(async () => {
    const index = await readIndex();
    const entry = index.maps.find((m) => m.id === id);
    const doc = await readDocFile(id);
    const nextTitle = title === void 0 || title === null ? doc.title : String(title).slice(0, 120);
    doc.title = nextTitle;
    doc.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    if (entry) {
      entry.title = nextTitle;
      if (folderId !== void 0) {
        entry.folderId = isFolderId(folderId) && index.folders.some((f) => f.id === folderId) ? folderId : "";
        if (!entry.folderId && group !== void 0) entry.group = String(group || "").slice(0, 40);
        else entry.group = "";
      } else if (group !== void 0) {
        entry.group = String(group || "").slice(0, 40);
      }
      entry.updatedAt = doc.updatedAt;
    }
    await writeDocFile(id, packDoc(doc));
    await writeIndex(index);
    if (SESSION_AGENTS) await SESSION_AGENTS.syncTitle(id).catch(() => {
    });
    return { id, title: nextTitle, doc };
  });
}
async function copyDir(src, dest) {
  await mkdir8(dest, { recursive: true });
  for (const entry of await readdir2(src, { withFileTypes: true })) {
    const from = join9(src, entry.name);
    const to = join9(dest, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else if (entry.isFile()) await copyFile2(from, to);
  }
}
async function copyMap(id) {
  return serial2(async () => {
    const index = await readIndex();
    const source = index.maps.find((m) => m.id === id);
    if (!source) throw new Error("\u5BFC\u56FE\u4E0D\u5B58\u5728");
    const nextId = newId2();
    const doc = await readDocFile(id);
    const title = source.title + " \u526F\u672C";
    const dir = mapDir(nextId);
    await mkdir8(dir, { recursive: true });
    await copyDir(join9(mapDir(id), "assets"), join9(dir, "assets"));
    await mkdir8(join9(dir, "materials"), { recursive: true });
    await mkdir8(join9(dir, "mindmap"), { recursive: true });
    const nextDoc = packDoc({
      ...doc,
      id: nextId,
      title,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    await writeDocFile(nextId, nextDoc);
    index.maps.unshift({
      id: nextId,
      title,
      group: source.group || "",
      folderId: source.folderId || "",
      createdAt: nextDoc.createdAt,
      updatedAt: nextDoc.updatedAt,
      archived: false
    });
    await writeIndex(index);
    return { id: nextId, title };
  });
}
async function dropMapSession(id) {
  try {
    await SESSION_AGENTS?.retire(id);
  } catch (error) {
    logLine(`\u505C\u4F1A\u8BDD\u5931\u8D25 ${id}\uFF1A` + String(error?.message || error));
  }
}
async function deleteMap(id) {
  return serial2(async () => {
    await dropMapSession(id);
    const index = await readIndex();
    const slot = index.maps.findIndex((m) => m.id === id);
    if (slot < 0) throw new Error("\u5BFC\u56FE\u4E0D\u5B58\u5728");
    const entry = index.maps[slot];
    index.maps.splice(slot, 1);
    const dirName = id + "__" + Date.now();
    await mkdir8(TRASH, { recursive: true });
    await rename4(mapDir(id), join9(TRASH, dirName));
    index.trash.unshift({ id, title: entry.title, folderId: entry.folderId || "", deletedAt: (/* @__PURE__ */ new Date()).toISOString(), dir: dirName });
    await writeIndex(index);
    return { ok: true };
  });
}
async function restoreMap(id) {
  return serial2(async () => {
    const index = await readIndex();
    const slot = index.trash.findIndex((t) => t.id === id);
    if (slot < 0) throw new Error("\u56DE\u6536\u7AD9\u91CC\u6CA1\u6709\u8FD9\u5F20\u5BFC\u56FE");
    const entry = index.trash[slot];
    const target = mapDir(id);
    if (existsSync3(target)) throw new Error("\u540C\u540D\u76EE\u5F55\u5DF2\u5B58\u5728\uFF0C\u65E0\u6CD5\u6062\u590D");
    await rename4(join9(TRASH, entry.dir), target);
    index.trash.splice(slot, 1);
    const folderId = isFolderId(entry.folderId) && index.folders.some((f) => f.id === entry.folderId) ? entry.folderId : "";
    index.maps.unshift({ id, title: entry.title, group: "", folderId, createdAt: entry.deletedAt, updatedAt: entry.deletedAt, archived: false });
    await writeIndex(index);
    return { ok: true, id, folderId };
  });
}
async function purgeMap(id) {
  return serial2(async () => {
    await dropMapSession(id);
    const index = await readIndex();
    const slot = index.trash.findIndex((t) => t.id === id);
    if (slot < 0) return { ok: true };
    const [entry] = index.trash.splice(slot, 1);
    await rm2(join9(TRASH, entry.dir), { recursive: true, force: true });
    await writeIndex(index);
    return { ok: true };
  });
}
function newFolderId() {
  return "f_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
}
function folderExists(index, id) {
  return isFolderId(id) && index.folders.some((f) => f.id === id);
}
async function createFolder(name, parentId) {
  return serial2(async () => {
    const index = await readIndex();
    const parent = folderExists(index, parentId) ? parentId : "";
    const folder = {
      id: newFolderId(),
      name: cleanFolderName(name),
      parentId: parent,
      colorIdx: index.folders.length % 8,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    index.folders.push(folder);
    await writeIndex(index);
    return { folder, folders: index.folders };
  });
}
async function renameFolder(id, name) {
  return serial2(async () => {
    const index = await readIndex();
    const folder = index.folders.find((f) => f.id === id);
    if (!folder) throw new Error("\u6587\u4EF6\u5939\u4E0D\u5B58\u5728");
    folder.name = cleanFolderName(name);
    await writeIndex(index);
    return { folder, folders: index.folders };
  });
}
async function deleteFolder(id) {
  return serial2(async () => {
    const index = await readIndex();
    const folder = index.folders.find((f) => f.id === id);
    if (!folder) throw new Error("\u6587\u4EF6\u5939\u4E0D\u5B58\u5728");
    const parent = folder.parentId || "";
    index.folders = index.folders.filter((f) => f.id !== id);
    let childFolders = 0;
    for (const item of index.folders) {
      if (item.parentId !== id) continue;
      item.parentId = parent;
      childFolders += 1;
    }
    let movedMaps = 0;
    for (const map of index.maps) {
      if (map.folderId !== id) continue;
      map.folderId = parent;
      movedMaps += 1;
    }
    await writeIndex(index);
    return { ok: true, movedMaps, childFolders, folder, folders: index.folders };
  });
}
async function moveFolder(id, parentId) {
  return serial2(async () => {
    const index = await readIndex();
    const folder = index.folders.find((f) => f.id === id);
    if (!folder) throw new Error("\u6587\u4EF6\u5939\u4E0D\u5B58\u5728");
    const next = folderExists(index, parentId) ? parentId : "";
    if (next) {
      let cursor = index.folders.find((f) => f.id === next);
      let hops = 0;
      while (cursor && hops < 64) {
        if (cursor.id === id) throw new Error("\u4E0D\u80FD\u628A\u6587\u4EF6\u5939\u79FB\u5230\u5B83\u81EA\u5DF1\u91CC\u9762");
        cursor = cursor.parentId ? index.folders.find((f) => f.id === cursor.parentId) : null;
        hops += 1;
      }
    }
    folder.parentId = next;
    await writeIndex(index);
    return { ok: true, folder, folders: index.folders };
  });
}
async function moveMap(id, folderId) {
  return serial2(async () => {
    const index = await readIndex();
    const entry = index.maps.find((m) => m.id === id);
    if (!entry) throw new Error("\u5BFC\u56FE\u4E0D\u5B58\u5728");
    entry.folderId = folderExists(index, folderId) ? folderId : "";
    entry.group = "";
    await writeIndex(index);
    return { ok: true, id, folderId: entry.folderId };
  });
}
async function readMap(id) {
  const doc = await readDocFile(id);
  return { doc };
}
async function saveMap(id, incoming) {
  return serial2(async () => {
    const current = await readDocFile(id);
    if (incoming?.revision && incoming.revision !== current.revision) {
      return { ok: false, conflict: true, revision: current.revision, doc: current };
    }
    await maybeSnapshot(id, JSON.stringify(current, null, 2));
    const { core } = normalizeDoc2(incoming, id, current.title);
    core.id = id;
    core.createdAt = current.createdAt || core.createdAt;
    if (!incoming?.title) core.title = current.title;
    const doc = packDoc(core);
    await writeDocFile(id, doc);
    const index = await readIndex();
    const entry = index.maps.find((m) => m.id === id);
    if (entry) {
      entry.updatedAt = core.updatedAt;
      entry.title = core.title;
      await writeIndex(index);
    }
    return { ok: true, revision: doc.revision, updatedAt: core.updatedAt };
  });
}
function relayoutScope(applied, oldCards) {
  if (applied.mode !== "new") return null;
  const oldIds = new Set((oldCards || []).map((card) => card.id));
  const touchesOld = (applied.edges || []).some(
    (edge) => isParentEdge(edge) && (oldIds.has(edge.from) || oldIds.has(edge.to))
  );
  if (touchesOld) return null;
  return applied.cards.map((card) => card.id);
}
async function applyPlanToMap(id, plan, options = {}) {
  return serial2(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id);
      const seen = current.revision;
      const applied = applyPlan(current, plan, { context: buildContext(current), images: options.images || [] });
      placeNewTrees(current.cards || [], applied.cards, applied.edges, current.settings?.layoutStyle);
      const settings = { ...current.settings || {} };
      if (options.relayout !== false && applied.cards.length > 0) {
        const scope = relayoutScope(applied, current.cards);
        settings.autoLayout = true;
        if (scope && scope.length) settings.autoLayoutIds = scope;
        else delete settings.autoLayoutIds;
      }
      const next = {
        ...current,
        cards: [...current.cards || [], ...applied.cards],
        edges: [...current.edges || [], ...applied.edges],
        settings,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      delete next.revision;
      const doc = packDoc(normalizeDoc2(next, id, current.title).core);
      const again = await readDocFile(id);
      if (again.revision !== seen) continue;
      await maybeSnapshot(id, JSON.stringify(current, null, 2));
      await writeDocFile(id, doc);
      const index = await readIndex();
      const entry = index.maps.find((m) => m.id === id);
      if (entry) {
        entry.updatedAt = doc.updatedAt;
        await writeIndex(index);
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
        attachTo: applied.attachTo
      };
    }
    throw new Error("\u5BFC\u56FE\u8FDE\u7EED 3 \u6B21\u88AB\u522B\u7684\u5199\u5165\u62A2\u5148\uFF0C\u5148\u8BA9\u7528\u6237\u505C\u4E00\u4E0B\u518D\u8BD5");
  });
}
async function requestRelayout(id) {
  return serial2(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id);
      const seen = current.revision;
      if (!(current.cards || []).length) return false;
      const settings = { ...current.settings || {}, autoLayout: true };
      delete settings.autoLayoutIds;
      const next = { ...current, settings, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
      delete next.revision;
      const doc = packDoc(normalizeDoc2(next, id, current.title).core);
      const again = await readDocFile(id);
      if (again.revision !== seen) continue;
      await writeDocFile(id, doc);
      const index = await readIndex();
      const entry = index.maps.find((m) => m.id === id);
      if (entry) {
        entry.updatedAt = doc.updatedAt;
        await writeIndex(index);
      }
      return doc.revision;
    }
    return "";
  });
}
async function applyCardUpdatesToMap(id, updates) {
  return serial2(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id);
      const seen = current.revision;
      const result = applyCardUpdates(current.cards || [], updates);
      if (!result.updated.length) {
        return { revision: current.revision, updated: [], skipped: result.skipped };
      }
      const next = {
        ...current,
        cards: result.cards,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      delete next.revision;
      const doc = packDoc(normalizeDoc2(next, id, current.title).core);
      const again = await readDocFile(id);
      if (again.revision !== seen) continue;
      await maybeSnapshot(id, JSON.stringify(current, null, 2));
      await writeDocFile(id, doc);
      const index = await readIndex();
      const entry = index.maps.find((m) => m.id === id);
      if (entry) {
        entry.updatedAt = doc.updatedAt;
        await writeIndex(index);
      }
      return { revision: doc.revision, updated: result.updated, skipped: result.skipped };
    }
    throw new Error("\u5BFC\u56FE\u8FDE\u7EED 3 \u6B21\u88AB\u522B\u7684\u5199\u5165\u62A2\u5148\uFF0C\u5148\u8BA9\u7528\u6237\u505C\u4E00\u4E0B\u518D\u8BD5");
  });
}
async function appendCardNote(id, cardId, text) {
  return serial2(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id);
      const seen = current.revision;
      const card = (current.cards || []).find((c) => c.id === cardId);
      if (!card) throw new Error("\u8FD9\u5F20\u5361\u7247\u5DF2\u7ECF\u4E0D\u5728\u4E86");
      const piece = String(text || "").trim();
      if (!piece) throw new Error("\u8BB2\u89E3\u662F\u7A7A\u7684");
      const before = String(card.note || "").trim();
      card.note = (before ? before + "\n\n\u2014\u2014\n\n" : "") + piece.slice(0, 6e3);
      const next = { ...current, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
      delete next.revision;
      const doc = packDoc(normalizeDoc2(next, id, current.title).core);
      const again = await readDocFile(id);
      if (again.revision !== seen) continue;
      await maybeSnapshot(id, JSON.stringify(current, null, 2));
      await writeDocFile(id, doc);
      const index = await readIndex();
      const entry = index.maps.find((m) => m.id === id);
      if (entry) {
        entry.updatedAt = doc.updatedAt;
        await writeIndex(index);
      }
      return { revision: doc.revision, cardId };
    }
    throw new Error("\u5BFC\u56FE\u8FDE\u7EED 3 \u6B21\u88AB\u522B\u7684\u5199\u5165\u62A2\u5148\uFF0C\u5148\u8BA9\u7528\u6237\u505C\u4E00\u4E0B\u518D\u8BD5");
  });
}
async function clearCardNote(id, cardId) {
  return serial2(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readDocFile(id);
      const seen = current.revision;
      const card = (current.cards || []).find((c) => c.id === cardId);
      if (!card) throw new Error("\u8FD9\u5F20\u5361\u7247\u5DF2\u7ECF\u4E0D\u5728\u4E86");
      if (!card.note) return { revision: current.revision };
      delete card.note;
      const next = { ...current, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
      delete next.revision;
      const doc = packDoc(normalizeDoc2(next, id, current.title).core);
      const again = await readDocFile(id);
      if (again.revision !== seen) continue;
      await writeDocFile(id, doc);
      const index = await readIndex();
      const entry = index.maps.find((m) => m.id === id);
      if (entry) {
        entry.updatedAt = doc.updatedAt;
        await writeIndex(index);
      }
      return { revision: doc.revision };
    }
    throw new Error("\u5BFC\u56FE\u8FDE\u7EED 3 \u6B21\u88AB\u522B\u7684\u5199\u5165\u62A2\u5148\uFF0C\u5148\u8BA9\u7528\u6237\u505C\u4E00\u4E0B\u518D\u8BD5");
  });
}
var LOGS = join9(DATA, "logs");
var LOG_FILE = join9(LOGS, "agent.log");
var LOG_MAX = 512 * 1024;
async function writeLog(message) {
  try {
    await mkdir8(LOGS, { recursive: true });
    const line = (/* @__PURE__ */ new Date()).toISOString() + " " + String(message).replace(/\s+/g, " ").slice(0, 1e3) + "\n";
    await appendFile2(LOG_FILE, line, "utf8");
    const info = await stat(LOG_FILE);
    if (info.size > LOG_MAX) await writeFile8(LOG_FILE, "", "utf8");
  } catch {
  }
}
function logLine(message) {
  console.warn("[dsh-mindmap] " + message);
  writeLog(message).catch(() => {
  });
}
var SESSION_AGENTS = null;
function sessionAgents() {
  SESSION_AGENTS ??= createSessionAgents({
    ctx: () => HOST_CTX,
    log: logLine,
    mapDir,
    workspaceDir: () => join9(DATA, "mindmap"),
    dataDir: () => DATA,
    readDoc: readDocFile,
    applyPlanToMap,
    applyCardUpdatesToMap,
    listMaterials: loadMaterials,
    readMaterial: (id, material) => readMaterialText(mapDir(id), material),
    modelChoice: (id) => modelChoiceFor(id),
    materialImages: (id) => listMaterialImages(id),
    cropFigure: (id, rel, crop) => cropFigure(id, rel, crop),
    saveGeneratedAsset: (id, markup) => saveGeneratedAsset(id, markup)
  });
  return SESSION_AGENTS;
}
async function repairWorkspacesOnBoot() {
  try {
    const registry = HOST_CTX?.get?.("workspaceRegistry");
    if (!registry || typeof registry.create !== "function") return;
    const agents = sessionAgents();
    await agents.ensureWorkspace();
    const index = await readIndex();
    const keep = [];
    for (const entry of index.maps) {
      const file = join9(mapDir(entry.id), "mindmap", "agent.json");
      if (!existsSync3(file)) continue;
      try {
        const binding = JSON.parse(await readFile8(file, "utf8"));
        if (binding.sessionId) keep.push(binding.sessionId);
        await agents.repairWorkspace(entry.id);
      } catch (error) {
        logLine(`\u8865\u6302\u4F1A\u8BDD\u5931\u8D25 ${entry.id}\uFF1A` + String(error?.message || error));
      }
    }
    try {
      const pruned = await agents.pruneWorkspace(keep);
      if (pruned > 0) logLine(`\u6458\u6389 ${pruned} \u6761\u5DF2\u4E0D\u5B58\u5728\u7684\u4F1A\u8BDD`);
    } catch (error) {
      logLine("\u6E05\u7406\u5E7D\u7075\u4F1A\u8BDD\u5931\u8D25\uFF1A" + String(error?.message || error));
    }
    for (const workspace of registry.list()) {
      if (!String(workspace.path || "").startsWith(MAPS + sep)) continue;
      try {
        await registry.delete(workspace.id);
        logLine(`\u79FB\u9664\u65E7\u5DE5\u4F5C\u533A ${workspace.title}`);
      } catch (error) {
        logLine(`\u79FB\u9664\u65E7\u5DE5\u4F5C\u533A\u5931\u8D25 ${workspace.path}\uFF1A` + String(error?.message || error));
      }
    }
  } catch (error) {
    logLine("\u5DE5\u4F5C\u533A\u6574\u7406\u5931\u8D25\uFF1A" + String(error?.message || error));
  }
}
async function saveAsset(id, name, base64) {
  const dir = join9(mapDir(id), "assets");
  await mkdir8(dir, { recursive: true });
  const ext = (extname2(String(name || "") || ".png") || ".png").toLowerCase().replace(/[^.a-z0-9]/g, "");
  const safe = "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + ext;
  const bytes = Buffer.from(String(base64 || ""), "base64");
  if (!bytes.length) throw new Error("\u7A7A\u56FE\u7247");
  if (bytes.length > 24 * 1024 * 1024) throw new Error("\u56FE\u7247\u8D85\u8FC7 24MB");
  await writeFile8(join9(dir, safe), bytes);
  return { path: "assets/" + safe, size: bytes.length };
}
async function readAsset(id, rel) {
  const base = mapDir(id);
  const clean = String(rel || "").replace(/\\/g, "/");
  if (!/^assets\/[A-Za-z0-9._-]+$/.test(clean)) throw new Error("\u8D44\u6E90\u8DEF\u5F84\u4E0D\u5408\u6CD5");
  const file = resolve2(base, clean);
  if (!file.startsWith(resolve2(base) + sep)) throw new Error("\u8D44\u6E90\u8DEF\u5F84\u8D8A\u754C");
  const bytes = await readFile8(file);
  return { bytes, type: mimeOf(file) };
}
function mimeOf(file) {
  const ext = extname2(file).toLowerCase();
  return {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".css": "text/css; charset=utf-8"
  }[ext] || "application/octet-stream";
}
var RUNS = /* @__PURE__ */ new Map();
async function loadMaterials(id) {
  const file = join9(mapDir(id), "mindmap", "materials.json");
  try {
    const raw = await readFile8(file, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.materials) ? parsed.materials : [];
  } catch {
    return [];
  }
}
async function saveMaterials(id, materials) {
  const dir = join9(mapDir(id), "mindmap");
  await mkdir8(dir, { recursive: true });
  await writeFile8(join9(dir, "materials.json"), JSON.stringify({ version: 1, materials }, null, 2), "utf8");
}
async function markMaterialGenerated(id, materialId, info) {
  if (!materialId) return;
  try {
    const list = await loadMaterials(id);
    const item = list.find((entry) => entry.id === materialId);
    if (!item) return;
    item.generatedAt = (/* @__PURE__ */ new Date()).toISOString();
    item.generatedCards = Number(info && info.cards) || 0;
    item.generatedPartial = Boolean(info && info.partial);
    item.generatedRemaining = Number(info && info.remaining) || 0;
    await saveMaterials(id, list);
  } catch {
  }
}
async function modelChoiceFor(id) {
  return resolveChoice(HOST_CTX, join9(mapDir(id), "mindmap"));
}
async function importMaterial(id, name, base64) {
  if (VIDEO_EXTS.includes(extname2(String(name || "")).toLowerCase())) throw new Error(VIDEO_UNSUPPORTED);
  if (!isMaterialFile(name)) {
    const ext = String(name || "").split(".").pop() || "";
    throw new Error("\u4E0D\u652F\u6301 ." + ext + " \u683C\u5F0F\u3002\u80FD\u5BFC\u5165\u7684\u662F\uFF1A" + MATERIAL_LABEL);
  }
  const dir = mapDir(id);
  const assets = join9(dir, "assets");
  const tmpDir = join9(dir, "mindmap", "tmp");
  await mkdir8(tmpDir, { recursive: true });
  await mkdir8(assets, { recursive: true });
  const rawName = String(name || "material");
  const rawExt = extname2(rawName).toLowerCase();
  const stemSource = rawExt ? rawName.slice(0, -rawExt.length) : rawName;
  const stem = stemSource.replace(/[^\w\u4e00-\u9fa5.-]/g, "_").slice(0, Math.max(8, 80 - rawExt.length));
  const safe = stem + rawExt;
  const tmpFile = join9(tmpDir, Date.now().toString(36) + "-" + safe);
  const bytes = Buffer.from(String(base64 || ""), "base64");
  if (!bytes.length) throw new Error("\u7A7A\u6587\u4EF6");
  if (MAX_BODY && bytes.length > MAX_BODY) {
    throw new Error("\u6587\u4EF6\u592A\u5927\uFF08" + (bytes.length / 1024 / 1024).toFixed(1) + "MB\uFF09\uFF0C\u5F53\u524D\u8BF7\u6C42\u4F53\u4E0A\u9650 " + MAX_BODY_LABEL + "\uFF1B\u8981\u66F4\u5927\u5C31\u8BBE DSH_MINDMAP_MAX_BODY_MB=0");
  }
  await writeFile8(tmpFile, bytes);
  let parsed;
  try {
    parsed = await parseMaterial(tmpFile, assets, String(name || safe));
  } finally {
    rm2(tmpFile, { force: true }).catch(() => {
    });
  }
  let textFile = null;
  if (parsed.text && parsed.text.trim()) {
    const mdName = Date.now().toString(36) + "-" + safe.replace(/\.[^.]+$/, "") + ".md";
    await mkdir8(join9(dir, "materials"), { recursive: true });
    await writeFile8(join9(dir, "materials", mdName), parsed.text, "utf8");
    textFile = join9("materials", mdName);
  }
  const materials = await loadMaterials(id);
  const body = String(parsed.text || "");
  const record = {
    id: "mat_" + Date.now().toString(36),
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
    sections: buildSections(body).slice(0, 4e3),
    note: parsed.note || "",
    textFile,
    images: (parsed.images || []).map((img) => ({ rel: img.rel, mime: img.mime, at: img.at || null })),
    importedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  materials.push(record);
  await saveMaterials(id, materials);
  return record;
}
async function listMaterialImages(id) {
  const materials = await loadMaterials(id);
  const out = [];
  for (const material of materials) {
    for (const img of material.images || []) {
      const slide = /(?:slide|page)(\d+)/i.exec(String(img.rel || ""));
      const size = await imageSizeOf(join9(mapDir(id), img.rel));
      out.push({
        rel: img.rel,
        mime: img.mime || "",
        source: material.name,
        materialId: material.id,
        page: slide ? "\u7B2C " + slide[1] + " \u9875" : "",
        width: size?.width || 0,
        height: size?.height || 0
      });
    }
  }
  return out;
}
var IMAGE_SIZES = /* @__PURE__ */ new Map();
async function imageSizeOf(file) {
  if (IMAGE_SIZES.has(file)) return IMAGE_SIZES.get(file);
  let buf;
  try {
    buf = await readFile8(file);
  } catch {
    IMAGE_SIZES.set(file, null);
    return null;
  }
  const size = sizeFromBuffer(buf);
  IMAGE_SIZES.set(file, size);
  return size;
}
function sizeFromBuffer(buf) {
  if (!buf || buf.length < 16) return null;
  try {
    if (buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.toString("ascii", 0, 3) === "GIF") {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if (buf[0] === 255 && buf[1] === 216) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 255) {
          i += 1;
          continue;
        }
        const marker = buf[i + 1];
        if (marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        if (marker === 216 || marker === 1 || marker >= 208 && marker <= 215) {
          i += 2;
          continue;
        }
        const length = buf.readUInt16BE(i + 2);
        if (length < 2) break;
        i += 2 + length;
      }
      return null;
    }
    const head = buf.toString("utf8", 0, Math.min(buf.length, 2048));
    if (/<svg[\s>]/i.test(head)) {
      const viewBox = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(head);
      if (viewBox) return { width: Math.round(Number(viewBox[1])), height: Math.round(Number(viewBox[2])) };
      const w = /<svg[^>]*\bwidth\s*=\s*["'](\d+)/i.exec(head);
      const h = /<svg[^>]*\bheight\s*=\s*["'](\d+)/i.exec(head);
      if (w && h) return { width: Number(w[1]), height: Number(h[1]) };
    }
  } catch {
    return null;
  }
  return null;
}
async function cropFigure(id, rel, crop) {
  const root = mapDir(id);
  const src = join9(root, String(rel || ""));
  if (!rel || !existsSync3(src)) throw new Error("\u627E\u4E0D\u5230\u539F\u56FE\uFF1A" + rel);
  const name = "crop-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5) + ".png";
  const dst = join9(root, "assets", name);
  const size = await cropImage(src, dst, crop);
  return { rel: "assets/" + name, mime: "image/png", source: "\u6750\u6599\u56FE\uFF08\u88C1\u526A\uFF09", materialId: "", page: "", ...size };
}
var GEN_SVG_LIMIT = 24e3;
async function saveGeneratedAsset(id, markup) {
  const svg = String(markup || "").trim();
  if (!svg || svg.length > GEN_SVG_LIMIT) throw new Error("svg \u4E3A\u7A7A\u6216\u8D85\u8FC7 " + GEN_SVG_LIMIT + " \u5B57\u7B26");
  if (!/<svg[\s>]/i.test(svg) || !/<\/svg>/i.test(svg)) throw new Error("svg \u5FC5\u987B\u662F\u5B8C\u6574\u7684 <svg>\u2026</svg> \u6807\u8BB0");
  if (/<script|<foreignObject|javascript:|on[a-z]+\s*=/i.test(svg)) throw new Error("svg \u91CC\u4E0D\u5141\u8BB8\u811A\u672C\u3001\u5916\u94FE\u6216\u4E8B\u4EF6\u5C5E\u6027");
  const name = "gen-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6) + ".svg";
  const dir = join9(mapDir(id), "assets");
  await mkdir8(dir, { recursive: true });
  await writeFile8(join9(dir, name), svg, "utf8");
  return { rel: "assets/" + name, mime: "image/svg+xml", source: "AI \u81EA\u7ED8", materialId: "", page: "" };
}
var LEARN_FILE = join9("mindmap", "learn.json");
var LEARN_PATHS_KEEP = 12;
async function readLearnStore(id) {
  try {
    const parsed = JSON.parse(await readFile8(join9(mapDir(id), LEARN_FILE), "utf8"));
    return parsed && typeof parsed === "object" && parsed.paths && typeof parsed.paths === "object" ? parsed : { version: 1, paths: {} };
  } catch {
    return { version: 1, paths: {} };
  }
}
async function getLearnProgress(id, key) {
  if (!key) return null;
  const store = await readLearnStore(id);
  const hit = store.paths[String(key)];
  return hit && Array.isArray(hit.ids) ? hit : null;
}
async function setLearnProgress(id, payload) {
  const key = String(payload?.key || "").slice(0, 40);
  if (!key) return { ok: false };
  const ids = Array.isArray(payload?.ids) ? payload.ids.map(String).slice(0, 200) : [];
  if (!ids.length) return { ok: false };
  const store = await readLearnStore(id);
  store.paths[key] = {
    ids,
    index: Math.max(0, Math.trunc(Number(payload?.index) || 0)),
    at: String(payload?.at || ""),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const kept = Object.entries(store.paths).sort((a, b) => String(b[1]?.updatedAt || "").localeCompare(String(a[1]?.updatedAt || ""))).slice(0, LEARN_PATHS_KEEP);
  store.paths = Object.fromEntries(kept);
  const file = join9(mapDir(id), LEARN_FILE);
  await mkdir8(dirname2(file), { recursive: true });
  await writeFile8(file, JSON.stringify(store, null, 2), "utf8");
  return { ok: true };
}
var AUDITS = /* @__PURE__ */ new Map();
var AUDIT_CHUNK_MAX = 16;
var AUDIT_CHUNK_LIMIT = 48;
var AUDIT_EXPAND_LIMIT = 6;
var AUDIT_KINDS = /* @__PURE__ */ new Set(["mismatch", "contradiction", "relation", "missing", "duplicate", "structure", "unsure"]);
var AUDIT_LABELS = {
  mismatch: "\u4E0E\u6750\u6599\u4E0D\u7B26",
  contradiction: "\u524D\u540E\u77DB\u76FE",
  relation: "\u5173\u7CFB\u8FDE\u9519",
  missing: "\u7F3A\u524D\u7F6E",
  duplicate: "\u91CD\u590D",
  structure: "\u7ED3\u6784",
  unsure: "\u62FF\u4E0D\u51C6"
};
function auditIsTrunk(edge) {
  return edge.kind !== "related" && edge.kind !== "branch";
}
function auditTitle(card) {
  return String(card?.text || "").replace(/^#{1,6}\s*/, "").replace(/\s+/g, " ").trim().slice(0, 30) || "(\u7A7A)";
}
function auditChunks(doc) {
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  const edges = Array.isArray(doc.edges) ? doc.edges : [];
  const byId = new Map(cards.map((card) => [card.id, card]));
  const kids = /* @__PURE__ */ new Map();
  const hasParent = /* @__PURE__ */ new Set();
  for (const edge of edges) {
    if (!auditIsTrunk(edge)) continue;
    if (!kids.has(edge.from)) kids.set(edge.from, []);
    kids.get(edge.from).push(edge.to);
    hasParent.add(edge.to);
  }
  const subtree = (rootId) => {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const walk = (id) => {
      if (!id || seen.has(id) || out.length > 200) return;
      seen.add(id);
      out.push(id);
      for (const kid of kids.get(id) || []) walk(kid);
    };
    walk(rootId);
    return out;
  };
  const chunks = [];
  const emit = (id, depth, trail) => {
    const ids = subtree(id);
    if (!ids.length) return;
    const children = kids.get(id) || [];
    if (ids.length <= AUDIT_CHUNK_MAX || depth >= 3 || !children.length) {
      chunks.push({ ids, label: auditTitle(byId.get(id)), hint: trail.join(" \u203A ") });
      return;
    }
    for (const kid of children) emit(kid, depth + 1, [...trail, auditTitle(byId.get(id))]);
  };
  for (const root of cards) {
    if (hasParent.has(root.id)) continue;
    emit(root.id, 0, []);
  }
  const covered = new Set(chunks.flatMap((chunk) => chunk.ids));
  const rest = cards.filter((card) => !covered.has(card.id)).map((card) => card.id);
  if (rest.length) chunks.push({ ids: rest.slice(0, AUDIT_CHUNK_MAX), label: "\u5176\u4F59\u5361\u7247", hint: "" });
  return chunks;
}
function auditRelations(doc, ids) {
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  const byId = new Map(cards.map((card) => [card.id, card]));
  const inside = new Set(ids);
  const name = (id) => `${id}\uFF08${auditTitle(byId.get(id))}\uFF09`;
  const lines = [];
  for (const edge of Array.isArray(doc.edges) ? doc.edges : []) {
    if (!inside.has(edge.from) && !inside.has(edge.to)) continue;
    if (auditIsTrunk(edge)) {
      lines.push(`\u4E3B\u5E72\uFF1A${name(edge.from)} \u2192 ${name(edge.to)}`);
    } else {
      const kind = BRANCH_NAMES[edge.type] || "\u652F\u7EBF";
      lines.push(`\u652F\u7EBF\uFF08${kind}\uFF09\uFF1A${name(edge.from)} \u2192 ${name(edge.to)}${edge.label ? "\uFF08\u6807\u6CE8\uFF1A" + edge.label + "\uFF09" : ""}`);
    }
    if (lines.length >= 30) break;
  }
  return lines.join("\n");
}
async function materialItems(id, materials) {
  const list = [];
  for (const material of Array.isArray(materials) ? materials : []) {
    if (!material.textFile) continue;
    try {
      list.push({ name: material.name, text: await readFile8(join9(mapDir(id), material.textFile), "utf8") });
    } catch {
    }
  }
  return list;
}
async function searchMaterialsSmart(id, materials, queries, options = {}) {
  const asked = (Array.isArray(queries) ? queries : [queries]).map((item) => String(item || "").trim()).filter(Boolean);
  const items = await materialItems(id, materials);
  if (!items.length) return { text: "", hits: 0, queries: asked, tier: "empty" };
  const first = searchTwoTiers(items, asked, options);
  if (first.tier !== "none") {
    if (first.tier !== "keyword") writeLog("[search] \u76F8\u4F3C\u5EA6\u547D\u4E2D\uFF1A" + asked.join("\u3001") + "\uFF08" + first.hits + " \u6BB5\uFF09");
    return first;
  }
  if (!options.expand) {
    writeLog("[search] \u6CA1\u547D\u4E2D\uFF08\u8FD9\u6761\u94FE\u8DEF\u6CA1\u5F00\u6269\u8BCD\uFF09\uFF1A" + asked.join("\u3001"));
    return first;
  }
  const terms = await expandQueryTerms(id, asked.join(" "));
  if (terms.length) {
    const second = searchTwoTiers(items, terms, options);
    if (second.tier !== "none") {
      writeLog("[search] \u6362\u8BF4\u6CD5\u540E\u547D\u4E2D\uFF1A" + asked.join("\u3001") + " \u2192 " + terms.join("\u3001"));
      return { ...second, tier: "expanded", queries: terms };
    }
  }
  writeLog("[search] \u4E09\u7EA7\u90FD\u7A7A\uFF1A" + asked.join("\u3001") + (terms.length ? " / \u6539\u5199\u8BCD\uFF1A" + terms.join("\u3001") : ""));
  return first;
}
async function expandQueryTerms(id, text) {
  const source = String(text || "").trim().slice(0, 200);
  if (!source) return [];
  const selection = await modelChoiceFor(id);
  try {
    const result = await countedStream(id, {
      provider: selection.provider,
      model: selection.model,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "\u628A\u4E0B\u9762\u8FD9\u53E5\u8BDD\u91CC\u7684\u77E5\u8BC6\u70B9\uFF0C\u6362\u6210 4\u20136 \u4E2A\u66F4\u53EF\u80FD\u51FA\u73B0\u5728\u4E2D\u6587\u6559\u6750 / \u8BB2\u4E49\u91CC\u7684\u68C0\u7D22\u8BCD\u3002\n\u8981\u6C42\uFF1A\u540C\u4E49\u8BCD\u3001\u6B63\u5F0F\u672F\u8BED\u3001\u5E38\u89C1\u522B\u540D\u90FD\u53EF\u4EE5\uFF1B\u4E00\u884C\u4E00\u4E2A\uFF1B\u4E0D\u8981\u7F16\u53F7\u3001\u4E0D\u8981\u89E3\u91CA\u3001\u4E0D\u8981\u5F15\u53F7\u3002\n\n" + source
            }
          ]
        }
      ],
      maxTokens: 200,
      reasoningEffort: await lowestEffort(selection)
    });
    return String(result.text || "").split("\n").map((line) => line.replace(/^[\s\-*\d.、）)]+/, "").trim()).filter((line) => line.length >= 2 && line.length <= 24).slice(0, 6);
  } catch {
    return [];
  }
}
function materialBlock(found, queries, hasMaterials) {
  const asked = (queries || []).map((item) => "\u300C" + item + "\u300D").join("\u3001") || "\u5173\u952E\u8BCD";
  if (!hasMaterials) {
    return "\u3010\u6750\u6599\u3011\u8FD9\u5F20\u56FE\u6CA1\u6709\u5BFC\u5165\u6750\u6599\u3002\u53EA\u4F9D\u636E\u5BFC\u56FE\u91CC\u7684\u5361\u7247\u548C\u901A\u7528\u77E5\u8BC6\u56DE\u7B54\uFF0C\u8865\u5145\u7684\u90E8\u5206\u6807\u300C\uFF08\u8865\u5145\uFF09\u300D\uFF0C\u62FF\u4E0D\u51C6\u5C31\u8BF4\u62FF\u4E0D\u51C6\u3002";
  }
  if (!found || !found.text) {
    return [
      "\u3010\u6750\u6599\u68C0\u7D22\u3011\u7528 " + asked + " \u5728\u6750\u6599\u91CC**\u6CA1\u6709\u547D\u4E2D**\u3002",
      "\u8FD9\u6B21\u4E0D\u8981\u5047\u88C5\u6750\u6599\u91CC\u5199\u8FC7\u8FD9\u9879\u5185\u5BB9\uFF1B\u53EA\u4F9D\u636E\u5BFC\u56FE\u91CC\u7684\u5361\u7247\u548C\u901A\u7528\u77E5\u8BC6\u56DE\u7B54\uFF0C",
      "\u5E76\u4E14\u660E\u786E\u8BF4\u6E05\u54EA\u90E8\u5206\u662F\uFF08\u8865\u5145\uFF09\u3001\u54EA\u90E8\u5206\u62FF\u4E0D\u51C6\u3002"
    ].join("\n");
  }
  return "\u3010\u6750\u6599\u68C0\u7D22\u3011\u7528 " + asked + " \u547D\u4E2D " + found.hits + " \u6BB5\u539F\u6587\uFF08\u5F15\u7528\u65F6\u4EE5\u5B83\u4E3A\u51C6\uFF09\uFF1A\n" + found.text;
}
async function startAudit(id) {
  const running = AUDITS.get(id);
  if (running && !running.finished) throw new Error("\u8FD9\u5F20\u56FE\u6B63\u5728\u4F53\u68C0\uFF0C\u7B49\u5B83\u8DD1\u5B8C\u518D\u70B9");
  const doc = await readDocFile(id);
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  if (!cards.length) throw new Error("\u8FD9\u5F20\u56FE\u8FD8\u6CA1\u6709\u5361\u7247");
  let chunks = auditChunks(doc);
  if (!chunks.length) throw new Error("\u6CA1\u6709\u53EF\u68C0\u67E5\u7684\u5185\u5BB9");
  const skipped = Math.max(0, chunks.length - AUDIT_CHUNK_LIMIT);
  chunks = chunks.slice(0, AUDIT_CHUNK_LIMIT);
  const materials = await loadMaterials(id);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const selection = await modelChoiceFor(id);
  const effort = await lowestEffort(selection);
  const run = {
    runId: "audit_" + Date.now().toString(36),
    phase: "running",
    total: chunks.length,
    progress: 0,
    findings: [],
    skipped,
    hasMaterials: Array.isArray(materials) && materials.some((item) => item.textFile),
    // 「换说法」的预算：材料跟这张图对不上时，48 块会块块都搜不到，
    // 不封顶就是 48 次额外请求（约 1.5 分钟 + 48×200 token）。封 6 次足够兜住
    // 「个别块搜不到」的常见情况，又不至于把体检拖长。
    expandUsed: 0,
    startedAt: (/* @__PURE__ */ new Date()).toISOString(),
    finished: false,
    error: "",
    // 「停止」用：把当前这次模型请求直接 abort 掉，不用等它跑完
    controller: new AbortController(),
    cancelled: false
  };
  AUDITS.set(id, run);
  (async () => {
    try {
      for (const chunk of chunks) {
        if (run.cancelled) break;
        const chunkCards = chunk.ids.map((cid) => byId.get(cid)).filter(Boolean);
        if (chunkCards.length) {
          const queries = chunkCards.map((card) => String(card.text || "").replace(/^#{1,6}\s*/, "").replace(/\s+/g, " ").trim().slice(0, 24)).filter(Boolean).slice(0, 4);
          const found = await searchMaterialsSmart(id, materials, queries, {
            limit: 3,
            maxChars: 2400,
            expand: run.expandUsed < AUDIT_EXPAND_LIMIT
          });
          if (found.tier === "expanded" || found.tier === "none") run.expandUsed += 1;
          const instruction = auditInstruction({
            docTitle: doc.title,
            label: chunk.label,
            hint: chunk.hint,
            cards: chunkCards,
            relations: auditRelations(doc, chunk.ids),
            // 有材料但这一块没搜到：也要说清，否则体检会以为"这张图没有材料"从而放开评对错
            materialText: found.text || (materials.length ? "\uFF08\u8FD9\u51E0\u5F20\u5361\u7684\u6807\u9898\u5728\u6750\u6599\u91CC\u6CA1\u6709\u641C\u5230\u5BF9\u5E94\u6BB5\u843D\uFF0C\u4E0D\u8981\u51ED\u6750\u6599\u5224\u77E5\u8BC6\u5BF9\u9519\uFF09" : "")
          });
          let raw = "";
          try {
            const result = await countedStream(id, {
              provider: selection.provider,
              model: selection.model,
              messages: [{ role: "user", content: [{ type: "text", text: instruction }] }],
              maxTokens: 4e3,
              reasoningEffort: effort,
              signal: run.controller.signal
            });
            raw = result.text || "";
          } catch (error) {
            if (!run.cancelled) run.error = run.error || String(error?.message || error);
          }
          if (raw.trim()) {
            try {
              const parsed = parsePlan(raw);
              for (const item of Array.isArray(parsed?.findings) ? parsed.findings : []) {
                const cardId = String(item?.cardId || "");
                const message = String(item?.message || "").trim().slice(0, 200);
                if (!byId.has(cardId) || !message) continue;
                const duplicated = run.findings.some((f) => f.cardId === cardId && f.message === message);
                if (duplicated) continue;
                const kind = AUDIT_KINDS.has(String(item?.kind)) ? String(item.kind) : "unsure";
                run.findings.push({
                  id: "f" + (run.findings.length + 1),
                  cardId,
                  kind,
                  kindLabel: AUDIT_LABELS[kind],
                  message,
                  evidence: String(item?.evidence || "").trim().slice(0, 200),
                  chunk: chunk.label
                });
              }
            } catch {
              run.error = run.error || "\u6709\u4E00\u5757\u6CA1\u6709\u8FD4\u56DE\u5408\u6CD5 JSON";
            }
          }
        }
        run.progress += 1;
      }
      run.phase = run.cancelled ? "stopped" : "done";
    } catch (error) {
      if (run.cancelled) {
        run.phase = "stopped";
      } else {
        run.phase = "error";
        run.error = run.error || String(error?.message || error);
      }
    } finally {
      run.stopped = Boolean(run.cancelled);
      run.finished = true;
      run.finishedAt = (/* @__PURE__ */ new Date()).toISOString();
    }
  })();
  return { runId: run.runId, total: run.total, skipped, hasMaterials: run.hasMaterials };
}
var EXPLAIN_CACHE = /* @__PURE__ */ new Map();
var EXPLAIN_INFLIGHT = /* @__PURE__ */ new Map();
var EXPLAIN_CACHE_MAX = 40;
var EXPLAIN_CACHE_TTL = 15 * 60 * 1e3;
async function explainWithCache(id, instruction, key, images, scopeIds) {
  const trimmed = (text) => String(text || "").trim();
  const options = {
    ...Array.isArray(images) && images.length ? { images } : null,
    ...Array.isArray(scopeIds) && scopeIds.length ? { scopeIds } : null
  };
  if (!key) {
    const outcome = await sessionAgents().ask(id, instruction, options);
    return trimmed(outcome.text);
  }
  const hit = EXPLAIN_CACHE.get(key);
  if (hit && Date.now() - hit.at < EXPLAIN_CACHE_TTL) return hit.text;
  if (EXPLAIN_INFLIGHT.has(key)) return EXPLAIN_INFLIGHT.get(key);
  const task = sessionAgents().ask(id, instruction, options).then((outcome) => trimmed(outcome.text));
  EXPLAIN_INFLIGHT.set(key, task);
  try {
    const text = await task;
    if (text) {
      EXPLAIN_CACHE.set(key, { text, at: Date.now() });
      while (EXPLAIN_CACHE.size > EXPLAIN_CACHE_MAX) {
        const oldest = EXPLAIN_CACHE.keys().next().value;
        EXPLAIN_CACHE.delete(oldest);
      }
    }
    return text;
  } finally {
    EXPLAIN_INFLIGHT.delete(key);
  }
}
async function countedStream(id, options, onDelta, onThinking) {
  const result = await streamText(HOST_CTX, options, onDelta, onThinking);
  addUsage(mapDir(id), result.usage).catch(() => {
  });
  return result;
}
async function lowestEffort(selection) {
  try {
    const info = await serviceOf(HOST_CTX, "llm")?.resolveModelInfo?.(selection.provider, selection.model);
    const efforts = info && info.reasoning && Array.isArray(info.reasoning.efforts) ? info.reasoning.efforts : [];
    return efforts.length ? efforts[0].id : void 0;
  } catch {
    return void 0;
  }
}
var QUIZ_GROUP_MAX = 10;
var QUIZ_MATERIAL_MAX = 6e3;
function quizGroup(doc, card) {
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  const edges = Array.isArray(doc.edges) ? doc.edges : [];
  const byId = new Map(cards.map((item) => [item.id, item]));
  const seen = /* @__PURE__ */ new Set([card.id]);
  const out = [];
  const push = (id, relation) => {
    if (!id || seen.has(id) || out.length >= QUIZ_GROUP_MAX) return;
    const hit = byId.get(id);
    if (!hit) return;
    seen.add(id);
    out.push({ id, relation, text: String(hit.text || "").replace(/\s+/g, " ").trim().slice(0, 260) });
  };
  const parentOf = /* @__PURE__ */ new Map();
  for (const edge of edges) {
    if (!auditIsTrunk(edge) || !byId.has(edge.from) || !byId.has(edge.to)) continue;
    if (!parentOf.has(edge.to)) parentOf.set(edge.to, edge.from);
  }
  let cursor = parentOf.get(card.id);
  let depth = 0;
  while (cursor && depth < 3) {
    push(cursor, depth === 0 ? "\u4E3B\u5E72 \xB7 \u7236\u5361" : "\u4E3B\u5E72 \xB7 \u66F4\u4E0A\u4E00\u5C42");
    cursor = parentOf.get(cursor);
    depth += 1;
  }
  for (const edge of edges) {
    if (!auditIsTrunk(edge) || edge.from !== card.id) continue;
    push(edge.to, "\u4E3B\u5E72 \xB7 \u5B50\u5361");
  }
  for (const edge of edges) {
    if (auditIsTrunk(edge) || edge.from !== card.id && edge.to !== card.id) continue;
    const type = BRANCH_NAMES[edge.type] || (edge.kind === "related" ? "\u5173\u8054" : "\u652F\u7EBF");
    push(edge.from === card.id ? edge.to : edge.from, "\u652F\u7EBF \xB7 " + type);
  }
  return out;
}
async function startQuiz(id, cardId) {
  const doc = await readDocFile(id);
  const card = (doc.cards || []).find((item) => item.id === cardId);
  if (!card) throw new Error("\u627E\u4E0D\u5230\u8FD9\u5F20\u5361");
  const tags = Array.isArray(card.tags) ? card.tags : [];
  if (!tags.includes("\u516C\u5F0F") && !tags.includes("\u6982\u5FF5")) throw new Error("\u8FD9\u5F20\u5361\u6CA1\u6709\u300C\u516C\u5F0F\u300D\u6216\u300C\u6982\u5FF5\u300D\u6807\u7B7E\uFF0C\u4E0D\u80FD\u51FA\u9898");
  const group = quizGroup(doc, card);
  const materials = await loadMaterials(id);
  const queries = [
    String(card.text || "").replace(/^#{1,6}\s*/, "").replace(/\s+/g, " ").trim().slice(0, 24),
    ...group.map((item) => String(item.text || "").replace(/\s+/g, " ").trim().slice(0, 20))
  ].filter(Boolean).slice(0, 4);
  const found = await searchMaterialsSmart(id, materials, queries, { limit: 3, maxChars: QUIZ_MATERIAL_MAX, expand: true });
  const materialText = found.text;
  const selection = await modelChoiceFor(id);
  const effort = await lowestEffort(selection);
  const instruction = quizInstruction({
    docTitle: doc.title,
    card,
    group,
    relations: auditRelations(doc, [card.id, ...group.map((item) => item.id)]),
    materialText
  });
  const result = await countedStream(id, {
    provider: selection.provider,
    model: selection.model,
    messages: [{ role: "user", content: [{ type: "text", text: instruction }] }],
    maxTokens: 4e3,
    reasoningEffort: effort
  });
  const raw = String(result?.text || "");
  if (!raw.trim()) throw new Error("\u6A21\u578B\u6CA1\u6709\u8F93\u51FA\u5185\u5BB9\uFF0C\u518D\u70B9\u4E00\u6B21\u8BD5\u8BD5");
  let parsed = null;
  try {
    parsed = parsePlan(raw);
  } catch {
    throw new Error("\u6A21\u578B\u6CA1\u6709\u8FD4\u56DE\u5408\u6CD5 JSON\uFF0C\u518D\u70B9\u4E00\u6B21\u8BD5\u8BD5");
  }
  const question = String(parsed?.question || "").trim().slice(0, 800);
  const answer = String(parsed?.answer || "").trim().slice(0, 1200);
  if (!question) throw new Error("\u6A21\u578B\u6CA1\u6709\u7ED9\u51FA\u9898\u76EE\uFF0C\u518D\u70B9\u4E00\u6B21\u8BD5\u8BD5");
  let figure = null;
  const svg = String(parsed?.figure?.svg || "").trim();
  if (svg) {
    try {
      const saved = await saveGeneratedAsset(id, svg);
      figure = { rel: saved.rel, caption: String(parsed.figure.caption || "\u9898\u76EE\u56FE").slice(0, 60) };
    } catch {
      figure = null;
    }
  }
  return { cardId, question, answer, figure, used: group.map((item) => item.id) };
}
async function keepQuiz(id, payload) {
  const question = String(payload?.question || "").trim();
  const answer = String(payload?.answer || "").trim();
  if (!question) throw new Error("\u9898\u76EE\u662F\u7A7A\u7684");
  const rel = String(payload?.figure?.rel || "");
  const safeRel = /^assets\/[A-Za-z0-9._-]+$/.test(rel) && existsSync3(join9(mapDir(id), rel)) ? rel : "";
  const plan = {
    mode: "merge",
    attachTo: String(payload?.cardId || "") || null,
    cards: [
      { key: "quiz-q", text: question.slice(0, 600) + (safeRel ? "\n\n![](" + safeRel + ")" : ""), tags: ["\u9898\u89E3"], parent: null },
      { key: "quiz-a", text: (answer || "\uFF08\u7B54\u6848\u7565\uFF09").slice(0, 900), tags: ["\u9898\u89E3"], parent: "none" }
    ],
    edges: [{ from: "quiz-q", to: "quiz-a", kind: "branch", type: "answer" }],
    reason: "\u51FA\u9898"
  };
  const applied = await applyPlanToMap(id, plan, { relayout: false });
  return { revision: applied.revision, ids: applied.ids };
}
var CHAPTER_CHARS = 12e3;
var PIECE_CHARS = 6e3;
var MAX_CHAPTERS = 60;
function collectFigureImages(materials, limit = 4) {
  const out = [];
  for (const material of Array.isArray(materials) ? materials : []) {
    for (const img of material.images || []) {
      if (out.length >= limit) return out;
      out.push({ ...img, source: material.name });
    }
  }
  return out;
}
async function runChunkedBuild(id, run, store, options) {
  const { materials, figureImages, instruction, selection, effort } = options;
  const chapters = [];
  for (const material of materials) {
    for (const chapter of planChapters(material.text, CHAPTER_CHARS)) {
      chapters.push({ ...chapter, material: material.name });
    }
  }
  if (!chapters.length) throw new Error("\u6CA1\u80FD\u4ECE\u6750\u6599\u91CC\u6392\u51FA\u7AE0\u8282");
  const capped = chapters.slice(0, MAX_CHAPTERS);
  const dropped = chapters.length - capped.length;
  const total = materials.reduce((sum, item) => sum + item.text.length, 0);
  store.log(
    run,
    `\u6750\u6599\u5171 ${total} \u5B57 \u2192 \u6392\u6210 ${capped.length} \u7AE0` + (dropped ? `\uFF08\u672C\u6B21\u5148\u5EFA\u8FD9\u4E9B\uFF0C\u5269\u4E0B ${dropped} \u7AE0\u518D\u70B9\u4E00\u6B21\u300C\u7528\u6750\u6599\u751F\u6210\u5BFC\u56FE\u300D\u4F1A\u63A5\u7740\u5EFA\uFF09` : "")
  );
  run.phase = "\u5EFA\u76EE\u5F55";
  const before = await readDocFile(id);
  const existingTitles = /* @__PURE__ */ new Map();
  for (const card of before.cards || []) {
    if ((card.level || 0) < 1) continue;
    const title = String(card.text || "").replace(/^#{1,6}\s*/, "").trim();
    if (title && !existingTitles.has(title)) existingTitles.set(title, card.id);
  }
  const needCreate = capped.filter((chapter) => !existingTitles.has(chapter.title));
  let createdIds = [];
  if (needCreate.length) {
    const outline = await applyPlanToMap(
      id,
      {
        mode: "merge",
        attachTo: buildContext(before).rootId,
        cards: needCreate.map((chapter, index) => ({ key: "ch" + index, level: 2, text: "## " + chapter.title, tags: [] })),
        edges: [],
        reason: "\u6309\u6750\u6599\u76EE\u5F55\u5EFA\u7AE0"
      },
      { relayout: false }
    );
    createdIds = Array.isArray(outline.ids) ? outline.ids : [];
    store.log(run, `\u65B0\u5EFA ${createdIds.length} \u4E2A\u7AE0\u8282\u70B9\uFF08\u53E6\u6709 ${capped.length - needCreate.length} \u4E2A\u540C\u540D\u6807\u9898\u5361\u76F4\u63A5\u590D\u7528\uFF09`);
  } else {
    store.log(run, "\u7AE0\u8282\u70B9\u90FD\u5DF2\u6709\uFF0C\u53EA\u8865\u5361\u7247\u5185\u5BB9");
  }
  const chapterIds = [];
  let createdCursor = 0;
  for (const chapter of capped) {
    const reused = existingTitles.get(chapter.title);
    if (reused) {
      chapterIds.push(reused);
      continue;
    }
    chapterIds.push(createdIds[createdCursor] || "");
    createdCursor += 1;
  }
  const builtChapters = new Set(
    (before.edges || []).filter((edge) => edge.kind !== "related" && edge.kind !== "branch").map((edge) => edge.from)
  );
  const piecesTotal = capped.reduce((sum, chapter) => sum + Math.max(1, cutByParagraph(chapter.text, PIECE_CHARS).length), 0);
  let cards = 0;
  let edges = 0;
  let done = 0;
  let revision = "";
  const attachments = serviceOf(HOST_CTX, "attachments");
  for (let chapterIndex = 0; chapterIndex < capped.length; chapterIndex += 1) {
    const chapter = capped[chapterIndex];
    const attachTo = chapterIds[chapterIndex] || "";
    const pieces = cutByParagraph(chapter.text, PIECE_CHARS);
    if (attachTo && builtChapters.has(attachTo)) {
      done += pieces.length;
      store.log(run, `\u7B2C ${chapterIndex + 1}/${capped.length} \u7AE0\u300C${chapter.title}\u300D\u5DF2\u7ECF\u6709\u5361\u7247\uFF0C\u8DF3\u8FC7`);
      continue;
    }
    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex += 1) {
      done += 1;
      run.phase = `\u7B2C ${done}/${piecesTotal} \u7247`;
      store.log(run, `\u7B2C ${chapterIndex + 1}/${capped.length} \u7AE0\u300C${chapter.title}\u300D\xB7 \u7B2C ${pieceIndex + 1}/${pieces.length} \u7247 \xB7 ${pieces[pieceIndex].length} \u5B57`);
      try {
        const live = await readDocFile(id);
        const scope = `\u3010\u8FD9\u4E00\u7247\u3011\u8FD9\u662F\u6750\u6599\u300C${chapter.material}\u300D\u91CC\u7684\u300C${chapter.title}\u300D\u7B2C ${pieceIndex + 1}/${pieces.length} \u6BB5\u3002\u53EA\u5EFA\u8FD9\u4E00\u5C0F\u6BB5\u91CC\u8BB2\u5230\u7684\u4E1C\u897F\uFF1B\u7AE0\u8282\u70B9\u5DF2\u7ECF\u6709\u4E86\uFF08id=${attachTo || "\u6839\u5361"}\uFF09\uFF0C\u4E0D\u8981\u518D\u5EFA\u540C\u540D\u6807\u9898\u5361\uFF0C\u4E5F\u4E0D\u8981\u91CD\u590D\u56FE\u4E0A\u5DF2\u6709\u7684\u5361\u3002`;
        const prompt = buildPrompt({
          context: buildContext(live),
          materials: [{ name: `${chapter.material} \xB7 ${chapter.title}`, text: pieces[pieceIndex] }],
          instruction: instruction ? instruction + "\n\n" + scope : scope
        });
        const content = [{ type: "text", text: prompt }];
        const imagesForPiece = pieceIndex === 0 ? figureImages : [];
        if (attachments && imagesForPiece.length) {
          for (const img of imagesForPiece) {
            try {
              const bytes = await readFile8(join9(mapDir(id), img.rel));
              const saved = await attachments.saveImage({ data: bytes, mediaType: img.mime || "image/png", name: basename2(img.rel) });
              content.push({ type: "image", attachment: saved });
            } catch {
            }
          }
        }
        const result = await countedStream(id, {
          provider: selection.provider,
          model: selection.model,
          messages: [{ role: "user", content }],
          maxTokens: 12e3,
          reasoningEffort: effort
        });
        const raw = String(result.text || "");
        if (!raw.trim()) {
          store.log(run, "\u8FD9\u4E00\u7247\u6CA1\u6709\u8F93\u51FA\uFF0C\u8DF3\u8FC7");
          continue;
        }
        let plan = null;
        try {
          plan = parsePlan(raw);
        } catch {
          store.log(run, "\u8FD9\u4E00\u7247 JSON \u6CA1\u89E3\u6790\u51FA\u6765\uFF0C\u8DF3\u8FC7");
          continue;
        }
        plan.mode = "merge";
        plan.attachTo = attachTo;
        const applied = await applyPlanToMap(id, plan, { images: imagesForPiece, relayout: false });
        cards += applied.cards || 0;
        edges += applied.edges || 0;
        revision = applied.revision || revision;
        if (applied.droppedCards || applied.droppedEdges) {
          store.log(run, "\u8FD9\u4E00\u7247\u6A21\u578B\u7ED9\u7684\u8D85\u51FA\u4E0A\u9650\uFF0C\u5C11\u5199\u4E86 " + (applied.droppedCards || 0) + " \u5F20\u5361 / " + (applied.droppedEdges || 0) + " \u6761\u8FDE\u7EBF");
        }
      } catch (error) {
        store.log(run, "\u8FD9\u4E00\u7247\u5931\u8D25\uFF1A" + String(error?.message || error).slice(0, 120));
      }
    }
  }
  if (cards > 0) revision = await requestRelayout(id) || revision;
  await store.finish(run, {
    phase: "done",
    cards,
    edges,
    mode: "merge",
    reason: `\u6750\u6599 ${total} \u5B57 \u2192 ${capped.length} \u7AE0\uFF08\u9010\u7247\u5EFA\u5361\uFF09` + (dropped ? `\uFF1B\u8FD8\u6709 ${dropped} \u7AE0\u6CA1\u5EFA\uFF0C\u70B9\u300C\u7EE7\u7EED\u751F\u6210\u300D\u4F1A\u63A5\u7740\u5EFA` : ""),
    revision
  });
  return { cards, edges, dropped };
}
async function runAgent(id, instruction, materialId) {
  const existing = RUNS.get(id);
  if (existing && !existing.done) throw new Error("\u8FD9\u5F20\u5BFC\u56FE\u6B63\u5728\u751F\u6210\uFF0C\u5148\u7B49\u5B83\u8DD1\u5B8C");
  const wanted = materialId ? String(materialId) : "";
  if (wanted) {
    const list = await loadMaterials(id);
    const found = list.find((item) => item.id === wanted);
    if (!found) throw new Error("\u8FD9\u4EFD\u6750\u6599\u5DF2\u7ECF\u4E0D\u5728\u4E86");
    if (found.generatedAt && !found.generatedPartial) throw new Error("\u300C" + found.name + "\u300D\u5DF2\u7ECF\u751F\u6210\u8FC7\u5BFC\u56FE\u4E86\uFF0C\u4E0D\u91CD\u590D\u751F\u6210");
  }
  const mapDirPath = mapDir(id);
  const runId = "run_" + Date.now().toString(36);
  const store = createRunStore(mapDirPath);
  const run = await store.start(runId);
  RUNS.set(id, run);
  (async () => {
    try {
      run.phase = "reading";
      store.log(run, "\u8BFB\u53D6\u6750\u6599");
      const doc = await readDocFile(id);
      try {
        await sessionAgents().patchBinding(id, {
          name: doc.title,
          workspace: "mindmap",
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
      } catch {
      }
      const all = await loadMaterials(id);
      if (!all.length) throw new Error("\u8FD8\u6CA1\u6709\u5BFC\u5165\u6750\u6599");
      const chosen = wanted ? all.find((item) => item.id === wanted) : null;
      if (wanted && !chosen) throw new Error("\u8FD9\u4EFD\u6750\u6599\u5DF2\u7ECF\u4E0D\u5728\u4E86");
      run.materialId = chosen ? chosen.id : null;
      const readable = [];
      for (const item of chosen ? [chosen] : all) {
        let text = "";
        if (item.textFile) {
          try {
            text = await readFile8(join9(mapDirPath, item.textFile), "utf8");
          } catch {
            text = "";
          }
        }
        if (text.trim()) readable.push({ ...item, text });
      }
      if (!readable.length) {
        throw new Error(chosen ? "\u8FD9\u4EFD\u6750\u6599\u6CA1\u6709\u53EF\u8BFB\u6B63\u6587\uFF08\u53EF\u80FD\u662F\u56FE\u7247\u6216\u626B\u63CF\u4EF6\uFF09" : "\u6750\u6599\u91CC\u6CA1\u6709\u53EF\u8BFB\u6B63\u6587\uFF08\u53EF\u80FD\u90FD\u662F\u56FE\u7247\u6216\u626B\u63CF\u4EF6\uFF09");
      }
      const totalChars = readable.reduce((sum, item) => sum + item.text.length, 0);
      const selection = await modelChoiceFor(id);
      let efforts = [];
      try {
        const info = await serviceOf(HOST_CTX, "llm")?.resolveModelInfo?.(selection.provider, selection.model);
        efforts = effortIds(info);
      } catch {
      }
      const wantedEffort = selection.effort || "auto";
      const context = buildContext(doc);
      const figureImages = collectFigureImages(readable, 4);
      let prompt = "";
      let mode = chooseMode({ materialChars: totalChars, cardCount: context.cardCount });
      if (mode === "single") {
        prompt = buildPrompt({ context, materials: readable, instruction });
        mode = chooseMode({ materialChars: totalChars, promptChars: prompt.length, cardCount: context.cardCount });
      }
      const effort = pickEffort(efforts, wantedEffort, mode);
      const retryEffort = bumpEffort(efforts, effort);
      store.log(
        run,
        "\u751F\u6210\u65B9\u5F0F\uFF1A" + (mode === "chunked" ? "\u9010\u7247" : "\u4E00\u6B21") + "\uFF08\u6750\u6599 " + totalChars + " \u5B57" + (prompt ? " \xB7 \u63D0\u793A\u8BCD " + prompt.length + " \u5B57" : "") + " \xB7 \u73B0\u6709\u5361\u7247 " + context.cardCount + "\uFF09\xB7 \u63A8\u7406\u6863 " + (effort || "\u9ED8\u8BA4") + (wantedEffort === "auto" ? "\uFF08\u81EA\u52A8\uFF09" : "")
      );
      const buildChunked = async () => {
        const chunked = await runChunkedBuild(id, run, store, {
          doc,
          materials: readable,
          figureImages,
          instruction,
          selection,
          effort: pickEffort(efforts, wantedEffort, "chunked")
        });
        if (!chunked.cards) throw new Error("\u4E00\u7247\u90FD\u6CA1\u5EFA\u6210\uFF08\u6A21\u578B\u6CA1\u6709\u8FD4\u56DE\u53EF\u7528\u5185\u5BB9\uFF09\uFF0C\u53EF\u4EE5\u91CD\u8BD5\u6216\u6362\u4E2A\u6A21\u578B");
        await markMaterialGenerated(id, chosen?.id, {
          cards: chunked.cards,
          partial: chunked.dropped > 0,
          remaining: chunked.dropped
        });
        return chunked;
      };
      if (mode === "chunked") {
        await buildChunked();
        return;
      }
      const materials = readable;
      store.log(run, "\u6750\u6599 " + materials.length + " \u4EFD \xB7 \u63D0\u793A\u8BCD " + prompt.length + " \u5B57 \xB7 \u73B0\u6709\u5361\u7247 " + context.cardCount);
      const attachments = serviceOf(HOST_CTX, "attachments");
      const content = [{ type: "text", text: prompt }];
      if (attachments && figureImages.length) {
        for (const img of figureImages) {
          try {
            const bytes = await readFile8(join9(mapDirPath, img.rel));
            const saved = await attachments.saveImage({ data: bytes, mediaType: img.mime || "image/png", name: basename2(img.rel) });
            content.push({ type: "image", attachment: saved });
          } catch (error) {
            store.log(run, "\u56FE\u7247\u9644\u52A0\u5931\u8D25\uFF1A" + String(error.message || error));
          }
        }
        store.log(run, "\u9644\u4E0A " + (content.length - 1) + " \u5F20\u56FE\u7ED9\u6A21\u578B");
      }
      run.phase = "thinking";
      store.log(run, "\u6A21\u578B\u5F00\u59CB\u751F\u6210\uFF08" + (selection.model || "\u9ED8\u8BA4") + (effort ? " \xB7 " + effort : "") + "\uFF09");
      let plan = null;
      try {
        const result = await countedStream(id, {
          provider: selection.provider,
          model: selection.model,
          messages: [{ role: "user", content }],
          maxTokens: 12e3,
          reasoningEffort: effort
        });
        const raw = result.text;
        store.log(run, "\u6A21\u578B\u8FD4\u56DE " + raw.length + " \u5B57 \xB7 \u7ED3\u675F\u539F\u56E0 " + (typeof result.finishReason === "string" ? result.finishReason : JSON.stringify(result.finishReason || null)));
        if (!raw.trim()) throw new Error("\u6A21\u578B\u6CA1\u6709\u8F93\u51FA\u6B63\u6587");
        run.phase = "parsing";
        try {
          plan = parsePlan(raw);
        } catch (error) {
          store.log(run, "\u7B2C\u4E00\u6B21 JSON \u89E3\u6790\u5931\u8D25\uFF0C\u63D0\u4E00\u6863\u63A8\u7406\u91CD\u8BD5\u4E00\u6B21");
          const retry = await countedStream(id, {
            provider: selection.provider,
            model: selection.model,
            messages: [
              { role: "user", content },
              { role: "assistant", content: [{ type: "text", text: raw.slice(0, 6e3) }] },
              { role: "user", content: [{ type: "text", text: "\u4E0A\u9762\u7684\u8F93\u51FA\u4E0D\u662F\u5408\u6CD5 JSON\u3002\u8BF7\u53EA\u8F93\u51FA\u90A3\u4E00\u4E2A JSON \u5BF9\u8C61\uFF0C\u4E0D\u8981\u4EFB\u4F55\u89E3\u91CA\u6216\u4EE3\u7801\u5757\u3002" }] }
            ],
            maxTokens: 12e3,
            reasoningEffort: retryEffort
          });
          store.log(run, "\u91CD\u8BD5\u8FD4\u56DE " + retry.text.length + " \u5B57 \xB7 \u63A8\u7406\u6863 " + (retryEffort || "\u9ED8\u8BA4"));
          plan = parsePlan(retry.text);
        }
      } catch (error) {
        const reason = String(error && error.message ? error.message : error);
        if (!/JSON|没有输出正文|没有返回/.test(reason)) throw error;
        store.log(run, "\u4E00\u6B21\u8BF7\u6C42\u5931\u8D25\uFF08" + reason.slice(0, 80) + "\uFF09\uFF0C\u6539\u7528\u9010\u7247\u751F\u6210\u515C\u5E95");
        await buildChunked();
        return;
      }
      run.phase = "applying";
      const applied = await applyPlanToMap(id, plan, {
        images: figureImages.map((img) => ({ rel: img.rel, source: img.source }))
      });
      if (!applied.cards && !applied.edges) throw new Error("\u6A21\u578B\u6CA1\u6709\u7ED9\u51FA\u4EFB\u4F55\u5361\u7247");
      store.log(run, "\u5199\u5165 " + applied.cards + " \u5F20\u5361\u3001" + applied.edges + " \u6761\u8FDE\u7EBF");
      if (applied.droppedCards || applied.droppedEdges) {
        store.log(run, "\u6CE8\u610F\uFF1A\u6A21\u578B\u4E00\u6B21\u7ED9\u4E86\u8D85\u51FA\u4E0A\u9650\u7684\u5185\u5BB9\uFF0C\u5C11\u5199\u4E86 " + (applied.droppedCards || 0) + " \u5F20\u5361 / " + (applied.droppedEdges || 0) + " \u6761\u8FDE\u7EBF\uFF08\u518D\u70B9\u4E00\u6B21\u751F\u6210\u53EF\u63A5\u7740\u5EFA\uFF09");
      }
      await store.finish(run, { phase: "done", cards: applied.cards, edges: applied.edges, mode: applied.mode, reason: applied.reason, revision: applied.revision });
      await markMaterialGenerated(id, chosen?.id, { cards: applied.cards, partial: false });
    } catch (error) {
      await store.finish(run, { phase: "error", error: String(error && error.message ? error.message : error) });
    }
  })();
  return { runId, run };
}
var BACKUPS = join9(DATA, "backups");
var BACKUP_KEEP = 20;
var BACKUP_MIN_INTERVAL = 45e3;
var LAST_BACKUP = /* @__PURE__ */ new Map();
function backupDir(id) {
  return join9(BACKUPS, id);
}
function stampOf(date) {
  const p = (n) => String(n).padStart(2, "0");
  return date.getFullYear() + p(date.getMonth() + 1) + p(date.getDate()) + "-" + p(date.getHours()) + p(date.getMinutes()) + p(date.getSeconds()) + "-" + String(date.getMilliseconds()).padStart(3, "0");
}
async function snapshotMap(id, text) {
  try {
    const dir = backupDir(id);
    await mkdir8(dir, { recursive: true });
    await writeFile8(join9(dir, stampOf(/* @__PURE__ */ new Date()) + ".dshmm"), text, "utf8");
    const files = (await readdir2(dir)).filter((f) => f.endsWith(".dshmm")).sort();
    while (files.length > BACKUP_KEEP) {
      await rm2(join9(dir, files.shift()), { force: true });
    }
    LAST_BACKUP.set(id, Date.now());
  } catch {
  }
}
async function maybeSnapshot(id, text) {
  const last = LAST_BACKUP.get(id) || 0;
  if (Date.now() - last < BACKUP_MIN_INTERVAL) return;
  await snapshotMap(id, text);
}
async function listBackups(id) {
  const dir = backupDir(id);
  let files = [];
  try {
    files = (await readdir2(dir)).filter((f) => /^\d{8}-\d{6}(-\d{3})?\.dshmm$/.test(f)).sort().reverse();
  } catch {
    return { backups: [] };
  }
  const backups = [];
  for (const name of files) {
    let cards = 0;
    let bytes = 0;
    try {
      const raw = await readFile8(join9(dir, name), "utf8");
      bytes = Buffer.byteLength(raw);
      cards = (JSON.parse(raw).cards || []).length;
    } catch {
    }
    backups.push({
      name,
      at: name.slice(0, 4) + "-" + name.slice(4, 6) + "-" + name.slice(6, 8) + " " + name.slice(9, 11) + ":" + name.slice(11, 13) + ":" + name.slice(13, 15),
      cards,
      bytes
    });
  }
  return { backups };
}
async function restoreBackup(id, name) {
  if (!/^\d{8}-\d{6}(-\d{3})?\.dshmm$/.test(String(name || ""))) throw new Error("\u5FEB\u7167\u540D\u4E0D\u5408\u6CD5");
  const file = join9(backupDir(id), name);
  const raw = await readFile8(file, "utf8");
  const parsed = JSON.parse(raw);
  const current = await readDocFile(id).catch(() => null);
  if (current) await snapshotMap(id, JSON.stringify(current, null, 2));
  const { core } = normalizeDoc2(parsed, id, parsed.title);
  const doc = packDoc(core);
  await writeDocFile(id, doc);
  const index = await readIndex();
  const entry = index.maps.find((m) => m.id === id);
  if (entry) {
    entry.updatedAt = doc.updatedAt;
    entry.title = doc.title;
    await writeIndex(index);
  }
  return { doc };
}
var DRAW = join9(DATA, "drawings");
var DRAW_DRAFTS = join9(DRAW, "drafts.json");
var DRAW_TEMPLATES = join9(DRAW, "templates.json");
var DRAW_DRAFT_LIMIT = 200;
var DRAW_TEMPLATE_LIMIT = 60;
var DRAW_BYTES = 1.6 * 1024 * 1024;
function drawId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
}
function drawDoc(raw) {
  const doc = normalizeDoc(raw);
  if (JSON.stringify(doc).length > DRAW_BYTES) throw new Error("\u8FD9\u5F20\u7ED8\u56FE\u592A\u5927\u4E86\uFF0C\u5B58\u4E0D\u4E0B\uFF08\u4E0A\u9650\u7EA6 1.6MB\uFF09");
  return doc;
}
async function readDrawList(file, key) {
  try {
    const parsed = JSON.parse(await readFile8(file, "utf8"));
    return Array.isArray(parsed[key]) ? parsed[key] : [];
  } catch {
    return [];
  }
}
async function writeDrawList(file, key, list) {
  await mkdir8(DRAW, { recursive: true });
  const tmp = file + ".tmp";
  await writeFile8(tmp, JSON.stringify({ version: 1, [key]: list }, null, 2), "utf8");
  await rename4(tmp, file);
}
async function listDrawDrafts() {
  const list = await readDrawList(DRAW_DRAFTS, "drafts");
  const index = await readIndex();
  const titles = new Map(index.maps.map((m) => [m.id, m.title]));
  return {
    drafts: list.map((draft) => ({ ...draft, mapTitle: draft.mapId ? titles.get(draft.mapId) || draft.mapTitle || "" : draft.mapTitle || "" })).sort((a, b) => String(b.at).localeCompare(String(a.at)))
  };
}
async function saveDrawDraft(payload) {
  return serial2(async () => {
    const list = await readDrawList(DRAW_DRAFTS, "drafts");
    const id = /^dr_[a-z0-9]+$/.test(String(payload.id || "")) ? String(payload.id) : drawId("dr_");
    const mapId = /^mm_[a-z0-9]+$/.test(String(payload.mapId || "")) ? String(payload.mapId) : "";
    const index = await readIndex();
    const entry = mapId ? index.maps.find((m) => m.id === mapId) : null;
    const item = {
      id,
      title: String(payload.title || "\u672A\u547D\u540D\u8349\u7A3F").slice(0, 60),
      mapId,
      mapTitle: entry && entry.title || "",
      at: (/* @__PURE__ */ new Date()).toISOString(),
      doc: drawDoc(payload.doc)
    };
    const next = [item, ...list.filter((draft) => draft.id !== id)].slice(0, DRAW_DRAFT_LIMIT);
    await writeDrawList(DRAW_DRAFTS, "drafts", next);
    return { draft: item };
  });
}
async function removeDrawDraft(id) {
  const clean = String(id || "");
  if (!/^dr_[a-z0-9]+$/.test(clean)) throw new Error("\u8349\u7A3F id \u4E0D\u5408\u6CD5");
  return serial2(async () => {
    const list = await readDrawList(DRAW_DRAFTS, "drafts");
    await writeDrawList(DRAW_DRAFTS, "drafts", list.filter((draft) => draft.id !== clean));
    return { ok: true };
  });
}
async function listDrawTemplates() {
  const list = await readDrawList(DRAW_TEMPLATES, "templates");
  return { templates: list.slice().sort((a, b) => String(b.at).localeCompare(String(a.at))) };
}
async function saveDrawTemplate(payload) {
  return serial2(async () => {
    const list = await readDrawList(DRAW_TEMPLATES, "templates");
    const item = {
      id: drawId("dt_"),
      title: String(payload.title || "\u672A\u547D\u540D\u6A21\u7248").slice(0, 60),
      at: (/* @__PURE__ */ new Date()).toISOString(),
      doc: drawDoc(payload.doc)
    };
    await writeDrawList(DRAW_TEMPLATES, "templates", [item, ...list].slice(0, DRAW_TEMPLATE_LIMIT));
    return { template: item };
  });
}
async function removeDrawTemplate(id) {
  const clean = String(id || "");
  if (!/^dt_[a-z0-9]+$/.test(clean)) throw new Error("\u6A21\u7248 id \u4E0D\u5408\u6CD5");
  return serial2(async () => {
    const list = await readDrawList(DRAW_TEMPLATES, "templates");
    await writeDrawList(DRAW_TEMPLATES, "templates", list.filter((template) => template.id !== clean));
    return { ok: true };
  });
}
function sendJson(res, payload, code = 200) {
  const body = JSON.stringify(payload);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (MAX_BODY && size > MAX_BODY) {
        reject(new Error("\u8BF7\u6C42\u4F53\u8FC7\u5927\uFF08\u4E0A\u9650 " + MAX_BODY_LABEL + "\uFF0C\u53EF\u7528\u73AF\u5883\u53D8\u91CF DSH_MINDMAP_MAX_BODY_MB \u8C03\u6574\uFF0C0 = \u4E0D\u9650\uFF09"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolvePromise(text ? JSON.parse(text) : {});
      } catch (error) {
        reject(new Error("\u8BF7\u6C42\u4F53\u4E0D\u662F\u5408\u6CD5 JSON"));
      }
    });
    req.on("error", reject);
  });
}
async function handleApi(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const route = url.pathname.slice(API2.length) || "/";
  const method = req.method || "GET";
  if (method === "GET" && route === "/dsh") {
    sendJson(res, { ok: true, summary: summarize(DSH_CAPS), caps: DSH_CAPS });
    return;
  }
  if (method === "GET" && route === "/update/check") {
    const payload2 = await checkUpdate({
      pkgRoot: PKG_ROOT2,
      profileDir: process.env.DSH_PROFILE_DIR,
      caps: DSH_CAPS,
      force: url.searchParams.get("force") === "1"
    });
    payload2.state = reconcile(payload2.state, payload2.current) || { phase: "idle" };
    payload2.canApply = Boolean(serviceOf(HOST_CTX, "pluginManager")) && payload2.install?.mode !== "local";
    sendJson(res, payload2);
    return;
  }
  if (method === "GET" && route === "/update/state") {
    sendJson(res, currentState());
    return;
  }
  if (method === "GET" && route === "/maps") {
    sendJson(res, await listMaps());
    return;
  }
  if (method === "GET" && route === "/map/read") {
    const id = String(url.searchParams.get("id") || "");
    if (!/^mm_[a-z0-9]+$/.test(id) || !existsSync3(join9(MAPS, id, "map.dshmm"))) {
      sendJson(res, { error: "\u8FD9\u5F20\u5BFC\u56FE\u5DF2\u7ECF\u4E0D\u5728\u4E86", missing: true, id }, 404);
      return;
    }
    sendJson(res, await readMap(id));
    return;
  }
  if (method === "GET" && route === "/asset") {
    const asset = await readAsset(String(url.searchParams.get("id") || ""), url.searchParams.get("path"));
    res.writeHead(200, {
      "content-type": asset.type,
      "cache-control": "public, max-age=31536000, immutable",
      "content-length": asset.bytes.length
    });
    res.end(asset.bytes);
    return;
  }
  if (method === "GET" && route === "/material/list") {
    const id = String(url.searchParams.get("id") || "");
    sendJson(res, { materials: await loadMaterials(id) });
    return;
  }
  if (method === "GET" && route === "/model/config") {
    const id = String(url.searchParams.get("id") || "");
    const dir = join9(mapDir(id), "mindmap");
    const catalog = await buildCatalog(HOST_CTX);
    const choice = await resolveChoice(HOST_CTX, dir);
    sendJson(res, { catalog, choice });
    return;
  }
  if (method === "GET" && route === "/asset/exists") {
    const id = String(url.searchParams.get("id") || "");
    const rel = String(url.searchParams.get("path") || "");
    const ok = /^assets\/[A-Za-z0-9._-]+$/.test(rel) && existsSync3(join9(mapDir(id), rel));
    sendJson(res, { ok });
    return;
  }
  if (method === "GET" && route === "/map/backups") {
    const id = String(url.searchParams.get("id") || "");
    sendJson(res, await listBackups(id));
    return;
  }
  if (method === "GET" && route === "/draw/drafts") {
    sendJson(res, await listDrawDrafts());
    return;
  }
  if (method === "GET" && route === "/draw/templates") {
    sendJson(res, await listDrawTemplates());
    return;
  }
  if (method === "GET" && route === "/agent/history") {
    const id = String(url.searchParams.get("id") || "");
    const dir = mapDir(id);
    sendJson(res, { messages: await listChat(dir), total: await chatTotal(dir) });
    return;
  }
  if (method === "GET" && route === "/agent/history-before") {
    const id = String(url.searchParams.get("id") || "");
    const beforeId = String(url.searchParams.get("beforeId") || "");
    const limit = Number(url.searchParams.get("limit") || 60);
    sendJson(res, await listChatBefore(mapDir(id), beforeId, limit));
    return;
  }
  if (method === "GET" && route === "/learn/get") {
    const id = String(url.searchParams.get("id") || "");
    const key = String(url.searchParams.get("key") || "");
    sendJson(res, { progress: await getLearnProgress(id, key) });
    return;
  }
  if (method === "GET" && route === "/audit/status") {
    const id = String(url.searchParams.get("id") || "");
    sendJson(res, { run: AUDITS.get(id) || null });
    return;
  }
  if (method === "GET" && route === "/agent/status") {
    const id = String(url.searchParams.get("id") || "");
    sendJson(res, { run: RUNS.get(id) || null });
    return;
  }
  if (method === "GET" && route === "/agent/progress") {
    const id = String(url.searchParams.get("id") || "");
    sendJson(res, SESSION_AGENTS ? SESSION_AGENTS.progress(id) : { running: false });
    return;
  }
  if (method === "GET" && route === "/agent/usage") {
    const id = String(url.searchParams.get("id") || "");
    sendJson(res, usageView(await readUsage(mapDir(id))));
    return;
  }
  if (method === "GET" && route === "/agent/session") {
    const id = String(url.searchParams.get("id") || "");
    let stored = {};
    try {
      stored = JSON.parse(await readFile8(join9(mapDir(id), "mindmap", "agent.json"), "utf8"));
    } catch {
      stored = {};
    }
    const live = SESSION_AGENTS ? SESSION_AGENTS.status(id) : { live: false, sessionId: "", turns: 0, workspaceId: "" };
    sendJson(res, {
      live: Boolean(live.live),
      sessionId: live.sessionId || stored.sessionId || "",
      turns: live.turns || Number(stored.turns) || 0,
      workspaceId: live.workspaceId || stored.workspaceId || "",
      lastError: stored.lastError || "",
      lastErrorAt: stored.lastErrorAt || ""
    });
    return;
  }
  if (method !== "POST") {
    sendJson(res, { error: "\u4E0D\u652F\u6301\u7684\u65B9\u6CD5" }, 405);
    return;
  }
  if (req.headers["x-mindmap"] !== "1") {
    sendJson(res, { error: "\u7F3A\u5C11\u8BF7\u6C42\u5934" }, 403);
    return;
  }
  const payload = await readBody(req);
  switch (route) {
    case "/update/apply":
      sendJson(
        res,
        await applyUpdate({
          ctx: HOST_CTX,
          pkgRoot: PKG_ROOT2,
          profileDir: process.env.DSH_PROFILE_DIR,
          dataDir: DATA,
          caps: DSH_CAPS,
          version: String(payload.version || ""),
          tag: String(payload.tag || "")
        })
      );
      return;
    case "/map/create":
      sendJson(res, await createMap(payload.title, payload.folderId, payload.group));
      return;
    case "/map/rename":
      sendJson(res, await renameMap(String(payload.id || ""), payload.title, payload.folderId, payload.group));
      return;
    case "/map/move":
      sendJson(res, await moveMap(String(payload.id || ""), payload.folderId));
      return;
    case "/folder/create":
      sendJson(res, await createFolder(payload.name, payload.parentId));
      return;
    case "/folder/rename":
      sendJson(res, await renameFolder(String(payload.id || ""), payload.name));
      return;
    case "/folder/delete":
      sendJson(res, await deleteFolder(String(payload.id || "")));
      return;
    case "/folder/move":
      sendJson(res, await moveFolder(String(payload.id || ""), payload.parentId));
      return;
    case "/map/copy":
      sendJson(res, await copyMap(String(payload.id || "")));
      return;
    case "/map/delete":
      sendJson(res, await deleteMap(String(payload.id || "")));
      return;
    case "/map/restore":
      sendJson(res, await restoreMap(String(payload.id || "")));
      return;
    case "/map/purge":
      sendJson(res, await purgeMap(String(payload.id || "")));
      return;
    case "/map/save":
      sendJson(res, await saveMap(String(payload.id || ""), payload.doc));
      return;
    case "/asset": {
      const saved = await saveAsset(String(payload.id || ""), payload.name, payload.data);
      sendJson(res, saved);
      return;
    }
    case "/asset/derived": {
      const id = String(payload.id || "");
      const from = String(payload.from || "");
      if (!/^assets\/[A-Za-z0-9._-]+\.svg$/i.test(from)) throw new Error("\u6765\u6E90\u5FC5\u987B\u662F assets \u4E0B\u7684 svg");
      if (!existsSync3(join9(mapDir(id), from))) throw new Error("\u627E\u4E0D\u5230\u8FD9\u5F20 svg");
      const bytes = Buffer.from(String(payload.data || ""), "base64");
      if (!bytes.length) throw new Error("\u7A7A\u56FE\u7247");
      if (bytes.length > 24 * 1024 * 1024) throw new Error("\u56FE\u7247\u8D85\u8FC7 24MB");
      const target = from.replace(/\.svg$/i, ".png");
      await writeFile8(join9(mapDir(id), target), bytes);
      sendJson(res, { path: target, size: bytes.length });
      return;
    }
    case "/map/restore-backup": {
      sendJson(res, await restoreBackup(String(payload.id || ""), payload.name));
      return;
    }
    case "/draw/draft/save": {
      sendJson(res, await saveDrawDraft(payload));
      return;
    }
    case "/draw/draft/remove": {
      sendJson(res, await removeDrawDraft(payload.id));
      return;
    }
    case "/draw/template/save": {
      sendJson(res, await saveDrawTemplate(payload));
      return;
    }
    case "/draw/template/remove": {
      sendJson(res, await removeDrawTemplate(payload.id));
      return;
    }
    case "/material/import": {
      const record = await importMaterial(String(payload.id || ""), payload.name, payload.data);
      sendJson(res, { material: record });
      return;
    }
    case "/model/config": {
      const id = String(payload.id || "");
      const dir = join9(mapDir(id), "mindmap");
      const raw = payload.choice && typeof payload.choice === "object" ? payload.choice : {};
      const provider = String(raw.provider || "").trim();
      const model = String(raw.model || "").trim();
      const catalog = await buildCatalog(HOST_CTX);
      const entry = findModel(catalog, provider, model);
      if (!entry) throw new Error("\u8FD9\u4E2A\u6A21\u578B\u73B0\u5728\u4E0D\u5728\u53EF\u7528\u76EE\u5F55\u91CC\uFF0C\u8BF7\u91CD\u65B0\u9009\u4E00\u4E2A");
      const ids = effortsOf(entry).map((item) => item.id);
      let effort = String(raw.effort || "").trim();
      if (effort && ids.length && !ids.includes(effort)) throw new Error("\u300C" + model + "\u300D\u4E0D\u652F\u6301\u8FD9\u4E2A\u601D\u8003\u7B49\u7EA7");
      if (!effort) effort = defaultEffortFor(catalog, provider, model);
      const choice = { provider, model, effort };
      await writeChoice(dir, choice);
      const applied = SESSION_AGENTS ? SESSION_AGENTS.applyModel(id, choice) : false;
      sendJson(res, { choice, applied });
      return;
    }
    case "/material/remove": {
      const id = String(payload.id || "");
      const materials = await loadMaterials(id);
      const next = materials.filter((m) => m.id !== payload.materialId);
      await saveMaterials(id, next);
      sendJson(res, { ok: true, materials: next });
      return;
    }
    case "/audit/start": {
      sendJson(res, await startAudit(String(payload.id || "")));
      return;
    }
    case "/audit/stop": {
      const run = AUDITS.get(String(payload.id || ""));
      if (!run || run.finished) {
        sendJson(res, { ok: true, stopped: false });
        return;
      }
      run.cancelled = true;
      try {
        run.controller?.abort();
      } catch {
      }
      sendJson(res, { ok: true, stopped: true });
      return;
    }
    case "/quiz/start": {
      sendJson(res, await startQuiz(String(payload.id || ""), String(payload.cardId || "")));
      return;
    }
    case "/quiz/keep": {
      sendJson(res, await keepQuiz(String(payload.id || ""), payload));
      return;
    }
    case "/learn/set": {
      sendJson(res, await setLearnProgress(String(payload.id || ""), payload));
      return;
    }
    case "/agent/usage/ack": {
      const id = String(payload.id || "");
      sendJson(res, usageView(await ackUsage(mapDir(id))));
      return;
    }
    case "/agent/session/restart": {
      const id = String(payload.id || "");
      const result = SESSION_AGENTS ? await SESSION_AGENTS.restart(id) : { archived: "" };
      sendJson(res, { ok: true, ...result });
      return;
    }
    case "/agent/stop": {
      const outcome = SESSION_AGENTS ? SESSION_AGENTS.stop(String(payload.id || "")) : { ok: true, stopped: false };
      sendJson(res, outcome);
      return;
    }
    case "/agent/explain": {
      const id = String(payload.id || "");
      const cardId = String(payload.cardId || "");
      const doc = await readDocFile(id);
      const card = (doc.cards || []).find((c) => c.id === cardId);
      if (!card) {
        sendJson(res, { error: "\u627E\u4E0D\u5230\u8FD9\u5F20\u5361" }, 404);
        return;
      }
      const head = String(card.text || "").replace(/^#{1,6}\s*/, "").split("\n")[0].slice(0, 120);
      const learn = Boolean(payload.learn);
      const prefetch = Boolean(payload.prefetch);
      const pathIds = Array.isArray(payload.path) ? payload.path : [];
      const index = Number(payload.index) || 0;
      const materials = await loadMaterials(id);
      const queries = [head, ...Array.isArray(card.tags) ? card.tags : []].filter(Boolean).slice(0, 3);
      const found = await searchMaterialsSmart(id, materials, queries, { limit: 3, maxChars: 2600, expand: true });
      const materialContext = materialBlock(found, queries, materials.length > 0);
      const instruction = learn ? learningInstruction(doc, cardId, pathIds, index, materialContext) : explainInstruction(cardId, head, card, doc, materialContext);
      const figures = [...cardImageRels(card), ...Array.isArray(payload.images) ? payload.images.map(String).slice(0, 3) : []];
      const baseKey = learn ? `${id}|${cardId}|${index}|${pathIds.length}` : "";
      if (baseKey && payload.fresh) EXPLAIN_CACHE.delete(baseKey);
      const cacheKey = baseKey && !payload.fresh ? baseKey : "";
      if (prefetch) {
        await explainWithCache(id, instruction, cacheKey, figures, [cardId]).catch(() => "");
        sendJson(res, { prefetch: true });
        return;
      }
      const stamp = (/* @__PURE__ */ new Date()).toISOString();
      const recordExplain = async (text, mode) => {
        const { randomUUID: randomUUID2 } = await import("node:crypto");
        const pair = [
          { id: randomUUID2(), role: "user", kind: "explain", cardId, title: head, text: "\u89E3\u91CA\u300C" + head + "\u300D", at: stamp },
          { id: randomUUID2(), role: "assistant", kind: "explain", cardId, title: head, text, mode, at: stamp }
        ];
        try {
          await appendChat(mapDir(id), pair);
        } catch {
        }
        return pair;
      };
      try {
        const text = await explainWithCache(id, instruction, cacheKey, figures, [cardId]);
        if (!text.trim()) throw new Error("Agent \u6CA1\u6709\u8F93\u51FA\u89E3\u91CA");
        const pair = await recordExplain(text, learn ? "learn" : "session");
        sendJson(res, { text, mode: learn ? "learn" : "session", cardId, messageId: pair[1].id });
      } catch (error) {
        const fallback = await oneShotExplain(id, card).catch(() => "");
        if (fallback.trim()) {
          const text = fallback.trim();
          const pair = await recordExplain(text, "fallback");
          sendJson(res, { text, mode: "fallback", cardId, messageId: pair[1].id, note: String(error?.message || error) });
          return;
        }
        sendJson(res, { error: String(error?.message || error) }, 500);
      }
      return;
    }
    case "/agent/keep-explain": {
      const id = String(payload.id || "");
      const messageId = String(payload.messageId || "");
      const messages = await listChat(mapDir(id));
      const message = messages.find((m) => m.id === messageId && m.kind === "explain" && m.role === "assistant");
      if (!message) {
        sendJson(res, { error: "\u8FD9\u6761\u89E3\u91CA\u5DF2\u7ECF\u4E0D\u5728\u4E86" }, 404);
        return;
      }
      if (message.kept) {
        sendJson(res, { ok: true, cardId: message.cardId, already: true });
        return;
      }
      const saved = await appendCardNote(id, message.cardId, message.text);
      await patchChat(mapDir(id), messageId, { kept: true, createdCardId: "" });
      sendJson(res, { ok: true, cardId: message.cardId, revision: saved.revision, note: true });
      return;
    }
    case "/agent/clear-note": {
      const id = String(payload.id || "");
      const cardId = String(payload.cardId || "");
      const saved = await clearCardNote(id, cardId);
      sendJson(res, { ok: true, revision: saved.revision });
      return;
    }
    case "/agent/forget-explain": {
      const id = String(payload.id || "");
      const messageId = String(payload.messageId || "");
      const messages = await removeChatPair(mapDir(id), messageId);
      sendJson(res, { ok: true, messages });
      return;
    }
    case "/agent/chat": {
      const id = String(payload.id || "");
      const dir = mapDir(id);
      const text = String(payload.message || "").slice(0, 6e3);
      if (!text.trim()) {
        sendJson(res, { error: "\u6D88\u606F\u662F\u7A7A\u7684" }, 400);
        return;
      }
      const { randomUUID: randomUUID2 } = await import("node:crypto");
      const stamp = () => (/* @__PURE__ */ new Date()).toISOString();
      try {
        await appendChat(dir, [{ id: randomUUID2(), role: "user", text, at: stamp() }]);
      } catch {
      }
      const recordReply = async (reply, extra = {}) => {
        try {
          await appendChat(dir, [{ id: randomUUID2(), role: "assistant", text: reply, at: stamp(), ...extra }]);
        } catch {
        }
      };
      try {
        const focus = Array.isArray(payload.focus) ? payload.focus.map(String).slice(0, 3) : [];
        const images = Array.isArray(payload.images) ? payload.images.map(String).slice(0, 3) : [];
        const materials = await loadMaterials(id);
        const queries = keywordsOf(text).slice(0, 4);
        const found = await searchMaterialsSmart(id, materials, queries, { limit: 4, maxChars: 2800, expand: true });
        const materialContext = materialBlock(found, queries, materials.length > 0);
        const outcome = await sessionAgents().ask(id, text, { focusIds: focus, images, materialHits: materialContext });
        const fresh = await readDocFile(id).catch(() => null);
        const revision = fresh?.revision || "";
        if (!outcome.text.trim()) {
          if (outcome.stopped) {
            sendJson(res, { reply: "", mode: "session", sessionId: outcome.sessionId, revision, stopped: true, note: "\u5DF2\u505C\u6B62" });
            return;
          }
          await recordReply("\uFF08\u8FD9\u4E00\u8F6E\u6CA1\u6709\u8F93\u51FA\u6B63\u6587\uFF0C\u53EF\u4EE5\u518D\u95EE\u4E00\u6B21\uFF09", { error: true });
          sendJson(res, { reply: "", mode: "session", sessionId: outcome.sessionId, revision, note: "Agent \u8FD9\u4E00\u8F6E\u6CA1\u6709\u8F93\u51FA\u6B63\u6587" });
          return;
        }
        await recordReply(outcome.text, { mode: "session", ...outcome.stopped ? { stopped: true } : null });
        sendJson(res, {
          reply: outcome.text,
          mode: "session",
          sessionId: outcome.sessionId,
          tools: outcome.tools,
          turns: outcome.turns,
          revision,
          stopped: Boolean(outcome.stopped)
        });
        return;
      } catch (error) {
        const reason = String(error?.message || error);
        console.warn("[dsh-mindmap] \u771F\u4F1A\u8BDD\u5931\u8D25\uFF0C\u964D\u7EA7\u4E3A\u4E00\u6B21\u6027\u95EE\u7B54\uFF1A" + reason);
        try {
          const fallback = await oneShotChat(id, text);
          await recordReply(fallback, { mode: "fallback" });
          sendJson(res, { reply: fallback, mode: "fallback", note: reason });
        } catch (fallbackError) {
          await recordReply("\uFF08\u8FD9\u8F6E\u5931\u8D25\u4E86\uFF1A" + reason + "\uFF09", { error: true });
          sendJson(res, { error: reason + " / \u964D\u7EA7\u4E5F\u5931\u8D25\uFF1A" + String(fallbackError?.message || fallbackError) }, 500);
        }
        return;
      }
    }
    case "/agent/legacy-chat": {
      const id = String(payload.id || "");
      const reply = await oneShotChat(id, String(payload.message || "").slice(0, 6e3));
      sendJson(res, { reply, mode: "fallback" });
      return;
    }
    case "/agent/run": {
      const started = await runAgent(String(payload.id || ""), payload.instruction, payload.materialId);
      sendJson(res, { runId: started.runId });
      return;
    }
    default:
      sendJson(res, { error: "\u672A\u77E5\u63A5\u53E3 " + route }, 404);
  }
}
async function oneShotExplain(id, card) {
  const doc = await readDocFile(id);
  const parentText = (doc.cards || []).filter((c) => (doc.edges || []).some((e) => e.to === card.id && e.from === c.id)).slice(0, 2).map((c) => String(c.text || "").replace(/^#{1,6}\s*/, "").replace(/\n/g, " ").slice(0, 60)).join("\uFF1B");
  const messages = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: oneShotExplainPrompt(doc.title, parentText, String(card.text || "").slice(0, 2e3))
        }
      ]
    }
  ];
  const selection = await modelChoiceFor(id);
  const result = await countedStream(id, {
    provider: selection.provider,
    model: selection.model,
    messages,
    maxTokens: 4e3,
    reasoningEffort: await lowestEffort(selection)
  });
  return result.text || "";
}
async function oneShotChat(id, text) {
  const doc = await readDocFile(id);
  const context = buildContext(doc);
  const history = await listChat(mapDir(id));
  const transcript = history.filter((m) => String(m.text || "").trim()).slice(-8).map((m) => (m.role === "user" ? "\u95EE\uFF1A" : "\u7B54\uFF1A") + String(m.text || "").slice(0, 600)).join("\n");
  const messages = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: oneShotChatPrompt(doc.title, context.cardCount, context.text, transcript, text)
        }
      ]
    }
  ];
  const selection = await modelChoiceFor(id);
  const result = await countedStream(id, {
    provider: selection.provider,
    model: selection.model,
    messages,
    maxTokens: 12e3,
    reasoningEffort: await lowestEffort(selection)
  });
  const reply = result.text || "";
  if (!reply.trim()) {
    throw new Error("\u6A21\u578B\u6CA1\u6709\u8F93\u51FA\u6B63\u6587\uFF08\u7ED3\u675F\u539F\u56E0 " + JSON.stringify(result.finishReason || null) + "\uFF09");
  }
  return reply;
}
async function handleStatic(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const rel = url.pathname.slice(STATIC_PATH.length).replace(/^\/+/, "");
  if (!/^(katex\/)?[A-Za-z0-9._/-]+$/.test(rel) || rel.includes("..")) {
    sendJson(res, { error: "\u975E\u6CD5\u8D44\u6E90" }, 400);
    return;
  }
  const file = resolve2(STATIC, rel);
  if (!file.startsWith(STATIC + sep)) {
    sendJson(res, { error: "\u8D8A\u754C" }, 403);
    return;
  }
  try {
    const bytes = await readFile8(file);
    const info = await stat(file);
    const immutable = rel.startsWith("katex/");
    const etag = 'W/"' + bytes.length.toString(16) + "-" + Math.round(info.mtimeMs).toString(16) + '"';
    const headers = {
      "content-type": mimeOf(file),
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      etag
    };
    if (String(req.headers["if-none-match"] || "") === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    headers["content-length"] = bytes.length;
    res.writeHead(200, headers);
    res.end(bytes);
  } catch {
    sendJson(res, { error: "\u8D44\u6E90\u4E0D\u5B58\u5728" }, 404);
  }
}
function apply(ctx) {
  ensureDirs().catch(() => {
  });
  HOST_CTX = ctx;
  DSH_CAPS = probeCtx(ctx);
  logLine("DSH \u80FD\u529B " + summarize(DSH_CAPS));
  loadState(DATA).catch(() => {
  });
  setTimeout(() => {
    repairWorkspacesOnBoot().catch(() => {
    });
  }, 2500);
  ctx.effect(() => () => SESSION_AGENTS?.dispose());
  ctx.effect(
    () => ctx.webServer.register({
      kind: "exact",
      path: "/dsh-mindmap/preview",
      auth: "anonymous",
      handler: (req, res) => {
        readFile8(join9(STATIC, "preview.html")).then((html) => {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-length": html.length });
          res.end(html);
        }).catch(() => sendJson(res, { error: "\u9884\u89C8\u9875\u672A\u6784\u5EFA" }, 404));
      }
    })
  );
  ctx.effect(
    () => ctx.webServer.register({
      kind: "prefix",
      path: API2,
      auth: "anonymous",
      handler: (req, res) => {
        handleApi(req, res).catch((error) => {
          try {
            sendJson(res, { error: String(error?.message || error) }, 500);
          } catch {
          }
        });
      }
    })
  );
  ctx.effect(
    () => ctx.webServer.register({
      kind: "prefix",
      path: STATIC_PATH,
      auth: "anonymous",
      handler: (req, res) => {
        handleStatic(req, res).catch(() => {
        });
      }
    })
  );
}
export {
  apply,
  inject
};
