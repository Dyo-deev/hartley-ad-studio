"""Lip-sync: the mouth of a person in a clip follows a voice recording.

MuseTalk 1.5 draws, for every frame with speech, how the lower half of the face would look. Such a drawing is soft and has
no beard, so it is only used to see how the mouth moves: the picture of the clip itself is bent to that shape. Skin, beard
and wrinkles stay the real ones; only the inside of an open mouth is taken from the drawing."""
import glob
import hashlib
import json
import os
import time
import zipfile

import numpy as np

import common
from common import HOME, check_cancel, model_path
from framepipe import Writer, probe, read_frames

# Points of the MediaPipe face map: the outline from one ear around the chin to the other ear.
JAW = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454]
LIPS_OUT = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
LIPS_IN = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
LIP_PAIRS = [(13, 14), (82, 87), (312, 317), (81, 178), (311, 402), (80, 88), (310, 318), (191, 95), (415, 324)]  # upper, lower
BRIDGE, TIP, NOSE, CHIN, LIP_UP, LIP_LOW, EYE_R, EYE_L = 168, 4, 2, 152, 13, 14, 33, 263
FOLLOW_HEIGHT = 960  # faces are followed on a smaller copy of the picture
RAMP = 4  # frames over which the new mouth fades in and out

_nets = {}


def unload():
    _nets.clear()


def _net(name, make):
    if name not in _nets:
        _nets[name] = make()
    return _nets[name]


class FaceFinder:
    """478 points on a face (MediaPipe Face Landmarker, Apache-2.0). Starts from a detected face, then follows it."""

    def __init__(self, who="largest"):
        import openvino as ov
        self.who = who  # with several people: the largest face, or the one on the left or right of the picture
        path = os.path.join(HOME, "cache", "face_landmarks_detector.tflite")
        if not os.path.exists(path):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with zipfile.ZipFile(model_path("mediapipe-face-landmarker", "face_landmarker.task")) as z:
                with open(path + ".tmp", "wb") as f:
                    f.write(z.read("face_landmarks_detector.tflite"))
            os.replace(path + ".tmp", path)
        core = ov.Core()
        model = core.read_model(path)
        model.reshape([1, 256, 256, 3])
        self.net = core.compile_model(model, "CPU", common.openvino_config()).create_infer_request()
        self.area = None
        self.last = None  # where the face was seen last, to find the same person again

    def _look(self, img, area):
        import cv2
        cx, cy, size, angle = area
        c, s = np.cos(angle) * size / 256, np.sin(angle) * size / 256
        m = np.array([[c, -s, cx - 128 * c + 128 * s], [s, c, cy - 128 * s - 128 * c]], np.float32)
        crop = cv2.warpAffine(img, m, (256, 256), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        out = self.net.infer([crop[None].astype(np.float32) / 255.0])
        values = list(out.values())
        uv = next(v for v in values if v.size == 1434).reshape(478, 3)[:, :2]
        sure = float(values[1].ravel()[0])
        return uv @ m[:, :2].T + m[:, 2], sure

    @staticmethod
    def _around(pts):
        lo, hi = pts.min(0), pts.max(0)
        d = pts[EYE_L] - pts[EYE_R]
        return ((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, float(max(hi - lo)) * 1.5, float(np.arctan2(d[1], d[0])))

    def _detect(self, img, near):
        import faces
        found = faces._detect(img[:, :, ::-1].copy())
        if not found:
            return None
        middle = lambda f: (f[0] + f[2] / 2, f[1] + f[3] / 2)
        if near is not None:
            away = lambda f: np.hypot(middle(f)[0] - near[0], middle(f)[1] - near[1])
            found = sorted((f for f in found if away(f) < 1.5 * near[2]), key=away)  # further away it is somebody else
            if not found:
                return None
        elif self.who != "largest":  # people far in the background do not count
            big = max(f[2] * f[3] for f in found)
            found = sorted((f for f in found if f[2] * f[3] > 0.2 * big), key=lambda f: middle(f)[0], reverse=self.who == "right")
        f = found[0]
        return (f[0] + f[2] / 2, f[1] + f[3] / 2, max(f[2], f[3]) * 1.5, float(np.arctan2(f[7] - f[5], f[6] - f[4])))

    def __call__(self, img):
        """RGB picture -> 478 points in pixels, or None."""
        near = self.last
        if self.area is not None:
            pts, sure = self._look(img, self.area)
            if sure > 0.6:
                self.area = self._around(pts)
                self.last = self.area[:3]
                return pts
        area = self._detect(img, near)
        self.area = None
        if area is None:
            return None
        for _ in range(2):  # the second look is centred better
            pts, sure = self._look(img, area)
            area = self._around(pts)
        if sure < 0.5:
            return None
        self.area, self.last = area, area[:3]
        return pts


def follow(path, progress=None, who="largest"):
    """Points of the chosen face in every frame, in the size of the clip. Frames without a face are None."""
    w, h, fps, seconds = probe(path)
    fh = min(h, FOLLOW_HEIGHT) // 2 * 2
    fw = max(2, round(w * fh / h / 2) * 2)
    finder, out = FaceFinder(who), []
    total = max(1, round(seconds * fps))
    scale = np.array([w / fw, h / fh], np.float32)
    for i, frame in enumerate(read_frames(path, fw, fh, crop=False)):
        check_cancel()
        pts = finder(frame)
        out.append(None if pts is None else pts * scale)
        if progress and i % 10 == 0:
            progress(min(1.0, i / total))
    return out, w, h, fps


def _steady(points):
    """Smooth the points over neighbouring frames, so the redrawn area does not tremble."""
    weights = {-2: 0.06, -1: 0.24, 0: 0.4, 1: 0.24, 2: 0.06}
    out = []
    for i, p in enumerate(points):
        if p is None:
            out.append(None)
            continue
        total, acc = 0.0, 0.0
        for d, k in weights.items():
            if 0 <= i + d < len(points) and points[i + d] is not None and np.abs(points[i + d] - p).max() < 0.25 * np.ptp(p[:, 1]):
                acc, total = acc + k * points[i + d], total + k
        out.append(acc / total)
    return out


def _box(pts, w, h):
    """The area the network was trained on: the middle of the box lies on the lower bridge of the nose, its end below the chin."""
    outline = pts[JAW]
    low = max(outline[:, 1].max(), pts[CHIN][1])
    middle = pts[BRIDGE][1] + (pts[TIP][1] - pts[BRIDGE][1]) * 2 / 3
    top = middle - (low - middle)
    x0, x1 = pts[:, 0].min(), pts[:, 0].max()
    low += 0.04 * (low - top)
    x0, y0, x1, y1 = (int(round(float(v))) for v in (x0, top, x1, low))
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    return None if x1 - x0 < 24 or y1 - y0 < 24 else (x0, y0, x1, y1)


def _match(new, old, state):
    """The upper half was not changed by the network, so any difference there is a colour error: remove it."""
    h, w = old.shape[:2]
    area = (slice(int(0.12 * h), int(0.46 * h)), slice(int(0.2 * w), int(0.8 * w)))
    a, b = new[area].reshape(-1, 3), old[area].reshape(-1, 3)
    gain = np.clip(b.std(0) / np.maximum(a.std(0), 1e-3), 0.85, 1.18)
    now = np.stack([gain, b.mean(0) - a.mean(0) * gain])
    state["fix"] = now if state.get("fix") is None else 0.7 * state["fix"] + 0.3 * now
    return new * state["fix"][0] + state["fix"][1]


def _step(a, b, x):
    """0 below a, 1 above b, a soft step between them."""
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _mouth(frame, drawn, box, pts, finder):
    """Where the points of the face are in the frame, and where they would be with the drawn mouth [2, 478, 2]. Both are
    read in the same way, so the errors of the face map cancel out. None if the drawing shows no face."""
    import cv2
    x0, y0, x1, y1 = box
    area = finder._around(pts)
    changed = frame.copy()
    big = cv2.resize(drawn, (x1 - x0, y1 - y0), interpolation=cv2.INTER_LINEAR)
    half = (y1 - y0) // 2
    changed[y0 + half:y1, x0:x1] = big[half:]
    (a, _), (b, sure) = finder._look(frame, area), finder._look(changed, area)
    return np.stack([a, b]) if sure > 0.5 else None


def _small(frame, box):
    """The face as the network gets it."""
    import cv2
    x0, y0, x1, y1 = box
    return cv2.resize(frame[y0:y1, x0:x1], (256, 256), interpolation=cv2.INTER_AREA if y1 - y0 > 256 else cv2.INTER_LANCZOS4)


def _calm(seen, turn):
    """How far every point moves, evened out a little over neighbouring frames of the same speaker."""
    out = {}
    for i in seen:
        near = [(k, seen[i + d]) for d, k in ((-1, 0.15), (0, 0.7), (1, 0.15)) if i + d in seen and turn[i + d] == turn[i]]
        out[i] = sum(k * (b - a) for k, (a, b) in near) / sum(k for k, _ in near)
    return out


def _runs(seen, turn):
    """The first and last frame of the unbroken stretch every frame belongs to, so that the mouth can start and end softly."""
    out, run = {}, []
    for i in [*sorted(seen), None]:
        if run and (i != run[-1] + 1 or turn[i] != turn[run[0]]) if i is not None else run:
            out.update({k: (run[0], run[-1]) for k in run})
            run = []
        run.append(i)
    return out


def _depth(mouth, drawn, lips):
    """The soft drawing shows the inside of a mouth as an even brown. Make its dark parts dark again, compared with the skin
    around the lips (`lips`: their outline on the drawing); teeth stay as they are."""
    grey = np.array([0.299, 0.587, 0.114], np.float32)
    middle = lips.mean(0)
    x, y = np.clip((middle + (lips - middle) * 1.45).round().astype(int), 0, 255).T
    skin = max(20.0, float(np.median(drawn[y, x] @ grey)))
    return mouth * (0.3 + 0.7 * _step(0.2, 0.85, mouth @ grey / skin))[..., None]


def _spread(at, moves, grid):
    """Offsets known at some points -> smooth offsets at the points of a grid (radial basis functions)."""
    n = len(at)
    away = lambda p: -np.sqrt(np.maximum((p ** 2).sum(1)[:, None] + (at ** 2).sum(1)[None] - 2 * p @ at.T, 0))
    m = np.ones((n + 1, n + 1))
    m[:n, :n], m[n, n] = away(at) + 0.002 * np.eye(n), 0
    c = np.linalg.solve(m, np.concatenate([moves, np.zeros((1, moves.shape[1]))])).astype(np.float32)
    at = at.astype(np.float32)
    return away(grid.astype(np.float32)) @ c[:n] + c[n]


def _bend(frame, drawn, box, pts, seen, moved, fade):
    """The frame with its mouth bent to the drawn shape. `seen`: the points on the drawing, `moved`: how far each point has
    to move, `fade`: 0 to 1, how much of it."""
    import cv2
    fh, fw = frame.shape[:2]
    pts = pts.astype(np.float64)
    size = pts[JAW][:, 1].max() - pts[BRIDGE][1]
    up = (pts[BRIDGE] - pts[CHIN]) / np.linalg.norm(pts[BRIDGE] - pts[CHIN])
    above = (pts - pts[NOSE]) @ up / size  # height over the base of the nose, which does not move
    new = pts + moved * (_step(-0.02, 0.10, -above) * fade)[:, None]
    for a, b in LIP_PAIRS:  # lips can touch, but not cross
        gap = 0.0015 * size - (new[a] - new[b]) @ up
        if gap > 0:
            new[a] += up * gap / 2
            new[b] -= up * gap / 2
    x0, x1 = max(0, int(pts[:, 0].min() - 0.25 * size)), min(fw, int(pts[:, 0].max() + 0.25 * size))
    y0, y1 = max(0, int(pts[BRIDGE][1])), min(fh, int(pts[CHIN][1] + 0.55 * size))
    use = above < 0.25
    rim = np.array([(x, y) for x in np.linspace(x0, x1, 7) for y in (y0, y1)] + [(x, y) for y in np.linspace(y0, y1, 7)[1:-1] for x in (x0, x1)])
    at = np.concatenate([new[use], rim])
    moves = np.concatenate([np.concatenate([pts - new, seen - new], 1)[use], np.zeros((len(rim), 4))])

    def field(x0, y0, x1, y1, step):
        """Where every pixel of this area comes from: in the frame (first two) and in the drawing (last two)."""
        gx, gy = np.arange(x0, x1 + step, step), np.arange(y0, y1 + step, step)
        grid = np.stack(np.meshgrid(gx, gy), -1).reshape(-1, 2)
        f = _spread((at - (x0, y0)) / size, moves, (grid - (x0, y0)) / size).reshape(len(gy), len(gx), 4).astype(np.float32)
        m = np.array([[1 / step, 0, 0], [0, 1 / step, 0]], np.float32)
        return cv2.warpAffine(f, m, (x1 - x0, y1 - y0), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    f = field(x0, y0, x1, y1, max(4, round(size / 48)))
    lips = new[LIPS_OUT]  # around the lips the picture bends more sharply
    lx0, ly0 = np.maximum((x0, y0), (lips.min(0) - 0.06 * size).astype(int))
    lx1, ly1 = np.minimum((x1, y1), (lips.max(0) + 0.06 * size).astype(int))
    f[ly0 - y0:ly1 - y0, lx0 - x0:lx1 - x0] = field(lx0, ly0, lx1, ly1, max(2, round(size / 190)))
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    edge = np.minimum(_step(0, 0.12, np.minimum(xx - x0, x1 - xx) / size), _step(0, 0.10, np.minimum(yy - y0, y1 - yy) / size))
    out = cv2.remap(frame, (xx + f[..., 0] * edge).astype(np.float32), (yy + f[..., 1] * edge).astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

    inside = np.zeros((2 * (ly1 - ly0), 2 * (lx1 - lx0)), np.uint8)
    cv2.fillPoly(inside, [np.round((new[LIPS_IN] - (lx0, ly0)) * 2).astype(np.int32)], 255)
    k = max(3, int(0.012 * size) // 2 * 2 + 1)
    inside = cv2.GaussianBlur(cv2.resize(inside, (lx1 - lx0, ly1 - ly0), interpolation=cv2.INTER_AREA), (k, k), 0).astype(np.float32)[..., None] / 255.0 * fade
    lip = (slice(ly0 - y0, ly1 - y0), slice(lx0 - x0, lx1 - x0))
    scale = 256 / (box[2] - box[0]), 256 / (box[3] - box[1])
    sx, sy = (xx[lip] + f[lip][..., 2] - box[0]) * scale[0], (yy[lip] + f[lip][..., 3] - box[1]) * scale[1]
    mouth = cv2.remap(drawn, (sx - 0.5).astype(np.float32), (sy - 0.5).astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    mouth = _depth(mouth, drawn, (seen[LIPS_OUT] - box[:2]) * scale)
    out[lip] = np.clip(out[lip] + (mouth - out[lip]) * inside + 0.5, 0, 255).astype(np.uint8)
    done = frame.copy()
    done[y0:y1, x0:x1] = out
    return done


def _sound(path, rate=16000):
    """Mono sound at 16 kHz."""
    import soundfile as sf
    from math import gcd
    from scipy.signal import resample_poly
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    x = x.mean(1)
    if sr != rate:
        g = gcd(int(sr), rate)
        x = resample_poly(x, rate // g, int(sr) // g).astype(np.float32)
    return x


def _envelope(sound, fps, count):
    """Loudness of the sound at every frame, in dB."""
    edge = np.linspace(0, count / fps * 16000, count + 1).astype(int)
    pad = np.pad(sound, (0, max(0, edge[-1] - len(sound))))
    return np.array([20 * np.log10(np.sqrt(np.mean(pad[a:max(b, a + 1)] ** 2)) + 1e-5) for a, b in zip(edge, edge[1:])], np.float32)


def _drawn(p, count):
    """Finished faces are kept in a file while the work goes on, so it continues there after a stop or a restart."""
    stamp = lambda f: f"{f}:{os.path.getsize(f)}:{int(os.path.getmtime(f))}"
    key = hashlib.sha1("|".join(["2", stamp(p["path"]), stamp(p["voice"]), str(p.get("at", 0)), str(p.get("who")), str(count), *([json.dumps(p["turns"])] if p.get("turns") else [])]).encode()).hexdigest()[:16]
    folder = os.path.join(HOME, "cache")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"lips-{key}.npy")
    for old in glob.glob(os.path.join(folder, "lips-*.npy")):
        if old != path and time.time() - os.path.getmtime(old) > 3 * 86400:
            os.remove(old)
    if os.path.exists(path):
        return path, np.lib.format.open_memmap(path, mode="r+")
    return path, np.lib.format.open_memmap(path, mode="w+", dtype=np.uint8, shape=(count, 256, 256, 3))


def _opening(pts):
    """How far the lips are apart, compared with the size of the face."""
    return float(np.linalg.norm(pts[LIP_LOW] - pts[LIP_UP]) / max(1.0, pts[JAW][:, 1].max() - pts[BRIDGE][1]))


def _turns(p, first, last, fps):
    """Whose mouth moves from which frame to which: normally one person, from the first word to the last. In a dialogue
    (`turns`: start and end in the voice file, and the side of the speaker) one person after the other."""
    out = []
    for t in p.get("turns") or []:
        a = max(first, round((float(p.get("at", 0)) + t["start"] - 0.1) * fps))
        b = min(last, round((float(p.get("at", 0)) + t["end"] + 0.2) * fps))
        if out and out[-1][2] == t["who"] and a - out[-1][1] < 0.6 * fps:
            a = out.pop()[0]
        elif out and a <= out[-1][1]:
            a = out[-1][1] + 1
        if b > a:
            out.append((a, b, t["who"]))
    return out or [(first, last, p.get("who") or "largest")]


def _speakers(path, turns, progress=None, steady=True):
    """The face that belongs to every frame, and the turn it is part of: [points], {frame: (first, last, who)}."""
    sides = sorted({t[2] for t in turns})
    tracks = {}
    for k, who in enumerate(sides):
        points, w, h, fps = follow(path, progress and (lambda f, k=k: progress((k + f) / len(sides))), who)
        tracks[who] = _steady(points) if steady else points
    turn = {i: t for t in turns for i in range(t[0], min(t[1] + 1, len(points)))}
    return [tracks[turn[i][2]][i] if i in turn else None for i in range(len(points))], turn, w, h, fps


def sync(p, progress):
    """params: path (clip), voice (sound file), at (second at which the voice starts), out, who (whose mouth: 'largest',
    'left' or 'right'), turns (a dialogue, see _turns)."""
    import cv2
    import lipnet
    t0 = time.time()
    cv2.setNumThreads(common.threads())
    progress(1, "Listening to the voice")
    voice = _sound(p["voice"])
    w, h, fps, seconds = probe(p["path"])
    start = int(max(0.0, float(p.get("at", 0))) * 16000)
    track = np.zeros(int(seconds * 16000) + 1600, np.float32)
    piece = voice[:max(0, len(track) - start)]
    track[start:start + len(piece)] = piece
    count = max(1, round(seconds * fps))
    loud = _envelope(track, fps, count)
    speaking = np.flatnonzero(loud > max(-52.0, loud.max() - 38.0))
    if not len(speaking):
        raise ValueError("There is no voice in this scene to match the mouth to.")
    first, last = max(0, speaking[0] - round(0.2 * fps)), min(count - 1, speaking[-1] + round(0.3 * fps))
    encoder = lipnet.VoiceEncoder(model_path("musetalk-1.5", "whisper_encoder.safetensors"))
    said = encoder(track)
    del encoder
    said = np.concatenate([np.zeros((4, 5, 384), np.float32), said, np.zeros((12, 5, 384), np.float32)])

    progress(3, "Finding the face")
    points, turn, w, h, fps = _speakers(p["path"], _turns(p, first, last, fps), lambda f: progress(3 + 9 * f, "Following the face"))
    have = [i for i in turn if points[i] is not None]
    if len(have) < 0.5 * len(turn):
        raise ValueError("No clear face was found while the voice speaks. Lip-sync needs a face that looks towards the camera.")
    boxes = {i: b for i in have if (b := _box(points[i], w, h))}
    if not boxes:
        raise ValueError("The face is too small for lip-sync.")
    size = float(np.median([b[3] - b[1] for b in boxes.values()]))

    kept, drawn = _drawn(p, max(count, len(points)))
    before = sum(1 for i in boxes if drawn[i].any())
    if before < len(boxes):
        progress(13, "Loading the lip-sync network")
        net = _net("mouth", lambda: lipnet.MouthNet(model_path("musetalk-1.5", "unet.safetensors")))
        codec = _net("codec", lambda: lipnet.FaceCodec(model_path("taesd", "diffusion_pytorch_model.safetensors")))
        common.release_memory()
    finder, seen, made, t1 = FaceFinder(), {}, 0, time.time()
    todo = len(boxes) - before
    for i, frame in enumerate(read_frames(p["path"], w, h, crop=False)):
        check_cancel()
        if i > max(boxes):
            break
        if i not in boxes:
            continue
        if not drawn[i].any():
            whole = _small(frame, boxes[i]).astype(np.float32).transpose(2, 0, 1) / 127.5 - 1.0
            hidden = whole.copy()
            hidden[:, 128:] = -1.0
            z = codec.encode(np.stack([hidden, whole]))
            k = int(i * 50 / fps + 1e-6)
            z = net(z.reshape(1, 8, 32, 32), said[k:k + 10].reshape(1, 50, 384))
            drawn[i] = np.clip((codec.decode(z)[0].transpose(1, 2, 0) + 1.0) * 127.5 + 0.5, 1, 255).astype(np.uint8)
            made += 1
        both = _mouth(frame, drawn[i], boxes[i], points[i], finder)
        if both is not None:
            seen[i] = both
        left = (time.time() - t1) / max(1, made) * (todo - made)
        progress(15 + 65 * (before + made) / len(boxes), f"Listening and moving the mouth: frame {before + made} of {len(boxes)}" + (f", about {int(left)} s left" if left > 5 else ""))
    if len(seen) < 0.5 * len(turn):
        raise ValueError("The lip-sync model could not draw a mouth for this face. A clear face that looks towards the camera works best.")
    each = (time.time() - t1) / made if made else 0
    t2, moved, run, state = time.time(), _calm(seen, turn), _runs(seen, turn), {}
    with Writer(p["out"], w, h, fps, crf=14) as writer:
        for i, frame in enumerate(read_frames(p["path"], w, h, crop=False)):
            check_cancel()
            if i in seen:
                a, b = run[i]
                if i == a:
                    state.clear()
                picture = np.clip(_match(drawn[i].astype(np.float32), _small(frame, boxes[i]).astype(np.float32), state), 0, 255)
                frame = _bend(frame, picture, boxes[i], points[i], seen[i][1], moved[i], min(1.0, (i - a + 1) / RAMP, (b - i + 1) / RAMP))
                progress(80 + 19 * (i - first) / max(1, last - first), "Putting the mouth into the picture")
            writer.write(frame)
    each += (time.time() - t2) / len(seen)
    del drawn
    os.remove(kept)
    asked = {i: round(1000 * _opening(points[i] + moved[i])) for i in sorted(seen)}
    return {"path": p["out"], "frames": len(seen), "opening": {"first": min(asked), "values": [asked.get(i) for i in range(min(asked), max(asked) + 1)]}, "resumed": before, "seconds": round(count / fps, 3), "faceHeight": round(size), "perFrame": round(each, 2) if made else None, "elapsed": round(time.time() - t0, 1)}


def measure(p, progress=None):
    """Does the mouth in a finished clip move as the voice asks? `opening` is what `sync` returned: how far the mouth should
    be open in every frame. The mouth is measured again in the clip and compared, also with a delay of up to 0.4 seconds."""
    w, h, fps, seconds = probe(p["path"])
    first, asked = int(p["opening"]["first"]), p["opening"]["values"]
    points, turn = _speakers(p["path"], _turns(p, first, first + len(asked) - 1, fps), steady=False)[:2]
    seen = {i: _opening(q) for i, q in enumerate(points) if q is not None}
    want = {first + k: v / 1000 for k, v in enumerate(asked) if v is not None}
    scores = {}
    for d in range(-round(0.4 * fps), round(0.4 * fps) + 1):
        both = [(want[i], seen[i + d]) for i in want if i + d in seen]
        if len(both) >= max(8, 0.5 * len(want)):
            x, y = np.array(both).T
            scores[d] = float(np.corrcoef(x, y)[0, 1]) if x.std() > 1e-4 and y.std() > 1e-4 else 0.0
    if not scores:
        return {"match": None, "shift": None}
    best = max(scores, key=scores.get)
    return {"match": round(scores[best], 3), "shift": round(best / fps, 3)}
