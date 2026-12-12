"""材料解析：docx / pptx / pdf → markdown 文本 + 抽出的图片。

用法：python material_parse.py <输入文件> <图片输出目录>
输出：stdout 一行 JSON {kind, text, images:[{path, name}], pages}
"""
import base64
import json
import os
import sys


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


def parse_docx(path, imgdir):
    from docx import Document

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
    return {"kind": "docx", "text": "\n\n".join(lines), "images": images, "pages": 0}


def parse_pptx(path, imgdir):
    from pptx import Presentation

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
    return {"kind": "pptx", "text": "\n".join(lines), "images": images, "pages": len(prs.slides._sldIdLst)}


def parse_pdf(path, imgdir):
    try:
        from pypdf import PdfReader
    except ImportError:
        return {"kind": "pdf", "text": "", "images": [], "pages": 0, "error": "缺少 pypdf，无法读取 PDF 文本层"}
    reader = PdfReader(path)
    lines = []
    images = []
    for index, page in enumerate(reader.pages, start=1):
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
    return {"kind": "pdf", "text": "\n".join(lines), "images": images, "pages": len(reader.pages)}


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
