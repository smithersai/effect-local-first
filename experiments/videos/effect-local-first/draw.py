"""Drawing kit for the effect-local-first videos: one palette, one type scale, eased motion, bounds bookkeeping."""
import functools
import pathlib
import re
from dataclasses import dataclass

from PIL import Image, ImageDraw, ImageFont

W, H, FPS, S = 1280, 720, 30, 2  # drawn at S times the size, then reduced, so shapes are antialiased
CONTENT_BOTTOM = 624
CAPTION_SIZE, CAPTION_WIDTH = 26, 1140

BG = (232, 238, 241)
PAPER = (250, 252, 252)
INK = (18, 32, 43)
MUTED = (84, 102, 114)
RULE = (190, 203, 211)
DEVICE = (11, 114, 110)  # everything on the device
SERVER = (58, 84, 168)  # everything on the server
FAULT = (194, 58, 38)
WAIT = (178, 118, 8)
CODE_BG = (18, 32, 43)

INTER = "/usr/share/fonts/opentype/inter/"
DEJAVU = "/usr/share/fonts/truetype/dejavu/"
FACES = {
    "regular": INTER + "Inter-Regular.otf",
    "medium": INTER + "Inter-Medium.otf",
    "semibold": INTER + "Inter-SemiBold.otf",
    "display": INTER + "InterDisplay-SemiBold.otf",
    "mono": DEJAVU + "DejaVuSansMono.ttf",
    "monobold": DEJAVU + "DejaVuSansMono-Bold.ttf",
}


@functools.lru_cache(None)
def font(face, size):
    path = pathlib.Path(FACES[face])
    if not path.exists():
        raise SystemExit(f"missing font {path}; install Inter and DejaVu, or edit FACES in draw.py")
    return ImageFont.truetype(str(path), round(size * S))


def width(text, size, face="regular"):
    return font(face, size).getlength(text) / S


def mix(color, back, amount):
    amount = max(0.0, min(1.0, amount))
    return tuple(round(b + (c - b) * amount) for c, b in zip(color, back))


def ease(t, start=0.0, length=0.5):
    """0 before start, 1 after start + length, smooth between."""
    x = max(0.0, min(1.0, (t - start) / length))
    return x * x * (3 - 2 * x)


def wrap(text, size, face, limit):
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if line and width(trial, size, face) > limit:
            lines.append(line)
            line = word
        else:
            line = trial
    return lines + [line]


@functools.lru_cache(None)
def balanced(text, size, face, limit):
    """Wrap to the fewest lines, then narrow the measure so the last line is not a stray word."""
    lines = wrap(text, size, face, limit)
    while limit > 200 and len(wrap(text, size, face, limit - 20)) == len(lines):
        limit -= 20
    return wrap(text, size, face, limit)


@dataclass
class Scene:
    name: str
    seconds: float
    captions: list  # (start, end, text) in seconds from the scene's start
    draw: object  # draw(frame, t)


TOKEN = re.compile(
    r"(?P<comment>//.*$)|(?P<string>\"[^\"]*\"|'[^']*'|`[^`]*`)"
    r"|(?P<word>(?<![.\w])(?:const|yield|return|if|new|function|try|catch|undefined|false|true|for|of|else|import|from|continue)\b)"
)
CODE_COLORS = {"comment": (150, 171, 184), "string": (236, 190, 116), "word": (126, 200, 227)}


class Frame:
    def __init__(self):
        self.image = Image.new("RGB", (W * S, H * S), BG)
        self.d = ImageDraw.Draw(self.image)
        self.texts = []  # (text, box, limit box) for checks.py

    def text(self, x, y, text, size=20, face="regular", fill=INK, anchor="la", alpha=1.0, back=BG, limit=None):
        if alpha <= 0.01 or not text:
            return
        f = font(face, size)
        self.d.text((x * S, y * S), text, font=f, fill=mix(fill, back, alpha), anchor=anchor)
        box = tuple(v / S for v in self.d.textbbox((x * S, y * S), text, font=f, anchor=anchor))
        self.texts.append((text, box, limit or (24, 16, W - 24, CONTENT_BOTTOM)))

    def para(self, x, y, text, size, limit, face="regular", fill=INK, alpha=1.0, back=BG, leading=1.4):
        for i, line in enumerate(wrap(text, size, face, limit)):
            self.text(x, y + i * size * leading, line, size, face, fill, alpha=alpha, back=back)

    def box(self, x, y, w, h, fill=PAPER, outline=None, line=1.5, radius=6, alpha=1.0, back=BG):
        if alpha <= 0.01 or w <= 0 or h <= 0:
            return
        self.d.rounded_rectangle(
            (x * S, y * S, (x + w) * S, (y + h) * S),
            radius=min(radius, w / 2, h / 2) * S,
            fill=mix(fill, back, alpha) if fill else None,
            outline=mix(outline, back, alpha) if outline else None,
            width=round(line * S),
        )

    def line(self, x1, y1, x2, y2, fill=INK, w=2, alpha=1.0, back=BG):
        if alpha > 0.01:
            self.d.line((x1 * S, y1 * S, x2 * S, y2 * S), fill=mix(fill, back, alpha), width=round(w * S))

    def dashed(self, x1, y1, x2, y2, fill=MUTED, w=1.5, dash=7, alpha=1.0):
        length = max(abs(x2 - x1), abs(y2 - y1))
        at = 0
        while at < length:
            a, b = at / length, min(at + dash, length) / length
            self.line(x1 + (x2 - x1) * a, y1 + (y2 - y1) * a, x1 + (x2 - x1) * b, y1 + (y2 - y1) * b, fill, w, alpha)
            at += dash * 1.8

    def arrow(self, x1, y1, x2, y2, fill=MUTED, w=2, alpha=1.0, grow=1.0):
        """Horizontal or vertical arrow whose head stays on the line's end."""
        if alpha <= 0.01 or grow <= 0.02:
            return
        x2, y2 = x1 + (x2 - x1) * grow, y1 + (y2 - y1) * grow
        dx = (x2 > x1) - (x2 < x1)
        dy = (y2 > y1) - (y2 < y1)
        self.line(x1, y1, x2 - dx * 6, y2 - dy * 6, fill, w, alpha)
        head = [(x2, y2), (x2 - dx * 10 - dy * 5, y2 - dy * 10 - dx * 5), (x2 - dx * 10 + dy * 5, y2 - dy * 10 + dx * 5)]
        self.d.polygon([(a * S, b * S) for a, b in head], fill=mix(fill, BG, alpha))

    def dot(self, x, y, r, fill=DEVICE, alpha=1.0, back=BG, outline=None):
        if alpha > 0.01:
            self.d.ellipse(((x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S), fill=mix(fill, back, alpha),
                           outline=outline, width=2 * S)

    def title(self, text, t=9, size=34):
        self.text(56, 40, text, size, "display", alpha=ease(t, 0, 0.4))

    def source(self, text):
        self.text(56, 598, text, 16, "regular", MUTED)

    def code(self, x, y, w, h, lines, size=18, marks=(), t=9.0, label=None, leading=1.5, dim=False):
        """A code panel. `marks` are line numbers emphasised; the others recede when `dim`."""
        self.box(x, y, w, h, CODE_BG, radius=8)
        limit = (x + 12, y + 6, x + w - 10, y + h - 6)
        top = y + 18
        if label:
            self.text(x + 20, y + 14, label, 16, "medium", (150, 171, 184), back=CODE_BG, limit=limit)
            top = y + 48
        advance = width("0", size, "mono")
        for n, line in enumerate(lines):
            alpha = ease(t, 0.12 * n, 0.35)
            if dim and n not in marks:
                alpha *= 0.5
            ly = top + n * size * leading
            if n in marks:
                self.box(x + 8, ly - 3, w - 16, size * leading - 1, (38, 62, 76), radius=3, alpha=min(1, alpha), back=CODE_BG)
            back = (38, 62, 76) if n in marks else CODE_BG
            at = 0
            pieces = []
            for m in TOKEN.finditer(line):
                pieces += [(line[at:m.start()], None), (m.group(), m.lastgroup)]
                at = m.end()
            pieces.append((line[at:], None))
            column = 0
            for piece, kind in pieces:
                if piece.strip():
                    lead = len(piece) - len(piece.lstrip())
                    self.text(x + 20 + (column + lead) * advance, ly, piece.strip(), size, "mono",
                              CODE_COLORS.get(kind, (232, 240, 243)), alpha=alpha, back=back, limit=limit)
                column += len(piece)

    def caption(self, text):
        self.d.rectangle((0, 632 * S, W * S, H * S), fill=INK)
        if not text:
            return
        lines = balanced(text, CAPTION_SIZE, "medium", CAPTION_WIDTH)
        top = 676 - (len(lines) - 1) * 17
        for i, line in enumerate(lines):
            self.text(W / 2, top + i * 34, line, CAPTION_SIZE, "medium", (255, 255, 255), "mm", back=INK,
                      limit=(40, 636, W - 40, H - 4))

    def finish(self):
        return self.image.reduce(S)


def caption_at(scene, t):
    return next((text for a, b, text in scene.captions if a <= t < b), "")


def render(scene, t):
    frame = Frame()
    scene.draw(frame, t)
    frame.caption(caption_at(scene, t))
    return frame
