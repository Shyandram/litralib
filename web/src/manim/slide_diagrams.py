"""Render validated slide-diagram specs to JPEG with Manim Community.

Input (stdin JSON): {"diagrams": [spec, ...]}; one JPEG per spec is written to
the working directory as diagram-<index>.jpg. Specs are data only: fixed
templates (mechanism, flow, contrast, bars) receive short strings and numbers. Nothing in
a spec is executed, imported or used as a path.
"""
import json
import os
import sys
import textwrap
import re
import shutil
import tempfile
from pathlib import Path
from unicodedata import normalize

os.environ.setdefault("PYTHONDONTWRITEBYTECODE", "1")
import logging

logging.disable(logging.WARNING)
import warnings

warnings.filterwarnings("ignore")

from manim import (  # noqa: E402
    BOLD, DOWN, LEFT, RIGHT, UP, Arrow, FadeIn, Line, RoundedRectangle, Rectangle, Scene, Text, VGroup, tempconfig,
)

WIDTH_PX, HEIGHT_PX = 1800, 600
FRAME_W, FRAME_H = 18.0, 6.0
FONT = "Noto Sans"
INK, MUTED, RULE = "#0b0b0b", "#52514e", "#8a8984"
NEW, NEW_FILL = "#2a78d6", "#e9f1fb"
FAIL, FAIL_FILL = "#eb6834", "#fdeee7"
NEUTRAL_FILL, BAR_NEUTRAL = "#f3f3f1", "#b9b8b2"
LIMITS = {"label": 28, "detail": 64, "heading": 40, "metric": 40, "value": 16}


def clean(value, kind):
    if not isinstance(value, str):
        raise ValueError("diagram text must be strings")
    text = " ".join(value.split())
    if not text or len(text) > LIMITS[kind]:
        raise ValueError(f"diagram {kind} is empty or too long")
    return text


def nodes_of(value, low, high):
    if not isinstance(value, list) or not low <= len(value) <= high:
        raise ValueError("diagram needs a bounded node list")
    return [{"label": clean(n.get("label"), "label"), "detail": clean(n["detail"], "detail") if n.get("detail") else ""} for n in value]


def index_of(value, count):
    return value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value < count else -1


def text_block(value, size, width, color=INK, weight="NORMAL", chars=22, max_lines=3):
    lines = textwrap.wrap(value, chars) or [value]
    while len(lines) > max_lines:
        chars += 1
        lines = textwrap.wrap(value, chars)
    block = VGroup(*[Text(line, font=FONT, font_size=size, color=color, weight=BOLD if weight == "BOLD" else "NORMAL") for line in lines])
    block.arrange(DOWN, buff=0.12, aligned_edge=LEFT).set_x(0)
    for line in block:
        line.set_x(0)
    if block.width > width:
        block.scale_to_fit_width(width)
    return block


def node_card(node, width, height, stroke, fill, label_color=INK):
    card = RoundedRectangle(corner_radius=0.18, width=width, height=height, stroke_color=stroke, stroke_width=3, fill_color=fill, fill_opacity=1)
    label = text_block(node["label"], 40, width - 0.5, label_color, "BOLD", chars=18, max_lines=2)
    parts = [label]
    if node["detail"]:
        parts.append(text_block(node["detail"], 30, width - 0.5, MUTED, chars=24, max_lines=3))
    content = VGroup(*parts).arrange(DOWN, buff=0.22)
    return card, content


def flow_row(nodes, *, left, right, y, height, highlight=-1, fail=-1, tone="neutral"):
    gap = 0.7
    width = min(5.4, (right - left - gap * (len(nodes) - 1)) / len(nodes))
    total = width * len(nodes) + gap * (len(nodes) - 1)
    start = left + (right - left - total) / 2 + width / 2
    cards, marks = [], []
    for i, node in enumerate(nodes):
        stroke, fill, label_color = RULE, NEUTRAL_FILL, INK
        if tone == "new" or i == highlight:
            stroke, fill = NEW, NEW_FILL
        if i == fail:
            stroke, fill = FAIL, FAIL_FILL
        cards.append(node_card(node, width, height, stroke, fill, label_color))
    # One text scale per row keeps every card's type the same size.
    scale = min([1.0] + [min((height - 0.35) / content.height, (width - 0.4) / content.width) for _, content in cards])
    for i, (card, content) in enumerate(cards):
        content.scale(scale).move_to(card)
        cards[i] = VGroup(card, content).move_to([start + i * (width + gap), y, 0])
    for i, card in enumerate(cards):
        if i == fail:
            marks.append(tag("FAILS HERE", FAIL).next_to(card, UP, buff=0.12))
    arrows = [Arrow(a.get_right(), b.get_left(), buff=0.08, stroke_width=4, color=RULE, max_tip_length_to_length_ratio=0.35) for a, b in zip(cards, cards[1:])]
    return VGroup(*cards, *arrows, *marks)


def tag(value, color):
    label = Text(value, font=FONT, font_size=24, color=color, weight=BOLD)
    return label


class Diagram(Scene):
    def __init__(self, spec, animate=False, **kwargs):
        self.spec = spec
        self.reveal = animate
        super().__init__(**kwargs)

    def construct(self):
        kind = self.spec.get("type")
        if kind == "mechanism":
            self.mechanism()
        elif kind == "flow":
            self.flow()
        elif kind == "contrast":
            self.contrast()
        elif kind == "bars":
            self.bars()
        else:
            raise ValueError("unknown diagram type")

    def mechanism(self):
        relation = self.spec.get("relation")
        branches = self.spec.get("branches")
        if relation not in ("split", "merge") or not isinstance(branches, list) or len(branches) != 2:
            raise ValueError("expected two branches and a split or merge")
        split = relation == "split"
        focus_x, branch_x = (-5.3, 5.3) if split else (5.3, -5.3)
        card = RoundedRectangle(width=6.2, height=2.35, corner_radius=0.16,
                                stroke_color=NEW, fill_color=NEW_FILL, fill_opacity=1)
        focus_text = text_block(clean(self.spec.get("focus"), "heading"), 48, 5.65,
                                INK, "BOLD", chars=20, max_lines=2)
        focus = VGroup(card, focus_text).move_to([focus_x, 0, 0])
        endpoints = VGroup()
        for label, y in zip(branches, [1.55, -1.55]):
            frame = RoundedRectangle(width=6.2, height=1.85, corner_radius=0.12,
                                     stroke_color=RULE, stroke_width=2, fill_color=NEUTRAL_FILL, fill_opacity=1)
            caption = text_block(clean(label, "heading"), 40, 5.65, chars=21, max_lines=2)
            endpoints.add(VGroup(frame, caption).move_to([branch_x, y, 0]))

        # One bus keeps the two paths parallel; only destinations get arrowheads.
        left, right = -2.14, 2.14
        def link(y, start, end, head):
            points = ([start, y, 0], [end, y, 0])
            if head:
                return Arrow(*points, buff=0, color=MUTED, stroke_width=4, tip_length=0.22)
            return Line(*points, color=MUTED, stroke_width=4)
        edges = VGroup(Line([0, -1.55, 0], [0, 1.55, 0], color=MUTED, stroke_width=4))
        edges.add(link(0, left, 0, False) if split else link(0, 0, right, True))
        for y in (1.55, -1.55):
            edges.add(link(y, 0, right, True) if split else link(y, left, 0, False))

        stages = (focus, edges, endpoints) if split else (endpoints, edges, focus)
        if self.reveal:
            for stage in stages:
                self.play(FadeIn(stage), run_time=0.45)
                self.wait(0.65)
            self.wait(1.9)
        else:
            self.add(*stages)

    def flow(self):
        nodes = nodes_of(self.spec.get("nodes"), 3, 5)
        row = flow_row(nodes, left=-8.8, right=8.8, y=0, height=3.0, highlight=index_of(self.spec.get("highlight"), len(nodes)))
        self.add(row)

    def contrast(self):
        before, after = self.spec.get("before") or {}, self.spec.get("after") or {}
        rows = [
            (clean(before.get("heading"), "heading"), nodes_of(before.get("nodes"), 2, 4), "neutral", MUTED, 1.55),
            (clean(after.get("heading"), "heading"), nodes_of(after.get("nodes"), 2, 4), "new", NEW, -1.55),
        ]
        fail = index_of(before.get("failAt"), len(rows[0][1]))
        for heading, nodes, tone, color, y in rows:
            title = text_block(heading, 34, 3.4, color, "BOLD", chars=14, max_lines=3)
            title.move_to([-7.0, y, 0])
            row = flow_row(nodes, left=-5.0, right=8.9, y=y - 0.1, height=2.35, fail=fail if tone == "neutral" else -1, tone=tone)
            self.add(title, row)
        self.add(Line([-8.7, 0, 0], [8.7, 0, 0], color="#d9d8d4", stroke_width=2))

    def bars(self):
        items = self.spec.get("items")
        if not isinstance(items, list) or not 2 <= len(items) <= 5:
            raise ValueError("bars need 2-5 items")
        rows = []
        for item in items:
            value = float(clean(item.get("value"), "value").replace(",", ""))
            if value < 0:
                raise ValueError("bars need non-negative reported values")
            rows.append((clean(item.get("label"), "label"), clean(item.get("value"), "value"), value, bool(item.get("highlight"))))
        metric = clean(self.spec.get("metric"), "metric")
        direction = "higher is better" if self.spec.get("higherIsBetter") is True else "lower is better" if self.spec.get("higherIsBetter") is False else ""
        header = Text(metric + (f"  ({direction})" if direction else ""), font=FONT, font_size=30, color=MUTED).move_to([0, 2.55, 0])
        if header.width > 16:
            header.scale_to_fit_width(16)
        peak = max(row[2] for row in rows) or 1.0
        left, span = -3.2, 10.0
        band = 4.4 / len(rows)
        group = [header, Line([left, 2.15, 0], [left, 2.15 - band * len(rows), 0], color=RULE, stroke_width=2)]
        for i, (label, shown, value, highlight) in enumerate(rows):
            y = 2.15 - band * (i + 0.5)
            width = max(0.04, span * value / peak)
            bar = Rectangle(width=width, height=min(0.62, band * 0.62), stroke_width=0, fill_color=NEW if highlight else BAR_NEUTRAL, fill_opacity=1)
            bar.move_to([left + width / 2, y, 0])
            name = Text(label, font=FONT, font_size=34, color=INK, weight=BOLD if highlight else "NORMAL")
            if name.width > 5.0:
                name.scale_to_fit_width(5.0)
            name.move_to([left - 0.3 - name.width / 2, y, 0])
            number = Text(shown, font=FONT, font_size=34, color=INK, weight=BOLD if highlight else "NORMAL").next_to(bar, RIGHT, buff=0.2)
            group += [bar, name, number]
        self.add(*group)


def render(spec, output):
    with tempconfig({
        "pixel_width": WIDTH_PX, "pixel_height": HEIGHT_PX, "frame_width": FRAME_W, "frame_height": FRAME_H,
        "background_color": "#ffffff", "media_dir": os.getcwd(), "write_to_movie": False, "save_last_frame": False,
        "disable_caching": True, "verbosity": "ERROR", "progress_bar": "none", "renderer": "cairo",
    }):
        scene = Diagram(spec)
        scene.setup()
        scene.construct()
        scene.renderer.update_frame(scene, ignore_skipping=True)
        image = trim(scene.renderer.camera.get_image().convert("RGB"))
        image.save(output, "JPEG", quality=90)


def trim(image, pad=28):
    """Crop empty margin so the slide can show the drawing larger."""
    from PIL import ImageChops, Image

    box = ImageChops.difference(image, Image.new("RGB", image.size, "#ffffff")).getbbox()
    if not box:
        return image
    left, top, right, bottom = box
    return image.crop((max(0, left - pad), max(0, top - pad), min(image.width, right + pad), min(image.height, bottom + pad)))


def render_skill(spec_file, paper_file, with_clip):
    """Render one source-checked relation to embeddable files in the current directory."""
    spec = json.loads(Path(spec_file).read_text())
    def canonical(value):
        return " ".join(re.sub(r"-\s*\n\s*", "-", normalize("NFKC", value)).lower().split())
    excerpt = spec.get("sourceQuote")
    quote = canonical(excerpt) if isinstance(excerpt, str) and len(excerpt) <= 1200 else ""
    if spec.get("type") != "mechanism" or not quote or quote not in canonical(Path(paper_file).read_text()):
        raise ValueError("expected a mechanism with an exact paper excerpt")
    labels = [canonical(clean(value, "heading")) for value in [spec.get("focus"), *spec.get("branches", [])]]
    if len(set(labels)) != 3 or not all(re.search(r"(?<![^\W_])" + re.escape(label) + r"(?![^\W_])", quote) for label in labels):
        raise ValueError("every distinct node label must appear in the cited passage")
    with tempfile.TemporaryDirectory() as media, tempconfig({
        "pixel_width": 1200, "pixel_height": 400, "frame_width": FRAME_W, "frame_height": FRAME_H,
        "background_color": "#ffffff", "media_dir": media, "frame_rate": 15, "format": "webm",
        "write_to_movie": with_clip, "save_last_frame": False, "disable_caching": True,
        "verbosity": "ERROR", "progress_bar": "none", "renderer": "cairo",
    }):
        scene = Diagram(spec, animate=with_clip)
        if with_clip:
            scene.render()
        else:
            scene.setup()
            scene.construct()
        scene.renderer.update_frame(scene, ignore_skipping=True)
        scene.renderer.camera.get_image().convert("RGB").save("mechanism.png")
        if with_clip:
            shutil.copyfile(scene.renderer.file_writer.movie_file_path, "mechanism.webm")


def main():
    payload = json.loads(sys.stdin.read(200_000))
    diagrams = payload.get("diagrams")
    if not isinstance(diagrams, list) or not 1 <= len(diagrams) <= 4:
        raise ValueError("1-4 diagrams are required")
    for index, spec in enumerate(diagrams):
        if not isinstance(spec, dict):
            raise ValueError("diagram spec must be an object")
        render(spec, os.path.join(os.getcwd(), f"diagram-{index}.jpg"))
    print(json.dumps({"rendered": len(diagrams)}))


if __name__ == "__main__":
    try:
        if len(sys.argv) == 1:
            main()
        else:
            import argparse

            parser = argparse.ArgumentParser(description="Render a paper-grounded slide mechanism")
            parser.add_argument("spec", help="one mechanism JSON file")
            parser.add_argument("source", help="original paper text")
            parser.add_argument("--clip", action="store_true", help="also write the animated WebM")
            args = parser.parse_args()
            render_skill(args.spec, args.source, args.clip)
    except Exception as error:  # Only a short reason, never a traceback with paths.
        sys.stderr.write(f"diagram rendering failed: {type(error).__name__}: {str(error)[:200]}\n")
        sys.exit(1)
