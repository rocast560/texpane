"""Draws the TexPane icon (build/icon.png and build/icon.ico). Needs Pillow and the Bahnschrift font (Windows)."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SIZE = 1024
BG = (38, 38, 38, 255)
PANEL = (52, 52, 52, 255)
CORAL = (255, 108, 82, 255)
TEXT = (209, 209, 209, 255)

out = Path(__file__).resolve().parent.parent / "build"
out.mkdir(exist_ok=True)

img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
pad = 64
d.rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=200, fill=BG, outline=PANEL, width=12)

# A thin coral bar on the right edge: the preview pane beside the text.
d.rounded_rectangle([SIZE - pad - 250, pad + 150, SIZE - pad - 140, SIZE - pad - 150], radius=40, fill=CORAL)

font = ImageFont.truetype("C:/Windows/Fonts/bahnschrift.ttf", 560)
try:
    font.set_variation_by_name("Bold")
except Exception:
    pass
text = "Tx"
box = d.textbbox((0, 0), text, font=font)
w, h = box[2] - box[0], box[3] - box[1]
x = (SIZE - 260 - w) / 2 - box[0] + 20
y = (SIZE - h) / 2 - box[1]
d.text((x, y), text, font=font, fill=TEXT)

img.resize((512, 512), Image.LANCZOS).save(out / "icon.png")
img.save(out / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("wrote", out / "icon.png", out / "icon.ico")
