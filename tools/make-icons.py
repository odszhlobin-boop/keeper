"""Иконки PWA для KEEPER.

Рисует монограмму K на тёплой бумаге: тёмный квадрат со скруглением,
светлая буква, синий акцент. Без внешних картинок, всё воспроизводимо.

Запуск: python tools/make-icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public"
ICONS = OUT / "icons"

INK = (46, 46, 46, 255)      # #2e2e2e
PAPER = (253, 252, 251, 255)  # #fdfcfb
ACCENT = (32, 125, 255, 255)  # #207dff

SCALE = 4  # рисуем крупно и уменьшаем: так края остаются гладкими


def rounded(size: int, radius: int, color) -> Image.Image:
    image = Image.new("RGBA", (size * SCALE, size * SCALE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        [(0, 0), (size * SCALE - 1, size * SCALE - 1)],
        radius=radius * SCALE,
        fill=color,
    )
    return image


def _stroke(draw: ImageDraw.ImageDraw, start, end, width: int, color) -> None:
    """Линия с круглыми торцами: пиксельные «капли» на концах."""
    draw.line([start, end], fill=color, width=width)
    r = width / 2
    for x, y in (start, end):
        draw.ellipse([(x - r, y - r), (x + r, y + r)], fill=color)


def letter_k(size: int, color, shift_y: int = 0) -> Image.Image:
    """Буква K: стойка и два луча с круглыми торцами."""
    s = size * SCALE
    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    width = int(s * 0.082)
    top = int(s * 0.29) + shift_y * SCALE
    bottom = int(s * 0.71) + shift_y * SCALE
    stem_x = int(s * 0.35)
    centre_y = (top + bottom) // 2
    arm_x = int(s * 0.66)

    _stroke(draw, (stem_x, top), (stem_x, bottom), width, color)          # стойка
    _stroke(draw, (stem_x + width // 3, centre_y), (arm_x, top + width // 2), width, color)
    _stroke(draw, (stem_x + width // 3, centre_y), (arm_x, bottom - width // 2), width, color)
    return layer


def accent_dot(size: int) -> Image.Image:
    s = size * SCALE
    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    r = int(s * 0.032)
    cx, cy = int(s * 0.74), int(s * 0.74)
    draw.ellipse([(cx - r, cy - r), (cx + r, cy + r)], fill=ACCENT)
    return layer


def build(size: int, *, radius_ratio: float = 0.22, pad_ratio: float = 0.0) -> Image.Image:
    """Плитка с буквой. pad_ratio > 0 — безопасная зона для maskable-иконки."""
    canvas = rounded(size, int(size * radius_ratio), INK)

    if pad_ratio:
        inner = int(size * (1 - 2 * pad_ratio))
        glyph = letter_k(inner, PAPER)
        dot = accent_dot(inner)
        offset = int(size * pad_ratio) * SCALE
        canvas.alpha_composite(glyph, (offset, offset))
        canvas.alpha_composite(dot, (offset, offset))
    else:
        canvas.alpha_composite(letter_k(size, PAPER))
        canvas.alpha_composite(accent_dot(size))

    return canvas.resize((size, size), Image.LANCZOS)


def main() -> None:
    ICONS.mkdir(parents=True, exist_ok=True)
    targets = [
        ("icon-192.png", 192, 0.22, 0.0),
        ("icon-512.png", 512, 0.22, 0.0),
        ("icon-maskable-512.png", 512, 0.5, 0.12),
        ("apple-touch-icon.png", 180, 0.0, 0.08),
        ("favicon-32.png", 32, 0.22, 0.0),
        ("favicon-16.png", 16, 0.22, 0.0),
    ]
    for name, size, radius_ratio, pad in targets:
        image = build(size, radius_ratio=radius_ratio, pad_ratio=pad)
        if name.startswith("apple-touch-icon"):
            # iOS сам скругляет углы — отдаём плитку без прозрачности
            flat = Image.new("RGB", (size, size), INK[:3])
            flat.paste(image, (0, 0), image)
            flat.save(ICONS / name, "PNG")
        else:
            image.save(ICONS / name, "PNG")
        print(f"{name} — {size}x{size}")

    # ICO для старых браузеров
    build(64, radius_ratio=0.22).save(OUT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    print("favicon.ico")


if __name__ == "__main__":
    main()
