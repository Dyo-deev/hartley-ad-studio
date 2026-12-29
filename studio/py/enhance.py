"""Finishing for generated clips: smooth in-between frames (RIFE) and AI upscaling (Real-ESRGAN), on the CPU.

A clip leaves the video model at 24 fps and a modest size. This turns it into the 1080x1920, 30 fps clip the editor
uses, optionally slowed down a little so that it covers the whole scene without freezing or stuttering."""
import os
import time

import numpy as np

import common
from common import check_cancel, model_path
from framepipe import Writer, probe, read_frames

_nets = {}


def unload():
    _nets.clear()


def _core():
    import openvino as ov
    return ov.Core()


class Interpolator:
    """RIFE 4.25 lite (MIT, (c) hzwer): the frame at any moment between two frames."""

    def __init__(self, width, height):
        self.w, self.h = width, height
        self.pw, self.ph = (width + 63) // 64 * 64, (height + 63) // 64 * 64
        core = _core()
        model = core.read_model(model_path("rife-4.25-lite", "rife_v425lite.onnx"))
        model.reshape({"img0": [1, 3, self.ph, self.pw], "img1": [1, 3, self.ph, self.pw], "timestep": [1, 1, 1, 1]})
        self.net = core.compile_model(model, "CPU", common.openvino_config()).create_infer_request()

    def _pad(self, f):
        x = np.pad(f, ((0, self.ph - self.h), (0, self.pw - self.w), (0, 0)), mode="edge")
        return (x.transpose(2, 0, 1)[None].astype(np.float32) / 255.0)

    def between(self, a, b, t):
        out = self.net.infer({"img0": self._pad(a), "img1": self._pad(b), "timestep": np.full((1, 1, 1, 1), t, np.float32)})
        y = next(iter(out.values()))[0, :, :self.h, :self.w].transpose(1, 2, 0)
        return (np.clip(y, 0, 1) * 255.0 + 0.5).astype(np.uint8)


class Upscaler:
    """realesr-general-x4v3 (Real-ESRGAN, BSD-3, (c) Xintao Wang): sharpens and enlarges."""

    def __init__(self, width, height):
        import torch
        import openvino as ov
        from openvino import opset13 as op
        w = torch.load(model_path("realesrgan-general-x4v3", "realesr-general-x4v3.pth"), map_location="cpu", weights_only=True)["params"]
        const = lambda k, shape=None: op.constant(np.ascontiguousarray(w[k].float().numpy().reshape(shape) if shape else w[k].float().numpy()))
        x = op.parameter([1, 3, height, width], np.float32, "x")
        y = x
        count = max(int(k.split(".")[1]) for k in w)
        for i in range(0, count + 1, 2):  # body: conv, prelu, conv, prelu, ..., conv
            y = op.add(op.convolution(y, const(f"body.{i}.weight"), [1, 1], [1, 1], [1, 1], [1, 1]), const(f"body.{i}.bias", (1, -1, 1, 1)))
            if f"body.{i + 1}.weight" in w:
                y = op.prelu(y, const(f"body.{i + 1}.weight"))
        y = op.depth_to_space(y, "depth_first", 4)
        big = op.interpolate(x, op.constant(np.array([height * 4, width * 4], np.int64)), "nearest", "sizes", axes=op.constant(np.array([2, 3], np.int64)), coordinate_transformation_mode="asymmetric", nearest_mode="floor")
        self.net = _core().compile_model(ov.Model([op.add(y, big)], [x]), "CPU", common.openvino_config()).create_infer_request()

    def __call__(self, frame, size):
        import cv2
        x = np.ascontiguousarray(frame.transpose(2, 0, 1)[None]).astype(np.float32) / 255.0
        y = next(iter(self.net.infer([x]).values()))[0].transpose(1, 2, 0)
        return (np.clip(cv2.resize(y, size, interpolation=cv2.INTER_AREA), 0, 1) * 255.0 + 0.5).astype(np.uint8)


def _net(kind, make, *key):
    if (kind, *key) not in _nets:
        for k in [k for k in _nets if k[0] == kind]:
            del _nets[k]
        _nets[(kind, *key)] = make()
    return _nets[(kind, *key)]


class _Pair:
    """Walks through a clip holding only two neighbouring frames, so the length of a clip never costs memory."""

    def __init__(self, frames):
        self.frames, self.index = iter(frames), 0
        self.now = next(self.frames, None)
        self.next = next(self.frames, None)

    def go(self, index):
        while self.index < index and self.next is not None:
            self.now, self.next = self.next, next(self.frames, None)
            self.index += 1
        return self.now, self.next


def finish(p, progress):
    """params: path, out, width, height, fps, seconds (target length, optional), slowest (0.6..1), smooth, upscale, start.

    If the clip is shorter than the target it is slowed down (never below `slowest`), using generated in-between frames."""
    import cv2
    t0 = time.time()
    sw, sh, sfps, sdur = probe(p["path"])
    out_w, out_h, fps = int(p.get("width", 1080)), int(p.get("height", 1920)), float(p.get("fps", 30))
    start = max(0.0, float(p.get("start", 0)))
    source = read_frames(p["path"], sw // 2 * 2, sh // 2 * 2, start=start)
    pair = _Pair(source)
    if pair.now is None:
        raise ValueError("The clip has no readable frames.")
    h, w = pair.now.shape[:2]
    have = max(0.0, sdur - start - 1 / sfps) if pair.next is not None else 0.0
    want = float(p.get("seconds") or have)
    slowest = min(1.0, max(0.4, float(p.get("slowest", 0.65))))
    speed = 1.0 if have >= want or have == 0 else max(slowest, have / want)
    length = min(want, have / speed) if have else want
    count = max(1, int(round(length * fps)))
    smooth, upscale = bool(p.get("smooth", True)), bool(p.get("upscale", False))
    inter = _net("rife", lambda: Interpolator(w, h), w, h) if smooth and have > 0 else None
    up = _net("esrgan", lambda: Upscaler(w, h), w, h) if upscale and (w < out_w or h < out_h) else None
    scale = max(out_w / w, out_h / h)
    rw, rh = int(round(w * scale)), int(round(h * scale))
    x0, y0 = (rw - out_w) // 2, (rh - out_h) // 2
    made = 0
    with Writer(p["out"], out_w, out_h, fps, crf=14) as writer:
        for i in range(count):
            check_cancel()
            pos = i / fps * speed * sfps
            t = pos - int(pos)
            now, after = pair.go(int(pos))
            if t < 0.02 or after is None or pair.index < int(pos):
                f = now
            elif t > 0.98:
                f = after
            elif inter is not None:
                f = inter.between(now, after, t)
                made += 1
            else:
                f = after if t >= 0.5 else now
            f = up(f, (rw, rh)) if up else cv2.resize(f, (rw, rh), interpolation=cv2.INTER_LANCZOS4)
            writer.write(f[y0:y0 + out_h, x0:x0 + out_w])
            if i % 2 == 0:
                left = (time.time() - t0) / (i + 1) * (count - i - 1)
                progress(100 * (i + 1) / count, f"Finishing the clip: frame {i + 1} of {count}" + (f", about {int(left)} s left" if left > 5 else ""))
    source.close()
    return {"path": p["out"], "width": out_w, "height": out_h, "fps": fps, "frames": count, "seconds": round(count / fps, 3), "speed": round(speed, 3), "newFrames": made,
            "upscaled": up is not None, "smoothed": inter is not None, "elapsed": round(time.time() - t0, 1), "covers": length >= want - 0.05}
