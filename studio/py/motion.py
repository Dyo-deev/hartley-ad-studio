"""Camera motion for a still image: depth-based 2.5D parallax (Depth Anything V2 Small, Apache-2.0).

This is NOT video diffusion. It estimates a depth map and re-projects the still along a camera path, so near objects
move more than far ones. It is fast on CPU and keeps the face exactly as generated (no identity drift)."""
import math
import os
import subprocess

import numpy as np

from common import model_path

_depth = None

MOVES = {
    # name: (zoom_end, tx, ty, parallax_strength, handheld)
    "push_in": (1.16, 0.0, 0.0, 0.55, 0.0),
    "pull_out": (-1.16, 0.0, 0.0, 0.55, 0.0),
    "pan_left": (1.05, -0.05, 0.0, 1.0, 0.0),
    "pan_right": (1.05, 0.05, 0.0, 1.0, 0.0),
    "tilt_up": (1.05, 0.0, -0.04, 1.0, 0.0),
    "tilt_down": (1.05, 0.0, 0.04, 1.0, 0.0),
    "orbit_left": (1.08, -0.06, 0.0, 1.5, 0.0),
    "orbit_right": (1.08, 0.06, 0.0, 1.5, 0.0),
    "handheld": (1.06, 0.0, 0.0, 0.6, 1.0),
    "static": (1.025, 0.0, 0.0, 0.3, 0.0),  # a barely-there drift so the frame is never frozen
}


def _load_depth():
    global _depth
    if _depth is None:
        import torch
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation
        base = model_path("depth-anything-v2-small")
        torch.set_num_threads(int(os.environ.get("STUDIO_THREADS", os.cpu_count() or 1)))
        _depth = (AutoImageProcessor.from_pretrained(base), AutoModelForDepthEstimation.from_pretrained(base).eval())
    return _depth


def estimate_depth(img):
    """img: PIL RGB. Returns float32 array in [0,1] (1 = near), same size as img."""
    import torch
    import cv2
    proc, model = _load_depth()
    inputs = proc(images=img, return_tensors="pt")
    with torch.inference_mode():
        out = model(**inputs).predicted_depth
    d = torch.nn.functional.interpolate(out.unsqueeze(1), size=(img.height, img.width), mode="bicubic", align_corners=False)[0, 0].numpy()
    lo, hi = np.percentile(d, 1), np.percentile(d, 99)
    d = np.clip((d - lo) / max(1e-6, hi - lo), 0, 1).astype(np.float32)
    return cv2.GaussianBlur(d, (0, 0), max(1.0, img.width / 300))


def _ease(t):
    return 0.5 - 0.5 * math.cos(math.pi * t)


def render(p, progress):
    """params: image, out, move, seconds, fps, width, height, seed, ffmpeg.
    Renders a camera move over the still and encodes H.264 MP4 through FFmpeg."""
    import cv2
    from PIL import Image
    move = p.get("move", "push_in")
    if move not in MOVES:
        raise ValueError(f"Unknown camera move '{move}'. Choose one of: {', '.join(MOVES)}")
    zoom_end, tx, ty, par, hand = MOVES[move]
    reverse = zoom_end < 0
    zoom_end = abs(zoom_end)
    W, H = int(p.get("width", 1080)), int(p.get("height", 1920))
    fps = int(p.get("fps", 30))
    n = max(2, int(round(float(p.get("seconds", 4)) * fps)))
    ffmpeg = p.get("ffmpeg") or os.environ.get("FFMPEG_PATH", "ffmpeg")

    img = Image.open(p["image"]).convert("RGB")
    progress(3, "Estimating depth")
    depth = estimate_depth(img)
    src = np.asarray(img.resize((W, H), Image.LANCZOS))
    # Mild detail recovery after upscaling (sharpening, not AI).
    blur = cv2.GaussianBlur(src, (0, 0), 1.2)
    src = cv2.addWeighted(src, 1.35, blur, -0.35, 0)
    depth = cv2.resize(depth, (W, H), interpolation=cv2.INTER_CUBIC)

    gx, gy = np.meshgrid(np.linspace(-1, 1, W, dtype=np.float32), np.linspace(-1, 1, H, dtype=np.float32))
    rng = np.random.default_rng(int(p.get("seed", 1)))
    hx = rng.normal(size=8)
    hy = rng.normal(size=8)

    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "-",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-r", str(fps), p["out"]]
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    base_zoom = 1.04  # margin so shifts never reveal the border
    first = None
    try:
        for i in range(n):
            t = _ease(i / (n - 1))
            if reverse:
                t = 1 - t
            z = base_zoom * (1 + (zoom_end - 1) * t)
            ox, oy = tx * (t - 0.5) * 2, ty * (t - 0.5) * 2
            if hand:
                ph = i / fps
                ox += 0.006 * sum(hx[k] * math.sin(2 * math.pi * (0.7 + k * 0.9) * ph + k) for k in range(4)) / 2
                oy += 0.006 * sum(hy[k] * math.sin(2 * math.pi * (0.6 + k * 0.8) * ph + k) for k in range(4)) / 2
            # Near pixels are displaced and zoomed more than far pixels.
            dz = 1 + (z - 1) * (1 + par * (depth - 0.5))
            mx = gx / dz + (ox * par if par else ox) * (depth - 0.35)
            my = gy / dz + (oy * par if par else oy) * (depth - 0.35)
            if par == 0:
                mx, my = gx / z, gy / z
            mapx = ((mx + 1) * 0.5 * (W - 1)).astype(np.float32)
            mapy = ((my + 1) * 0.5 * (H - 1)).astype(np.float32)
            frame = cv2.remap(src, mapx, mapy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            if first is None:
                first = frame
            proc.stdin.write(cv2.cvtColor(frame, cv2.COLOR_RGB2BGR).tobytes())
            if i % 15 == 0:
                progress(5 + 90 * i / n, f"Rendering frame {i + 1}/{n}")
        proc.stdin.close()
        err = proc.stderr.read().decode(errors="replace")
        if proc.wait() != 0:
            raise RuntimeError("FFmpeg failed: " + err[-400:])
    finally:
        if proc.poll() is None:
            proc.kill()
    return {"path": p["out"], "frames": n, "fps": fps, "width": W, "height": H, "move": move, "method": "depth-parallax"}


def unload():
    global _depth
    _depth = None
