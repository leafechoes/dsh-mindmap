# -*- coding: utf-8 -*-
"""画「欢迎」导图里用的三张演示图（不依赖外部素材，重复可生成）。

尺寸按「卡片里显示」来定：内嵌图在卡片里大约 420px 宽，图本身画 720 宽，
缩到卡片里还有 ~58%，字号 18–22 读得清；图解卡点开还能放大看。

用法：python tools/make-welcome-images.py
输出：tools/welcome/*.png（透明底，适配黑底画布）
"""
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tools', 'welcome')
os.makedirs(OUT, exist_ok=True)

FONT = 'C:/Windows/Fonts/msyh.ttc'
FONT_B = 'C:/Windows/Fonts/msyhbd.ttc'

TEXT = (238, 240, 246, 255)
MUTED = (158, 164, 180, 255)
ACCENT = (122, 162, 255, 255)
ACCENT2 = (91, 118, 192, 255)
ACCENT3 = (70, 82, 122, 255)
PANEL = (20, 21, 26, 255)
CARD = (24, 34, 56, 255)
CARD2 = (23, 28, 40, 255)
TAGS = [(91, 157, 255, 255), (176, 124, 255, 255), (57, 198, 160, 255)]


def font(size, bold=False):
    return ImageFont.truetype(FONT_B if bold else FONT, size)


def round_rect(draw, box, r, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=width)


def centered(draw, text, cx, cy, f, fill):
    l, t, r, b = draw.textbbox((0, 0), text, font=f)
    draw.text((cx - (r - l) / 2, cy - (b - t) / 2 - t), text, font=f, fill=fill)


def chevron(draw, cx, cy, color, w=16, h=9):
    draw.line((cx - w / 2, cy - h / 2, cx, cy + h / 2), fill=color, width=3)
    draw.line((cx, cy + h / 2, cx + w / 2, cy - h / 2), fill=color, width=3)


# ------------------------------------------------------------------ 1. 导图结构
def mindmap_anatomy():
    W, H = 720, 380
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.text((24, 14), '一张导图长什么样', font=font(24, True), fill=TEXT)
    d.text((24, 48), '中间是根，往外一层层分叉；连线自己绕开', font=font(15), fill=MUTED)

    cy = 210
    round_rect(d, (24, cy - 34, 210, cy + 34), 14, fill=ACCENT)
    centered(d, '核心概念', 117, cy, font(20, True), (13, 13, 15, 255))

    branches = [(110, '概念 A', CARD, ACCENT), (210, '概念 B', CARD2, ACCENT2), (310, '概念 C', CARD2, ACCENT3)]
    for by, label, fill, color in branches:
        d.line((210, cy, 286, by), fill=(127, 127, 140, 170), width=2)
        round_rect(d, (286, by - 26, 460, by + 26), 11, fill=fill, outline=color, width=2)
        centered(d, label, 373, by, font(18), TEXT)
        for sy in (by - 34, by + 34):
            d.line((460, by, 540, sy), fill=(127, 127, 140, 120), width=2)
            round_rect(d, (540, sy - 19, 700, sy + 19), 8, fill=(127, 127, 140, 34))
            centered(d, '细节', 620, sy, font(15), TEXT)

    # 标签现在是卡片左缘一条竖色条（多标签平分这条），不再是一列小圆点
    for i, color in enumerate(TAGS):
        y0 = cy - 30 + i * 20
        y1 = y0 + 20
        d.rounded_rectangle((14, y0, 22, y1 - 2), radius=4, fill=color)
    img.save(os.path.join(OUT, 'welcome-anatomy.png'))


# ------------------------------------------------------------------ 2. 卡片结构
def card_anatomy():
    W, H = 720, 400
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.text((24, 14), '一张卡片的结构', font=font(24, True), fill=TEXT)

    x0, y0, x1, y1 = 60, 78, 450, 250
    round_rect(d, (x0, y0, x1, y1), 14, fill=CARD, outline=ACCENT, width=1)
    d.rounded_rectangle((x0 + 2, y0 - 6, x1 - 2, y0 - 1), radius=3, fill=ACCENT)

    d.text((x0 + 20, y0 + 12), '标题（# 开头）', font=font(20, True), fill=TEXT)
    d.text((x0 + 20, y0 + 48), '正文：为什么、怎么推', font=font(15), fill=(210, 215, 228, 235))
    d.text((x0 + 20, y0 + 74), '公式 $E=mc^2$', font=font(15), fill=(210, 215, 228, 235))
    d.text((x0 + 20, y0 + 100), '化学式 $\\ce{2H2 + O2 -> 2H2O}$', font=font(15), fill=(210, 215, 228, 235))

    # 标签：卡片左缘一条长色条（多个标签平分）
    stripe_top = y0 + 10
    stripe_bottom = y1 - 10
    seg = (stripe_bottom - stripe_top) / len(TAGS)
    for i, color in enumerate(TAGS):
        d.rounded_rectangle(
            (x0 - 9, stripe_top + i * seg, x0 - 3, stripe_top + (i + 1) * seg - 1),
            radius=3,
            fill=color,
        )

    nx = (x0 + x1) / 2
    d.rounded_rectangle((nx - 16, y1 - 9, nx + 16, y1 + 9), radius=9, fill=PANEL, outline=MUTED, width=2)
    chevron(d, nx, y1, TEXT)

    notes = [
        (480, y0 - 2, '上缘色条：级别'),
        (480, y0 + 26, '标题：井号数量 = 级别'),
        (480, y0 + 54, '正文：为什么、怎么推'),
        (480, y0 + 82, '左缘色条：标签'),
        (480, y0 + 110, '下方圆钮：收起分支'),
    ]
    for nx2, ny2, text in notes:
        d.text((nx2, ny2), '· ' + text, font=font(15), fill=MUTED)

    d.text((24, 292), '双击卡片进入编辑；编辑时公式直接显示成符号本身', font=font(16), fill=MUTED)
    d.text((24, 322), '一张卡只讲一件事，讲透比讲多重要', font=font(16), fill=MUTED)
    img.save(os.path.join(OUT, 'welcome-card.png'))


# ------------------------------------------------------------------ 3. 三档学习模式
def learning_modes():
    W, H = 720, 360
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.text((24, 14), '三档学习模式：看到的多少不同', font=font(24, True), fill=TEXT)

    rows = [
        ('概览', '只看骨架', [1, 0, 0], ACCENT),
        ('细读', '骨架 + 一层', [1, 1, 0], ACCENT2),
        ('推导', '全部展开', [1, 1, 1], ACCENT3),
    ]
    for i, (name, desc, visible, color) in enumerate(rows):
        y = 78 + i * 88
        round_rect(d, (24, y, 150, y + 64), 11, fill=CARD2, outline=color, width=2)
        d.text((40, y + 8), name, font=font(19, True), fill=TEXT)
        d.text((40, y + 36), desc, font=font(14), fill=MUTED)

        bx = 190
        round_rect(d, (bx, y + 16, bx + 96, y + 48), 8, fill=(127, 127, 140, 46))
        centered(d, '骨架', bx + 48, y + 32, font(15), TEXT)

        for j, (label, on) in enumerate((('细节', visible[1]), ('推导', visible[2]))):
            x = bx + 96 + 46 + j * 180
            d.line((x - 46, y + 32, x, y + 32), fill=(127, 127, 140, 150 if on else 70), width=2)
            if on:
                round_rect(d, (x, y + 16, x + 150, y + 48), 8, fill=(127, 127, 140, 46))
                centered(d, label, x + 75, y + 32, font(15), TEXT)
            else:
                round_rect(d, (x, y + 16, x + 150, y + 48), 8, outline=(127, 127, 140, 110), width=2)
                centered(d, '藏起来', x + 75, y + 32, font(14), (150, 156, 172, 170))

    d.text((24, 326), '工具条切档；被藏起来的那层会显示「还有 N 条深入内容」', font=font(15), fill=MUTED)
    img.save(os.path.join(OUT, 'welcome-modes.png'))


if __name__ == '__main__':
    mindmap_anatomy()
    card_anatomy()
    learning_modes()
    for name in ('welcome-anatomy.png', 'welcome-card.png', 'welcome-modes.png'):
        p = os.path.join(OUT, name)
        print(name, os.path.getsize(p), 'bytes')
