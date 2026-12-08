"""库磁贴封面生成：移植 sjp 离线生成器（covers-gen/generate_covers.py）的动画版。

原版是「独立容器 + cron」架构（`sjp-cover-gen` 镜像跑 MediaCoverGenerator 的
animated_4），这里把它内置成按需生成，参数 1:1 照搬：

    画布 320x180 / 中文 170·英文 75 按 H/1080 缩放 / blur_size=50 / color_ratio=0.8 /
    5 张随机场景截图 / 8s × 24fps / APNG / medium(128 色 bayer 抖动) /
    chaohei + EmblemaOne 字体 / sine 缓动交叉渐变

调用链（`library_cards.artwork_for`）：

    {config}/covers/{id}.png 预生成文件 → 原样发 image/apng（0.00s，首选）
    没有预生成 → 本模块现场生成（全局锁串行，CPU 段 to_thread）
    生成失败 → compose_library_card 静态卡 → 纯文字卡

ffmpeg 缺失时退化为 Pillow 直出 APNG（视觉一致，体积大些）。
"""
from __future__ import annotations

import asyncio
import colorsys
import hashlib
import io
import logging
import math
import os
import shutil
import subprocess
import tempfile
import time
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

log = logging.getLogger("stashtool.emby.covergen")

# ---- 原版参数（MediaCoverGenerator animated_4 默认值，别自己改比例）----
CANVAS = (320, 180)
FONT_SIZE = (170, 75)          # (中文, 英文)，按 画布高/1080 缩放
FONT_OFFSET = (0, 40, 40)      # (中文偏移, 标题间距, 英文行距)
BLUR_SIZE = 50
COLOR_RATIO = 0.8
IMAGE_COUNT = 5
DURATION = 8
FPS = 24
REDUCE = "medium"              # off / medium(128 色 bayer) / strong(64 色 none)

_FONT_DIR = Path(__file__).resolve().parent / "fonts"
FONT_ZH = Path(os.environ.get("COVER_FONT_ZH") or (_FONT_DIR / "chaohei.ttf"))
FONT_EN = Path(os.environ.get("COVER_FONT_EN") or (_FONT_DIR / "EmblemaOne.ttf"))

# 生成是 CPU 密集的：全进程串行（上游 sjp 当年并发 7 个磁贴把 NAS 打挂过）
_GEN_LOCK = asyncio.Lock()
_FFMPEG: Optional[str] = shutil.which("ffmpeg")


def ffmpeg_available() -> bool:
    return bool(_FFMPEG)


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _ease_in_out_sine(t: float) -> float:
    t = _clamp(t, 0.0, 1.0)
    return 0.5 * (1.0 - math.cos(math.pi * t))


def _blend_rgba(a: Image.Image, b: Image.Image, t: float) -> Image.Image:
    t = _clamp(t, 0.0, 1.0)
    if t <= 0.0:
        return a
    if t >= 1.0:
        return b
    return Image.blend(a, b, t)


def _darken(color: Tuple[int, int, int], factor: float = 0.7) -> Tuple[int, int, int]:
    r, g, b = color
    return int(r * factor), int(g * factor), int(b * factor)


def _is_not_black_white_gray_near(color: Tuple[int, int, int], threshold: int = 20) -> bool:
    r, g, b = color
    if (r < threshold and g < threshold and b < threshold) or \
            (r > 255 - threshold and g > 255 - threshold and b > 255 - threshold):
        return False
    if abs(r - g) < 10 and abs(g - b) < 10 and abs(r - b) < 10:
        return False
    return True


def _dominant_macaron_colors(image: Image.Image, num_colors: int = 5) -> List[Tuple[int, int, int]]:
    """从图片提取马卡龙主色（style_static_2 原版逻辑）。"""
    img = image.copy()
    img.thumbnail((100, 100))
    img = img.convert("RGB")
    pixels = [p for p in img.getdata() if _is_not_black_white_gray_near(p)]
    if not pixels:
        return []
    dominant = Counter(pixels).most_common(num_colors * 3)
    out: List[Tuple[int, int, int]] = []
    seen_hues: List[int] = []
    for color, _count in dominant:
        h, s, v = colorsys.rgb_to_hsv(color[0] / 255.0, color[1] / 255.0, color[2] / 255.0)
        s = min(max(s, 0.2), 0.7)
        v = min(max(v, 0.55), 0.85)
        r, g, b = colorsys.hsv_to_rgb(h, s, v)
        rgb = (int(r * 255), int(g * 255), int(b * 255))
        hue_degree = int(h * 360)
        if any(abs(hue_degree - seen) < 15 for seen in seen_hues) or rgb in out:
            continue
        out.append(rgb)
        seen_hues.append(hue_degree)
        if len(out) >= num_colors:
            break
    return out


def _prepare_bg(image: Image.Image, canvas_size: Tuple[int, int],
                blur_size: float = BLUR_SIZE, color_ratio: float = COLOR_RATIO
                ) -> Tuple[Image.Image, Tuple[int, int, int]]:
    """背景：fit → 模糊 → 主色加深 → 平铺混色（原版 `_prepare_bg`，numpy 换成 Image.blend）。"""
    src = image.convert("RGB")
    bg = ImageOps.fit(src, canvas_size, method=Image.Resampling.LANCZOS)
    scaled_blur = int(max(8, float(blur_size) * (canvas_size[1] / 1080.0)))
    bg = bg.filter(ImageFilter.GaussianBlur(radius=scaled_blur))

    dominant = _dominant_macaron_colors(src, num_colors=5)
    tint = _darken(dominant[0] if dominant else (120, 120, 120), 0.82)

    ratio = float(color_ratio)
    if ratio < 0 or ratio > 1:
        ratio = 0.8
    if ratio > 0:
        flat = Image.new("RGB", canvas_size, tint)
        bg = Image.blend(bg, flat, ratio)
    return bg.convert("RGBA"), tint


def _wrap_english(draw: ImageDraw.ImageDraw, text: str, font, max_width: int) -> List[str]:
    if not text:
        return []
    bbox = draw.textbbox((0, 0), text, font=font)
    if (bbox[2] - bbox[0]) <= max_width or " " not in text:
        return [text]
    words = text.split(" ")
    lines: List[str] = []
    line = words[0]
    for word in words[1:]:
        probe = f"{line} {word}"
        tb = draw.textbbox((0, 0), probe, font=font)
        if (tb[2] - tb[0]) > max_width:
            lines.append(line)
            line = word
        else:
            line = probe
    if line:
        lines.append(line)
    return lines


def _build_text_layer(canvas_size: Tuple[int, int], title: Tuple[str, str],
                      font_path: Tuple[str, str], font_size: Tuple[float, float],
                      font_offset: Tuple[float, float, float],
                      tint: Tuple[int, int, int]) -> Image.Image:
    """文字层：中文大字在上 + 英文小字在下（原版 `_build_text_layer`）。"""
    zh_font_path, en_font_path = font_path
    title_zh, title_en = title
    zh_font_size, en_font_size = font_size
    zh_offset, title_spacing, en_line_spacing = font_offset

    text_layer = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    shadow_layer = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(text_layer)
    sdraw = ImageDraw.Draw(shadow_layer)

    zh_font = ImageFont.truetype(zh_font_path, int(max(1, float(zh_font_size))))
    en_font = ImageFont.truetype(en_font_path, int(max(1, float(en_font_size))))

    cx, cy = canvas_size[0] // 2, canvas_size[1] // 2
    text_color = (255, 255, 255, 230)
    shadow_color = _darken(tint, 0.65) + (92,)

    zh_bbox = draw.textbbox((0, 0), title_zh, font=zh_font)
    zh_w, zh_h = zh_bbox[2] - zh_bbox[0], zh_bbox[3] - zh_bbox[1]

    lines = _wrap_english(draw, title_en, en_font, int(zh_w))
    line_gap = int(max(1, float(en_line_spacing)))
    en_h = 0
    line_sizes = []
    for i, line in enumerate(lines):
        lb = draw.textbbox((0, 0), line, font=en_font)
        lw, lh = lb[2] - lb[0], lb[3] - lb[1]
        line_sizes.append((line, lw, lh))
        en_h += lh + (line_gap if i < len(lines) - 1 else 0)

    spacing = int(float(title_spacing)) if lines else 0
    total_h = zh_h + spacing + en_h
    y0 = cy - total_h // 2 + int(float(zh_offset))

    zh_x, zh_y = cx - zh_w // 2, y0
    for off in range(3, 11, 2):
        sdraw.text((zh_x + off, zh_y + off), title_zh, font=zh_font, fill=shadow_color)
    draw.text((zh_x, zh_y), title_zh, font=zh_font, fill=text_color)

    ey = zh_y + zh_h + spacing
    for line, lw, lh in line_sizes:
        ex = cx - lw // 2
        for off in range(2, 8, 2):
            sdraw.text((ex + off, ey + off), line, font=en_font, fill=shadow_color)
        draw.text((ex, ey), line, font=en_font, fill=text_color)
        ey += lh + line_gap

    return Image.alpha_composite(
        shadow_layer.filter(ImageFilter.GaussianBlur(radius=8)), text_layer)


def _signature(image: Image.Image) -> str:
    sig = ImageOps.fit(image.convert("L"), (24, 24), method=Image.Resampling.BILINEAR)
    return hashlib.md5(sig.tobytes()).hexdigest()


def _decode_images(blobs: Sequence[bytes]) -> List[Image.Image]:
    """字节 → PIL 图，按 24×24 灰度签名去重（原版 `_image_signature`）。"""
    images: List[Image.Image] = []
    seen = set()
    for body in blobs:
        try:
            im = Image.open(io.BytesIO(body))
            im.load()
        except Exception as exc:  # noqa: BLE001 —— Stash 会回 SVG 占位图
            log.debug("截图解码失败: %s", exc)
            continue
        sig = _signature(im)
        if sig in seen:
            continue
        seen.add(sig)
        images.append(im.convert("RGB"))
    return images


def _render_apng(images: Sequence[Image.Image], title: Tuple[str, str],
                 canvas_size: Tuple[int, int] = CANVAS,
                 reduce_colors: str = REDUCE) -> Optional[bytes]:
    """animated_4 主流程：预渲染 → 帧循环 → APNG（ffmpeg 优先，缺则 Pillow）。"""
    if len(images) < 2:
        return None

    anim_scale = canvas_size[1] / 1080.0
    scaled_font_size = (FONT_SIZE[0] * anim_scale, FONT_SIZE[1] * anim_scale)
    scaled_font_offset = tuple(float(x) * anim_scale for x in FONT_OFFSET)  # type: ignore[assignment]

    prepared_bg: List[Image.Image] = []
    prepared_text: List[Image.Image] = []
    for im in images:
        bg, tint = _prepare_bg(im, canvas_size)
        prepared_bg.append(bg)
        prepared_text.append(_build_text_layer(
            canvas_size, title, (str(FONT_ZH), str(FONT_EN)),
            scaled_font_size, scaled_font_offset, tint))

    total_frames = max(1, int(round(FPS * DURATION)))
    n = len(prepared_bg)

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        frames: List[Image.Image] = []
        for f in range(total_frames):
            cycle_pos = (f / float(total_frames)) * n
            idx = int(cycle_pos) % n
            nxt = (idx + 1) % n
            mix_t = _ease_in_out_sine(cycle_pos - int(cycle_pos))
            frame = _blend_rgba(prepared_bg[idx], prepared_bg[nxt], mix_t)
            text = _blend_rgba(prepared_text[idx], prepared_text[nxt], mix_t)
            frame = Image.alpha_composite(frame, text).convert("RGB")
            if _FFMPEG:
                frame.save(tmp_path / f"frame_{f:04d}.bmp")
            else:
                frames.append(frame)

        if not _FFMPEG:
            out = io.BytesIO()
            frames[0].save(out, format="PNG", save_all=True,
                           append_images=frames[1:], duration=int(1000 / FPS), loop=0)
            data = out.getvalue()
            return data if len(data) > 1000 else None

        out_file = tmp_path / "out.png"
        cmd = [_FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
               "-framerate", str(FPS), "-i", str(tmp_path / "frame_%04d.bmp")]
        if reduce_colors == "off":
            cmd += ["-plays", "0", "-f", "apng", str(out_file)]
        else:
            p_colors = "64" if reduce_colors == "strong" else "128"
            dither = "none" if reduce_colors == "strong" else "bayer:bayer_scale=3"
            cmd += ["-filter_complex",
                    f"[0:v] split [a][b]; [a] palettegen=max_colors={p_colors}"
                    f":reserve_transparent=on [p]; [b][p] paletteuse=dither={dither}",
                    "-plays", "0", "-f", "apng", str(out_file)]
        proc = subprocess.run(cmd, capture_output=True, timeout=300)
        if proc.returncode != 0:
            log.error("ffmpeg APNG 失败: %s", proc.stderr.decode(errors="replace")[:300])
            return None
        if not out_file.exists() or out_file.stat().st_size < 1000:
            log.error("APNG 输出为空")
            return None
        return out_file.read_bytes()


async def generate_cover(stash, scene_ids: Sequence[str], title: Tuple[str, str],
                         canvas_size: Tuple[int, int] = CANVAS) -> Optional[bytes]:
    """场景 id 列表 → APNG 封面字节。素材不足 2 张返回 None。"""
    async with _GEN_LOCK:
        started = time.monotonic()
        blobs: List[bytes] = []
        for sid in scene_ids:
            try:
                got = await stash.fetch_image(f"/scene/{sid}/screenshot")
            except Exception as exc:  # noqa: BLE001 —— 单张坏图不影响整批
                log.debug("截图 %s 拉取失败: %s", sid, exc)
                continue
            body = (got or {}).get("body") or b""
            ctype = str((got or {}).get("content_type") or "")
            if len(body) < 500 or not ctype.startswith("image/"):
                continue
            blobs.append(body)
        if len(blobs) < 2:
            log.info("封面素材不足（%d 张有效）: %s", len(blobs), title[0])
            return None
        data = await asyncio.to_thread(_render_from_blobs, blobs, title, canvas_size)
        if data:
            log.info("封面已生成 %s（%d 张素材, %.1fs, %d KB）",
                     title[0], len(blobs), time.monotonic() - started, len(data) // 1024)
        return data


def _render_from_blobs(blobs: Sequence[bytes], title: Tuple[str, str],
                       canvas_size: Tuple[int, int]) -> Optional[bytes]:
    images = _decode_images(blobs)
    if len(images) < 2:
        return None
    return _render_apng(images, title, canvas_size)
