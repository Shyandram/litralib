"""Compose paper slides with Manim geometry, retaining native HTML text and media."""
from hashlib import sha256
import html
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unicodedata


def measure(requests):
    from manim import DOWN, RIGHT, Rectangle, Text, VGroup

    def region(width, height):
        return Rectangle(width=width, height=height)

    def bounds(obj):
        return [round(v * 120, 2) for v in
                (8 + obj.get_left()[0], 4.5 - obj.get_top()[1], obj.width, obj.height)]

    cap_heights = {weight: Text("H", font="Noto Sans", font_size=32, weight=weight).height
                   for weight in ("NORMAL", "BOLD")}

    def text_region(value, width, size, weight="NORMAL", max_lines=3):

        # Wrap the actual projected lines. Manim measures the chosen font before
        # the browser receives the geometry. Keep long identifiers intact.
        chars = max(8, int(width * 120 / (size * 0.55)))
        cjk = any(unicodedata.east_asian_width(char) in ("F", "W") for char in value)
        while True:
            lines = textwrap.wrap(value, chars, break_long_words=cjk, break_on_hyphens=False)
            glyphs = [Text(line, font="Noto Sans", font_size=32, weight=weight, disable_ligatures=True) for line in lines]
            # Express measured widths in cap heights, with breathing room for browser font metrics.
            width_px = max(g.width for g in glyphs) / cap_heights[weight] * size * 0.77
            if width_px <= width * 120 or chars <= 8:
                break
            chars = max(8, min(chars - 1, int(chars * width * 120 / width_px)))
        if width_px > width * 120 or len(lines) > max_lines:
            raise ValueError("shorten the slide text to fit at presentation size: " + value)
        return region(width, len(lines) * size * 1.30 / 120), lines

    layouts = []
    for item in requests:
        title, titles = text_region(item["title"], 14.4, 58, "BOLD")
        title.move_to([0, 3.94 - title.height / 2, 0])
        source, sources = text_region(item["source"], 13.3, 25)
        source.move_to([-0.55, -4.12 + source.height / 2, 0])
        aspect = item["width"] / item["height"]
        side = aspect < 1.22
        reading, readings = text_region(item["reading"], 5.3 if side else 14.4, 38, max_lines=7 if side else 3)
        top, bottom = title.get_bottom()[1] - 0.26, source.get_top()[1] + 0.27
        available = top - bottom
        media_height = min((8.55 if side else 14.4) / aspect, available if side else available - reading.height - 0.24)
        if media_height < 1.6 or (side and reading.height > available):
            raise ValueError("the title and reading leave insufficient space for the figure")
        media = region(media_height * aspect, media_height)
        if side:
            group = VGroup(media, reading).arrange(RIGHT, buff=0.52)
        else:
            group = VGroup(media, reading).arrange(DOWN, buff=0.24)
        group.move_to([0, (top + bottom) / 2, 0])
        layouts.append({"title": [bounds(title), titles], "reading": [bounds(reading), readings],
                        "source": [bounds(source), sources], "media": bounds(media)})
    return layouts


def expand_manim_pages(body, base):
    pattern = r'<section class="slide" data-manim-page="([^"]+)"\s*>\s*</section>'
    matches = list(re.finditer(pattern, body))
    if not matches:
        if 'data-manim-page=' in body:
            raise ValueError('expected <section class="slide" data-manim-page="file.json"></section>')
        return body
    from PIL import Image

    base = base.resolve()
    def asset(name):
        path = (base / name).resolve()
        if not path.is_relative_to(base) or not path.is_file():
            raise ValueError("missing local deck asset: " + name)
        return path

    executable = os.environ.get("TALK_SLIDES_MANIM_PYTHON")
    if not executable:
        local = Path.home() / ".cache/talk-slides/manim-env/bin/python"
        cli = shutil.which("manim")
        executable = str(local) if local.is_file() else str(Path(cli).with_name("python")) if cli else sys.executable
    script = Path(__file__).resolve()
    stamp = [sha256(script.read_bytes()).hexdigest(), executable, Path(executable).stat().st_mtime_ns]
    cache = base / ".manim-layouts"
    cache.mkdir(exist_ok=True)
    pages, pending, layouts = [], {}, {}
    for match in matches:
        page = json.loads(asset(html.unescape(match[1])).read_text())
        req = {}
        for key, limit in (("title", 100), ("reading", 200), ("source", 130)):
            value = page[key]
            if not isinstance(value, str) or not value.strip() or len(value) > limit:
                raise ValueError(f"{key} must contain 1–{limit} characters")
            req[key] = " ".join(value.split())
        with Image.open(asset(page["image"])) as im:
            req["width"], req["height"] = im.size
        if page.get("clip"):
            asset(page["clip"])
        key = sha256(json.dumps([stamp, req], sort_keys=True).encode()).hexdigest()
        pages.append((page, key))
        try:
            record = json.loads((cache / key).read_text())
            if sha256(json.dumps(record["layout"]).encode()).hexdigest() != record["digest"]:
                raise ValueError("incomplete cached layout")
            layouts[key] = record["layout"]
        except (OSError, KeyError, TypeError, ValueError):
            pending[key] = req
    if pending:
        env = {**os.environ, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "MKL_NUM_THREADS": "1"}
        with tempfile.TemporaryDirectory() as temp:
            result = subprocess.run([executable, "-B", str(script), "--measure"], input=json.dumps(list(pending.values())),
                                    text=True, capture_output=True, env=env, cwd=temp, check=False)
        if result.returncode:
            raise ValueError("Manim page layout failed: " + result.stderr[-500:])
        for key, layout in zip(pending, json.loads(result.stdout), strict=True):
            layouts[key] = layout
            record = {"layout": layout, "digest": sha256(json.dumps(layout).encode()).hexdigest()}
            with tempfile.NamedTemporaryFile(mode="w", dir=cache, delete=False) as tmp:
                json.dump(record, tmp)
            Path(tmp.name).replace(cache / key)
    print(f"Manim pages: {len(pages)}, new layouts: {len(pending)}")

    def position(rect):
        x, y, w, h = rect
        return f"position:absolute;left:{x}px;top:{y}px;width:{w}px;height:{h}px;margin:0"

    def section(page, layout):
        esc = html.escape
        def block(tag, key, font, extra=""):
            rect, lines = layout[key]
            value = "<br>".join(esc(line) for line in lines)
            style = position(rect) + f";max-width:none;font-family:Noto Sans,sans-serif;font-size:{font}px;line-height:1.3;white-space:nowrap"
            return f'<{tag} {extra} style="{style}">{value}</{tag}>'
        style = position(layout["media"]) + ";object-fit:contain"
        src, alt = esc(page["image"]), esc(page.get("alt", page["reading"]))
        media = (f'<video src="{esc(page["clip"])}" poster="{src}" aria-label="{alt}" muted playsinline style="{style}"></video>'
                 if page.get("clip") else f'<img src="{src}" alt="{alt}" style="{style}">')
        return ('<section class="slide manim-page">' + block("h2", "title", 58) + media +
                block("p", "reading", 38) + block("p", "source", 25, 'class="source"') +
                '<aside class="notes">' + esc(page.get("notes", "")) + '</aside></section>')
    rendered = iter(section(page, layouts[key]) for page, key in pages)
    expanded = re.sub(pattern, lambda _: next(rendered), body)
    if 'data-manim-page=' in expanded:
        raise ValueError("one or more Manim slide declarations are malformed")
    return expanded


if __name__ == "__main__" and sys.argv[1:] == ["--measure"]:
    if hasattr(os, "sched_getaffinity"):
        os.sched_setaffinity(0, {min(os.sched_getaffinity(0))})
    print(json.dumps(measure(json.load(sys.stdin))))
