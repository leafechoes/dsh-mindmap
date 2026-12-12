"""按归一化矩形裁一张图，落成 PNG。

用法：python crop_image.py <源图> <输出> <x> <y> <w> <h>
x/y/w/h 都是 0..1（相对原图的宽高），越界会被夹回图内。

stdout 只输出一行 JSON：
  {"ok":true,"width":W,"height":H}  ／ {"error":"..."}

为什么裁完存 PNG 而不是沿用原格式：JPEG 二次压缩会让文字更糊，导图里的图解要看清标注。
"""
import json
import sys

MIN_SIDE = 40  # 再小就不像图了，只是一条缝


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def main():
    if len(sys.argv) < 7:
        emit({"error": "参数不足：需要 源图 输出 x y w h"})
        return
    src, dst = sys.argv[1], sys.argv[2]
    try:
        x, y, w, h = (float(value) for value in sys.argv[3:7])
    except ValueError:
        emit({"error": "裁剪参数必须是数字（0..1）"})
        return
    try:
        from PIL import Image
    except ImportError:
        emit({"error": "缺少 Pillow，无法裁图"})
        return
    try:
        with Image.open(src) as im:
            if im.mode not in ("RGB", "RGBA", "L"):
                im = im.convert("RGBA")
            width, height = im.size
            x = max(0.0, min(1.0, x))
            y = max(0.0, min(1.0, y))
            w = max(0.001, min(1.0 - x, w))
            h = max(0.001, min(1.0 - y, h))
            left, top = int(round(x * width)), int(round(y * height))
            right, bottom = int(round((x + w) * width)), int(round((y + h) * height))
            right = max(left + 1, min(width, right))
            bottom = max(top + 1, min(height, bottom))
            box_w, box_h = right - left, bottom - top
            if box_w < MIN_SIDE or box_h < MIN_SIDE:
                emit({"error": "裁剪区域太小（%dx%d，至少要 %d）" % (box_w, box_h, MIN_SIDE)})
                return
            im.crop((left, top, right, bottom)).save(dst, "PNG")
        emit({"ok": True, "width": box_w, "height": box_h})
    except Exception as error:  # noqa: BLE001
        emit({"error": str(error)})


if __name__ == "__main__":
    main()
