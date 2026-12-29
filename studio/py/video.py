"""Generative video: every frame is drawn by a 5-billion-parameter video diffusion model (FastWan 2.2 TI2V).

Text to video and image to video, on an ordinary CPU. Each denoising pass is saved, so an interrupted job continues
from the last finished pass, and prompts are encoded once and cached."""
import glob
import hashlib
import json
import os
import time

import numpy as np

import common
from common import HOME, check_cancel, model_path
from framepipe import Writer

SIGMAS = (1.0, 0.757, 0.522, 0.0)  # the three-pass schedule the FastWan weights were distilled for
MODEL = "fastwan2.2-ti2v-5b"
GGUF = "FastWan2.2-TI2V-5B-q8_0.gguf"
TEXT = ("umt5-xxl-encoder", "umt5-xxl-encoder-Q4_K_M.gguf")
CACHE = os.path.join(HOME, "cache", "prompts")


def _digest(*parts):
    h = hashlib.sha1()
    for p in parts:
        h.update(p if isinstance(p, bytes) else str(p).encode())
        h.update(b"|")
    return h.hexdigest()[:20]


def _save(path, **arrays):
    tmp = path + ".tmp.npz"
    np.savez(tmp, **arrays)
    os.replace(tmp, path)


def embed(prompt, on_layer=None):
    """Prompt embeddings, cached on disk (about 1 MB each, the 200 most recent are kept)."""
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, _digest(TEXT[1], " ".join(prompt.split())) + ".npy")
    if os.path.exists(path):
        try:
            data = np.load(path)
            os.utime(path)
            return data, True
        except Exception:  # noqa: BLE001 - a damaged cache file is simply rebuilt
            pass
    import wan_text
    data = wan_text.encode(prompt, model_path(*TEXT), model_path("wan2.2-text-tokenizer", "tokenizer.json"), on_layer)
    np.save(path + ".tmp.npy", data)
    os.replace(path + ".tmp.npy", path)
    for old in sorted(glob.glob(os.path.join(CACHE, "*.npy")), key=os.path.getmtime)[:-200]:
        os.remove(old)
    return data, False


def _fit(image, width, height):
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(image).convert("RGB")
    return np.asarray(ImageOps.fit(im, (width, height), Image.LANCZOS, centering=(0.5, 0.4)))


def _steady(latent, reference, amount):
    """Pull each channel's average and spread towards the given first frame. The three-pass model tends to drift to
    stronger contrast and colour than the photo it started from; this keeps the clip looking like the photo."""
    rm, rs = reference.mean((1, 2, 3), keepdims=True), reference.std((1, 2, 3), keepdims=True)
    cm, cs = latent.mean((2, 3), keepdims=True), latent.std((2, 3), keepdims=True)
    return (1 - amount) * latent + amount * ((latent - cm) / np.maximum(cs, 1e-4) * rs + rm)


def _mixed(x):
    """Every colour with its products, so that dark and light, blue and orange can change in different ways."""
    r, g, b = x[..., 0], x[..., 1], x[..., 2]
    return np.stack([np.ones_like(r), r, g, b, r * r, g * g, b * b, r * g, g * b, r * b], -1)


def match_colour(frames, reference, learn=12):
    """Undo the change of colours that the three-pass model makes in the first moments of a clip that starts from a picture
    (cold grey turns warm, for example), which looks like a flash. Every spot of the first frames is looked up in the
    picture. That shows what became of each colour, and it is undone in the whole clip."""
    import cv2
    h, w = reference.shape[0] // 2, reference.shape[1] // 2
    small = lambda f: cv2.GaussianBlur(cv2.resize(f, (w, h), interpolation=cv2.INTER_AREA), (0, 0), 2)
    grey = lambda f: cv2.cvtColor(f, cv2.COLOR_RGB2GRAY)
    ref, flow = small(reference), cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    at = np.stack(np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32)), -1)
    same, learned, out = np.eye(10, 3, -1), [], []
    for i, f in enumerate(frames):
        if i <= learn:
            now = small(f)
            there = at + flow.calc(grey(now), grey(ref), None)
            want = cv2.remap(ref, there, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)[::3, ::3].reshape(-1, 3) / 255.0
            have = _mixed(now[::3, ::3].reshape(-1, 3) / 255.0)
            inside = ((there >= 0) & (there <= (w - 1, h - 1))).all(-1)[::3, ::3].ravel()
            keep = inside
            for _ in range(4):  # spots that cannot be found again do not fit and are left out
                a = have[keep]
                m = same + np.linalg.solve(a.T @ a + 0.002 * len(a) * np.eye(10), a.T @ (want[keep] - a @ same))
                off = np.abs(have @ m - want).max(1)
                keep = inside & (off < max(0.02, 2 * np.median(off[inside])))
            learned.append(m)
        m = learned[i] if i < 8 else np.mean(learned[8:i + 1], 0)
        out.append((np.clip(_mixed(f.astype(np.float32) / 255.0) @ m.astype(np.float32), 0, 1) * 255.0 + 0.5).astype(np.uint8))
    return out


def _clock(seconds):
    s = int(max(0, seconds))
    return f"{s // 60} min {s % 60:02d} s" if s >= 60 else f"{s} s"


def generate(p, progress):
    """params: prompt, out, width, height (multiples of 32), frames (4n+1 per part), parts, seed, fps, image (first frame), workdir."""
    import torch
    torch.set_num_threads(common.threads())
    width, height, frames = int(p["width"]), int(p["height"]), int(p["frames"])
    parts = max(1, int(p.get("parts", 1)))
    seed, fps = int(p.get("seed", 1)), float(p.get("fps", 24))
    prompt = " ".join(str(p["prompt"]).split())
    if width % 32 or height % 32 or not 128 <= width <= 1280 or not 128 <= height <= 1280:
        raise ValueError("Width and height must be multiples of 32 between 128 and 1280.")
    if (frames - 1) % 4 or not 1 <= frames <= 121:
        raise ValueError("The number of frames must be 4n+1 and at most 121.")
    if len(prompt) < 3:
        raise ValueError("Describe the video first.")
    t0 = time.time()
    steps = len(SIGMAS) - 1
    first = None
    if p.get("image"):
        from PIL import Image
        first = _fit(Image.open(p["image"]), width, height)
    key = _digest(MODEL, prompt, width, height, frames, seed, first.tobytes() if first is not None else "text")
    work = p.get("workdir") or os.path.join(HOME, "cache", "video")
    os.makedirs(work, exist_ok=True)
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)

    # progress: 6 % text, 88 % drawing, 6 % decoding and encoding
    progress(0.5, "Reading the prompt")
    text, cached = embed(prompt, lambda i, n: progress(0.5 + 5.5 * i / n, f"Understanding the prompt ({i}/{n})"))
    common.release_memory()
    grid = ((frames - 1) // 4 + 1, height // 32, width // 32)
    shape = (48, grid[0], 2 * grid[1], 2 * grid[2])
    total_blocks = parts * steps * 30
    done_blocks = 0
    timing = {"t": 0.0, "n": 0}
    pictures = []
    resumed = 0
    model = None
    for part in range(parts):
        given = first if part == 0 else pictures[-1]
        ckpt = os.path.join(work, f"{key}-{part}.npz")
        x, start = None, 0
        if os.path.exists(ckpt):
            try:
                with np.load(ckpt) as z:
                    x, start = z["x"], int(z["step"])
                if x.shape != shape:
                    x, start = None, 0
            except Exception:  # noqa: BLE001 - unreadable checkpoint: start this part again
                x, start = None, 0
        resumed += start
        done_blocks += start * 30
        if start < steps:
            z0 = None
            if given is not None:
                progress(6 + 88 * done_blocks / total_blocks, "Studying the first frame")
                import wan_vae
                z0 = wan_vae.encode_image(model_path("wan2.2-vae", "Wan2.2_VAE.safetensors"), given)
                common.release_memory()
            check_cancel()
            if model is None:
                from wan_dit import VideoTransformer
                model = VideoTransformer(model_path(MODEL, GGUF), device=os.environ.get("STUDIO_OPENVINO_DEVICE", "CPU"))
            model.prepare(*grid, text, z0 is not None)
            noise = lambda step: np.random.default_rng([seed, part, step]).standard_normal(shape, dtype=np.float32)
            if x is None:
                x = noise(0)
            for s in range(start, steps):
                if z0 is not None:
                    x[:, :1] = z0
                last = {"t": time.time()}

                def tick(i, n, s=s, last=last, part=part):
                    nonlocal done_blocks
                    now = time.time()
                    timing["t"] += now - last["t"]
                    timing["n"] += 1
                    last["t"] = now
                    done_blocks += 1
                    left = (total_blocks - done_blocks) * timing["t"] / timing["n"]
                    where = f"part {part + 1} of {parts}, " if parts > 1 else ""
                    progress(6 + 88 * done_blocks / total_blocks, f"Drawing the motion: {where}pass {s + 1} of {steps}, about {_clock(left)} left")

                v = model.velocity(x, SIGMAS[s] * 1000, tick)
                clean = x - SIGMAS[s] * v
                if z0 is not None:
                    clean[:, 1:] = _steady(clean[:, 1:], z0, 0.45 if s == steps - 1 else 0.25)
                x = clean if SIGMAS[s + 1] == 0 else (1 - SIGMAS[s + 1]) * clean + SIGMAS[s + 1] * noise(s + 1)
                _save(ckpt, x=x, step=s + 1)
            if z0 is not None:
                x[:, :1] = z0
        # latents -> pictures
        from wan_vae import FrameDecoder
        decoder = FrameDecoder(model_path("taew2.2", "taew2_2.safetensors"))
        made = []
        for i in range(grid[0]):
            check_cancel()
            made += decoder.step(x[:, i:i + 1])
            if part == parts - 1:
                progress(94 + 4 * (i + 1) / grid[0], "Turning the result into frames")
        if given is not None:
            made = match_colour(made, given)
        pictures += made if part == 0 else made[1:]  # a later part starts on the frame the previous one ended with
        del decoder
        common.release_memory()
    del model
    info = write_clip(pictures, p["out"], fps, p.get("poster"))
    progress(99, "Clip saved")
    for part in range(parts):
        try:
            os.remove(os.path.join(work, f"{key}-{part}.npz"))
        except OSError:
            pass
    per_block = timing["t"] / timing["n"] if timing["n"] else None
    return {"path": p["out"], "width": width, "height": height, "fps": fps, "frames": len(pictures), "seconds": round(len(pictures) / fps, 3), "seed": seed,
            "mode": "image-to-video" if first is not None else "text-to-video", "model": MODEL, "tokens": int(np.prod(grid)), "secondsPerBlock": round(per_block, 3) if per_block else None,
            "elapsed": round(time.time() - t0, 1), "resumedPasses": resumed, "promptCached": cached, **info}


def write_clip(frames, out, fps, poster=None):
    from PIL import Image
    h, w = frames[0].shape[:2]
    with Writer(out, w, h, fps) as writer:
        for f in frames:
            check_cancel()
            writer.write(f)
    if poster:
        Image.fromarray(frames[len(frames) // 3]).save(poster, quality=88)
    return movement(frames)


def movement(frames):
    """How much the picture really changes, after removing what a pan, zoom or rotation of a still could explain."""
    import cv2
    if len(frames) < 2:
        return {"motion": 0.0, "motionBeyondCamera": 0.0}
    pick = [frames[i] for i in np.linspace(0, len(frames) - 1, min(7, len(frames))).astype(int)]
    small = [cv2.cvtColor(cv2.resize(f, (240, max(1, round(240 * f.shape[0] / f.shape[1]))), interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY) for f in pick]
    raw, rest = [], []
    for a, b in zip(small, small[1:]):
        raw.append(np.abs(a.astype(np.float32) - b).mean())
        pts = cv2.goodFeaturesToTrack(a, 300, 0.01, 6)
        warped, mask = a, np.ones_like(a, bool)
        if pts is not None and len(pts) >= 8:
            nxt, ok, _ = cv2.calcOpticalFlowPyrLK(a, b, pts, None)
            good = ok.ravel() == 1
            if good.sum() >= 8:
                m, _ = cv2.estimateAffinePartial2D(pts[good], nxt[good], ransacReprojThreshold=2.0)
                if m is not None:
                    warped = cv2.warpAffine(a, m, (a.shape[1], a.shape[0]))
                    mask = cv2.warpAffine(np.ones_like(a), m, (a.shape[1], a.shape[0])) > 0
        rest.append(np.abs(warped.astype(np.float32) - b)[mask].mean() if mask.any() else 0.0)
    return {"motion": round(float(np.mean(raw)), 2), "motionBeyondCamera": round(float(np.mean(rest)), 2)}


def measure(p, progress):
    """Movement of an existing clip (used by the quality check and for uploaded clips)."""
    from framepipe import probe, read_frames
    w, h, fps, seconds = probe(p["path"])
    th = max(2, round(240 * h / w / 2) * 2)
    frames = list(read_frames(p["path"], 240, th, fps=6, crop=False))
    return {"width": w, "height": h, "fps": fps, "seconds": seconds, **movement(frames)}


def info(_p, _progress):
    """Which OpenVINO devices exist here (CPU always; Intel GPUs when a driver is installed)."""
    import openvino as ov
    core = ov.Core()
    return {"openvino": ov.__version__, "devices": json.loads(json.dumps({d: str(core.get_property(d, "FULL_DEVICE_NAME")) for d in core.available_devices}))}
