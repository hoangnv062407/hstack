#!/usr/bin/env python3
"""Reusable screenshot annotation and video trimming helper for Benny evidence."""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


def load_font(paths: list[str], size: int):
    for font_path in paths:
        if os.path.exists(font_path):
            try:
                return ImageFont.truetype(font_path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def parse_rect(raw: str) -> tuple[int, int, int, int]:
    parts = [int(v.strip()) for v in raw.split(",")]
    if len(parts) != 4:
        raise ValueError(f"Expected x1,y1,x2,y2, got: {raw}")
    x1, y1, x2, y2 = parts
    if x2 <= x1 or y2 <= y1:
        raise ValueError(f"Invalid rectangle bounds: {raw}")
    return x1, y1, x2, y2


def annotate_image(args: argparse.Namespace) -> dict:
    src = Path(args.input)
    dst = Path(args.output)
    dst.parent.mkdir(parents=True, exist_ok=True)

    im = Image.open(src).convert("RGB")
    if args.crop:
        im = im.crop(parse_rect(args.crop))

    overlay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    bold_fonts = ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"]
    regular_fonts = ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"]
    font_title = load_font(bold_fonts, 18)
    font_badge = load_font(bold_fonts, 14)
    font_caption = load_font(regular_fonts, 17)

    red = (225, 29, 72, 255)
    panel_bg = (24, 42, 64, 235)
    panel_border = (82, 103, 128, 255)
    teal = (168, 220, 209, 255)
    white = (255, 255, 255, 255)

    if args.box:
        bx1, by1, bx2, by2 = parse_rect(args.box)
        draw.rounded_rectangle((bx1, by1, bx2, by2), radius=10, outline=red, width=4)
        if args.badge:
            badge_w = int(draw.textlength(args.badge, font=font_badge)) + 20
            badge_h = 26
            badge_y1 = max(8, by1 - badge_h - 4)
            badge_x1 = max(8, min(bx1, im.width - badge_w - 8))
            draw.rounded_rectangle(
                (badge_x1, badge_y1, badge_x1 + badge_w, badge_y1 + badge_h),
                radius=6,
                fill=red,
            )
            draw.text((badge_x1 + 10, badge_y1 + 4), args.badge, font=font_badge, fill=white)

    lines: list[tuple[str, object, tuple[int, int, int, int]]] = []
    if args.title:
        lines.append((args.title, font_title, teal))
    for line in args.caption or []:
        lines.append((line, font_caption, white))

    if lines:
        pad_x, pad_y = 18, 14
        line_gap = 26
        max_text_w = max(int(draw.textlength(text, font=font)) for text, font, _ in lines)
        panel_w = min(im.width - 32, max_text_w + pad_x * 2)
        panel_h = pad_y * 2 + line_gap * len(lines)
        px1 = 16
        py1 = 16 if args.position == "top" else max(16, im.height - panel_h - 16)
        draw.rounded_rectangle(
            (px1, py1, px1 + panel_w, py1 + panel_h),
            radius=12,
            fill=panel_bg,
            outline=panel_border,
            width=1,
        )
        for idx, (text, font, color) in enumerate(lines):
            draw.text((px1 + pad_x, py1 + pad_y + idx * line_gap), text, font=font, fill=color)

    out = Image.alpha_composite(im.convert("RGBA"), overlay).convert("RGB")
    out.save(dst, "PNG")
    return {"ok": True, "output": str(dst), "size": [out.width, out.height]}


def trim_video(args: argparse.Namespace) -> dict:
    src = Path(args.input)
    dst = Path(args.output)
    dst.parent.mkdir(parents=True, exist_ok=True)

    cmd = ["ffmpeg", "-y"]
    if args.start is not None:
        cmd.extend(["-ss", str(args.start)])
    if args.end is not None:
        cmd.extend(["-to", str(args.end)])
    cmd.extend([
        "-i", str(src),
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-an",
        str(dst),
    ])
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"ffmpeg exited with code {proc.returncode}")
    return {"ok": True, "output": str(dst)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Annotate screenshot or trim MP4 video evidence.")
    sub = parser.add_subparsers(dest="command", required=True)

    img = sub.add_parser("image")
    img.add_argument("input")
    img.add_argument("output")
    img.add_argument("--crop")
    img.add_argument("--box")
    img.add_argument("--badge")
    img.add_argument("--title")
    img.add_argument("--caption", action="append", default=[])
    img.add_argument("--position", choices=["bottom", "top"], default="bottom")

    vid = sub.add_parser("trim")
    vid.add_argument("input")
    vid.add_argument("output")
    vid.add_argument("--start", type=float)
    vid.add_argument("--end", type=float)

    args = parser.parse_args()
    result = annotate_image(args) if args.command == "image" else trim_video(args)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}), file=sys.stderr)
        sys.exit(1)
