"""材料解析：docx / pptx / pdf → markdown 文本 + 抽出的图片。

用法：python material_parse.py <输入文件> <图片输出目录>
输出：stdout 一行 JSON {kind, text, images:[{path, name}], pages}
"""
import base64
import hashlib
import json
import os
import sys
from collections import Counter
from io import BytesIO


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def save_image(blob, imgdir, name, mime):
    ext = {
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/jpg": ".jpg",
        "image/gif": ".gif",
        "image/bmp": ".bmp",
        "image/webp": ".webp",
        "image/x-emf": ".emf",
        "image/x-wmf": ".wmf",
        "image/svg+xml": ".svg",
    }.get(mime, ".png")
    if ext in (".emf", ".wmf"):
        return None  # 浏览器画不出来，直接跳过
    safe = "".join(ch for ch in name if ch.isalnum() or ch in "._-") or "img"
    if not safe.lower().endswith(ext):
        safe += ext
    path = os.path.join(imgdir, safe)
    with open(path, "wb") as handle:
        handle.write(blob)
    return path


def _measure(path):
    """(宽, 高, 灰度标准差, 字节数)；量不出来就当「可用」，别乱删。"""
    try:
        from PIL import Image, ImageStat

        with Image.open(path) as image:
            image.load()
            width, height = image.size
            gray = image.convert("L")
            stddev = float(ImageStat.Stat(gray).stddev[0])
        return width, height, stddev, os.path.getsize(path)
    except Exception:
        try:
            return 0, 0, 999.0, os.path.getsize(path)
        except Exception:
            return 0, 0, 999.0, 0


def filter_images(images, pages):
    """
    去掉「每页都有一份」的背景图 / 水印 / logo，以及近乎纯色的小色块。
    实测一份 132 页教材能抽出 132 张一模一样的水印：图库被灌满，模型看到的前 4 张全是它，
    于是把水印当成「对口的图」挂到了卡片上。图库干净了，模型挑图才有意义。
    """
    if not images:
        return images, 0
    total_pages = max(1, int(pages or 0))
    stats = {}
    counts = Counter()
    digests = {}
    for item in images:
        try:
            with open(item["path"], "rb") as handle:
                digest = hashlib.md5(handle.read()).hexdigest()
        except Exception:
            digest = item["path"]
        digests[item["path"]] = digest
        counts[digest] += 1
        if digest not in stats:
            stats[digest] = _measure(item["path"])
    kept = []
    seen = set()
    skipped = 0
    for item in images:
        digest = digests.get(item["path"])
        width, height, stddev, size = stats.get(digest, (0, 0, 999.0, 0))
        small = (width and width < 40) or (height and height < 40)
        tiny = size and size < 1024
        flat = stddev < 4
        repeated = counts[digest] >= 3 and counts[digest] >= total_pages * 0.3
        duplicate = digest in seen
        if small or tiny or flat or repeated or duplicate:
            skipped += 1
            continue
        seen.add(digest)
        kept.append(item)
    return kept, skipped


def parse_docx(path, imgdir):
    try:
        from docx import Document
    except ImportError:
        return {
            "kind": "docx",
            "text": "",
            "images": [],
            "pages": 0,
            "error": "缺少 python-docx（DSH 运行时应自带）。请检查 DSH 运行时是否完整，或运行 node tools/setup-python.mjs 看诊断",
        }

    doc = Document(path)
    lines = []
    for paragraph in doc.paragraphs:
        text = (paragraph.text or "").strip()
        if not text:
            continue
        style = (paragraph.style.name or "").lower()
        if style.startswith("heading"):
            try:
                level = int("".join(ch for ch in style if ch.isdigit()) or "2")
            except ValueError:
                level = 2
            lines.append("#" * min(6, max(1, level)) + " " + text)
        elif style.startswith("title"):
            lines.append("# " + text)
        elif style.startswith("list"):
            lines.append("- " + text)
        else:
            lines.append(text)
    for table in doc.tables:
        rows = []
        for row in table.rows:
            cells = [(cell.text or "").strip().replace("\n", " ") for cell in row.cells]
            rows.append("| " + " | ".join(cells) + " |")
        if rows:
            lines.append("")
            lines.append(rows[0])
            lines.append("|" + "---|" * len(table.columns))
            lines.extend(rows[1:])
            lines.append("")

    images = []
    for rel in doc.part.rels.values():
        target = getattr(rel, "target_part", None)
        if target is None or not hasattr(target, "blob"):
            continue
        mime = getattr(rel, "reltype", "")
        if "image" not in mime:
            continue
        saved = save_image(target.blob, imgdir, getattr(target, "partname", "img"), getattr(target, "content_type", "image/png"))
        if saved:
            images.append({"path": saved, "name": os.path.basename(saved)})
    images, skipped = filter_images(images, 0)
    return {"kind": "docx", "text": "\n\n".join(lines), "images": images, "pages": 0, "imagesSkipped": skipped}


def parse_pptx(path, imgdir):
    try:
        from pptx import Presentation
    except ImportError:
        return {
            "kind": "pptx",
            "text": "",
            "images": [],
            "pages": 0,
            "error": "缺少 python-pptx（DSH 运行时应自带）。请检查 DSH 运行时是否完整，或运行 node tools/setup-python.mjs 看诊断",
        }

    prs = Presentation(path)
    lines = []
    images = []
    for index, slide in enumerate(prs.slides, start=1):
        title = ""
        if slide.shapes.title is not None and slide.shapes.title.has_text_frame:
            title = (slide.shapes.title.text_frame.text or "").strip()
        lines.append("## 第 %d 页%s" % (index, ("：" + title) if title else ""))
        for shape in slide.shapes:
            if shape.has_text_frame:
                text = (shape.text_frame.text or "").strip()
                if text and text != title:
                    lines.append(text)
            if getattr(shape, "has_table", False):
                for row in shape.table.rows:
                    lines.append("| " + " | ".join((c.text or "").strip().replace("\n", " ") for c in row.cells) + " |")
            if shape.shape_type == 13 or getattr(shape, "image", None) is not None:  # PICTURE
                try:
                    blob = shape.image.blob
                    saved = save_image(blob, imgdir, "slide%d-%s" % (index, shape.shape_id), shape.image.content_type)
                    if saved:
                        images.append({"path": saved, "name": os.path.basename(saved)})
                except Exception:
                    pass
        lines.append("")
    page_count = len(prs.slides._sldIdLst)
    images, skipped = filter_images(images, page_count)
    return {"kind": "pptx", "text": "\n".join(lines), "images": images, "pages": page_count, "imagesSkipped": skipped}


def pdf_fail(message):
    return {"kind": "pdf", "text": "", "images": [], "pages": 0, "error": message}


def _pdf_exception_message(error):
    """把 pypdf 的英文异常翻成中文；缺 cryptography / 需要密码是最常见的两种。"""
    text = str(error or "").strip()
    low = text.lower()
    if "cryptography" in low:
        return pdf_fail(
            "这份 PDF 用了 AES 加密，需要 cryptography 组件。重新导入一次会自动补装（离线轮子随插件提供）；仍失败请运行 node tools/setup-python.mjs"
        )
    if "decrypt" in low or "password" in low:
        return pdf_fail("这份 PDF 设置了打开密码，插件读不了；请导出无密码版本后再导入")
    first = text.splitlines()[0] if text else "未知错误"
    return pdf_fail("PDF 解析失败：" + first)


def parse_pdf(path, imgdir):
    try:
        from pypdf import PdfReader
    except ImportError:
        return pdf_fail(
            "缺少 PDF 解析组件 pypdf。重新导入一次会自动补装（离线轮子随插件提供）；仍失败请运行 node tools/setup-python.mjs"
        )
    try:
        reader = PdfReader(path)
    except Exception as error:  # noqa: BLE001
        return _pdf_exception_message(error)
    # 空密码的「权限加密」PDF 很常见（教材扫描件），pypdf 能直接解；
    # 设了真打开密码的到这里解不开，给一句人话而不是抛英文异常。
    if getattr(reader, "is_encrypted", False):
        try:
            if not reader.decrypt(""):
                return pdf_fail("这份 PDF 设置了打开密码，插件读不了；请导出无密码版本后再导入")
        except Exception as error:  # noqa: BLE001
            return _pdf_exception_message(error)
    # pypdf 的依赖错误是**懒触发**的（可能在 PdfReader、也翻页时才炸），所以取页也要包起来
    try:
        pages = list(reader.pages)
    except Exception as error:  # noqa: BLE001
        return _pdf_exception_message(error)
    lines = []
    images = []
    for index, page in enumerate(pages, start=1):
        try:
            text = page.extract_text() or ""
        except Exception:
            text = ""
        text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
        if text:
            lines.append("## 第 %d 页" % index)
            lines.append(text)
            lines.append("")
        # 内嵌位图：pypdf 的 page.images 只在部分版本/文件上可用，逐页容错
        try:
            for image in page.images:
                try:
                    name = "page%d-%s" % (index, getattr(image, "name", "img"))
                    mime = getattr(image, "content_type", "") or "image/png"
                    saved = save_image(image.data, imgdir, name, mime)
                    if saved:
                        images.append({"path": saved, "name": os.path.basename(saved), "page": index})
                except Exception:
                    continue
        except Exception:
            pass
    images, skipped = filter_images(images, len(pages))
    return {"kind": "pdf", "text": "\n".join(lines), "images": images, "pages": len(pages), "imagesSkipped": skipped}


def main():
    if len(sys.argv) < 3:
        emit({"error": "参数不足"})
        return
    path, imgdir = sys.argv[1], sys.argv[2]
    os.makedirs(imgdir, exist_ok=True)
    ext = os.path.splitext(path)[1].lower()
    try:
        if ext == ".docx":
            emit(parse_docx(path, imgdir))
        elif ext == ".pptx":
            emit(parse_pptx(path, imgdir))
        elif ext == ".pdf":
            emit(parse_pdf(path, imgdir))
        else:
            emit({"error": "不支持的格式 " + ext})
    except Exception as error:  # noqa: BLE001
        emit({"error": str(error)})


if __name__ == "__main__":
    main()
