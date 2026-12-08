"""Generates the app icons. Run from the project root: python3 assets-src/gen_icons.py (needs Pillow)."""
from PIL import Image

NOTE = [  # 8x8 eighth note
    "...####.",
    "...#..#.",
    "...#..#.",
    "...#..#.",
    ".###.##.",
    "####.##.",
    "####....",
    ".##.....",
]
front = Image.new("RGB", (8, 8))
for y, row in enumerate(NOTE):
    for x, c in enumerate(row):
        if c == "#":
            front.putpixel((x, y), (0, 229, 255))
front.save("src/appmeta/icon_front_8x8.png")

BACK = [  # 11x11 note with a play triangle
    "....######.",
    "....#....#.",
    "....#....#.",
    "....#....#.",
    "....#....#.",
    "..###..###.",
    ".####.####.",
    ".####.####.",
    "..##...##..",
    "...........",
    "...........",
]
back = Image.new("L", (11, 11))
for y, row in enumerate(BACK):
    for x, c in enumerate(row):
        if c == "#":
            back.putpixel((x, y), 255)
back.save("src/appmeta/icon_back_11x11.png")
