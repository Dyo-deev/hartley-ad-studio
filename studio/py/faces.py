"""Face detection / identity comparison (OpenCV YuNet + SFace, Apache-2.0) and image quality metrics."""
import os

import numpy as np

from common import model_path

_det = None
_rec = None


def _models():
    global _det, _rec
    import cv2
    base = model_path("opencv-yunet-sface")
    if _det is None:
        _det = cv2.FaceDetectorYN.create(os.path.join(base, "face_detection_yunet_2023mar.onnx"), "", (320, 320), 0.6, 0.3, 5000)
    if _rec is None:
        _rec = cv2.FaceRecognizerSF.create(os.path.join(base, "face_recognition_sface_2021dec.onnx"), "")
    return _det, _rec


def _read(path):
    import cv2
    img = cv2.imread(path)
    if img is None:
        raise ValueError(f"Cannot read image {path}")
    return img


def _detect(img):
    det, _ = _models()
    h, w = img.shape[:2]
    scale = 1.0
    if max(h, w) > 1280:
        scale = 1280 / max(h, w)
    small = img if scale == 1.0 else __import__("cv2").resize(img, (int(w * scale), int(h * scale)))
    det.setInputSize((small.shape[1], small.shape[0]))
    _, faces = det.detect(small)
    if faces is None:
        return []
    faces = faces.copy()
    faces[:, :14] /= scale
    return sorted(faces, key=lambda f: -f[2] * f[3])


def sharpness(gray):
    import cv2
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def turned(f):
    """How far a face is turned away from the camera: 0 looks straight at it, 0.5 and more is a side view.
    (The nose sits between the eyes only as long as the face looks at us.)"""
    eyes = max(1e-6, float(((f[6] - f[4]) ** 2 + (f[7] - f[5]) ** 2) ** 0.5))
    across = ((f[6] - f[4]) / eyes, (f[7] - f[5]) / eyes)  # along the line of the eyes, so a tilted head does not count as turned
    middle = ((f[4] + f[6]) / 2, (f[5] + f[7]) / 2)
    return abs(float((f[8] - middle[0]) * across[0] + (f[9] - middle[1]) * across[1])) / eyes


def analyze(p, progress=None):
    """params: path. Returns faces (box, score, sharpness, place and turn), overall sharpness/exposure."""
    import cv2
    img = _read(p["path"])
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    faces = _detect(img)
    out_faces = []
    for f in faces[:6]:
        x, y, w, h = [int(v) for v in f[:4]]
        x, y = max(0, x), max(0, y)
        crop = gray[y:y + h, x:x + w]
        out_faces.append({"box": [x, y, w, h], "score": round(float(f[14]), 3), "sharpness": round(sharpness(crop), 1) if crop.size else 0,
                          "areaPct": round(100.0 * w * h / (img.shape[0] * img.shape[1]), 2),
                          "x": round(float(f[0] + f[2] / 2) / img.shape[1], 3), "turn": round(turned(f), 3)})
    hist = cv2.calcHist([gray], [0], None, [256], [0, 256]).ravel() / gray.size
    return {"width": img.shape[1], "height": img.shape[0], "faces": out_faces, "sharpness": round(sharpness(gray), 1),
            "meanLuma": round(float(gray.mean()), 1), "clippedBlackPct": round(float(hist[:6].sum() * 100), 2), "clippedWhitePct": round(float(hist[250:].sum() * 100), 2)}


def _embedding(img, face):
    _, rec = _models()
    aligned = rec.alignCrop(img, face)
    return rec.feature(aligned)


def compare(p, progress=None):
    """params: a, b (image paths). Cosine similarity of the largest face in each image (SFace: >= 0.363 is the same person)."""
    _, rec = _models()
    ia, ib = _read(p["a"]), _read(p["b"])
    fa, fb = _detect(ia), _detect(ib)
    if not fa or not fb:
        return {"similarity": None, "same": None, "reason": "no face found in " + ("first" if not fa else "second") + " image"}
    ea, eb = _embedding(ia, fa[0]), _embedding(ib, fb[0])
    s = float(rec.match(ea, eb, 0))  # cosine
    return {"similarity": round(s, 3), "same": s >= 0.363}


def crop_face(p, progress=None):
    """params: path, out, margin. Saves the largest face with context (for the identity adapter)."""
    import cv2
    img = _read(p["path"])
    faces = _detect(img)
    if not faces:
        return {"found": False}
    x, y, w, h = [float(v) for v in faces[0][:4]]
    m = float(p.get("margin", 0.55))
    cx, cy = x + w / 2, y + h / 2
    side = max(w, h) * (1 + m)
    x0, y0 = int(max(0, cx - side / 2)), int(max(0, cy - side / 2))
    x1, y1 = int(min(img.shape[1], cx + side / 2)), int(min(img.shape[0], cy + side / 2))
    cv2.imwrite(p["out"], img[y0:y1, x0:x1])
    return {"found": True, "box": [x0, y0, x1 - x0, y1 - y0]}


def unload():
    global _det, _rec
    _det = None
    _rec = None
