"""Pictures: Realistic Vision V5.1 (CreativeML OpenRAIL-M) with LCM-LoRA, and IP-Adapter Plus Face (Apache-2.0) to keep a
learned face. The networks are in picturenet.py."""
import os
import time

import numpy as np

from common import check_cancel, model_path, release_memory, threads

NEGATIVE = ("cartoon, anime, 3d render, cgi, illustration, painting, sketch, text, watermark, logo, cropped face, out of frame, "
            "worst quality, low quality, blurry, jpeg artifacts, deformed, disfigured, bad anatomy, extra fingers, mutated hands, "
            "fused fingers, extra limbs, long neck, cloned face, plastic skin, uncanny")
READINGS = 2  # the text encoder reads 75 tokens at a time
WHOLE = 0.3  # with two people: how much the description of the whole picture counts next to that of the person in each half
APART = 2  # how many passes draw two people apart before they are put into one picture
FAINT = 0.25  # how much of their strength learned faces have in these passes; with all of it, every picture becomes a close-up
EVEN = 0.8  # how far both halves are brought to the same colour and light
GUIDED = 2  # the first passes decide what is in the picture and where; only they are also steered away from what must not appear
_loaded = {}


def _keep(name, key, make):
    """Networks stay in memory until another size is needed."""
    if _loaded.get(name, (None,))[0] != key:
        _loaded.pop(name, None)
        release_memory()
        _loaded[name] = (key, make())
    return _loaded[name][1]


def _tokenizer():
    def make():
        from transformers import CLIPTokenizer
        return CLIPTokenizer.from_pretrained(model_path("sd15-config", "tokenizer"))
    return _keep("tokenizer", 0, make)


def split_prompt(tokenizer, parts, limit=75, most=READINGS):
    """Longer descriptions are divided at commas into readings, most important parts first; the rest is left out."""
    def size(text):
        return len(tokenizer(text, truncation=False, verbose=False).input_ids) - 2
    out, said = [""], set()
    for clause in (c.strip() for part in parts for c in str(part or "").split(",")):
        if not clause or clause.lower() in said:
            continue
        said.add(clause.lower())
        while size(clause) > limit:
            clause = clause.rsplit(" ", 1)[0]
        trial = f"{out[-1]}, {clause}" if out[-1] else clause
        if size(trial) <= limit:
            out[-1] = trial
        elif len(out) < most:
            out.append(clause)
        else:
            break
    return out


def read(reader, tokenizer, parts):
    """What the picture network gets to know about a description."""
    texts = (split_prompt(tokenizer, parts) + [""] * READINGS)[:READINGS]
    return reader(tokenizer(texts, padding="max_length", max_length=77, truncation=True).input_ids)


def _face(path):
    """Tokens for the picture network from a learned face, and those of an empty picture for comparison."""
    import torch
    from picturenet import face_tokens
    d = torch.load(path, weights_only=True)
    return [face_tokens(d[k].numpy().reshape(257, 1280)) for k in ("pos", "neg")]


def _halves(width):
    """Where the left and the right person are: each has a half, and in the middle one passes into the other."""
    right = np.clip((np.linspace(0, 1, width) - 0.44) / 0.12, 0, 1).astype(np.float32)
    return 1 - right, right


def _faces(refs, strength, height, width):
    """Learned faces and their places: one person counts everywhere, of two people the first is on the left. None: not learned."""
    faces, blank = np.zeros((2, 16, 768), np.float32), np.zeros((2, 16, 768), np.float32)
    where = np.zeros((2, 1, height // 8, width // 8), np.float32)
    for i, path in enumerate(refs[:2]):
        if path:
            faces[i], blank[i] = _face(path)
            where[i] = strength * (1 if len(refs) == 1 else _halves(width // 8)[i])
    return faces, blank, where


def _texts(reader, tok, parts, people, height, width):
    """The description of the whole picture, and of two people one more each, which counts most in their own half."""
    texts, said = np.zeros((3, 77 * READINGS, 768), np.float32), np.zeros((3, 1, height // 8, width // 8), np.float32)
    texts[0], said[0] = read(reader, tok, parts)[0], 1
    if len(people) == 2:
        said[0] = WHOLE
        for i, half in enumerate(_halves(width // 8)):
            texts[i + 1], said[i + 1] = read(reader, tok, people[i])[0], (1 - WHOLE) * half
    return texts, said


def _apart(net, x, t, texts, faces, strengths, keep):
    """Left to itself, the model draws one person in the middle. So at first each of two people is drawn alone, in a view of the
    picture that is moved sideways until their half is in the middle; the halves of both views are then put together."""
    everywhere, nothing = np.ones((1, 1, *x.shape[2:]), np.float32), np.zeros((1, 1, *x.shape[2:]), np.float32)
    quarter, halves, views = x.shape[3] // 4, _halves(x.shape[3]), []
    for i in (0, 1):
        move = -quarter if i else quarter
        seen = net(np.roll(x, move, 3), t, texts[[i + 1, 0, 0]], np.concatenate([everywhere, nothing, nothing]), faces[[i, i]], np.concatenate([everywhere * strengths[i], nothing]))
        views.append((x - (1 - keep) ** 0.5 * np.roll(seen, -move, 3)) / keep ** 0.5)  # what the finished picture would look like
    # the same colour and light on both sides, or it looks like two pictures next to each other
    tones = [(v * h).mean((2, 3), keepdims=True) / h.mean() for v, h in zip(views, halves)]
    same = sum(tones) / 2
    clean = sum((v + EVEN * (same - tone)) * h for v, h, tone in zip(views, halves, tones))
    return ((x - keep ** 0.5 * clean) / (1 - keep) ** 0.5).astype(np.float32)


def generate(p, progress):
    """params: parts[] (pieces of the description, most important first) or prompt, people[] (for two people: the parts that
    describe the one on the left and the one on the right), against (what must not appear), width, height, steps, guidance,
    seed, out, refs[] (files from embed_reference, one place per person in the picture), ipScale."""
    from PIL import Image
    import picturenet
    t0 = time.time()
    width, height = (int(p.get(k, d)) // 8 * 8 for k, d in (("width", 512), ("height", 896)))
    guidance = float(p.get("guidance", 1.5))
    tok = _tokenizer()
    parts = p.get("parts") or [p["prompt"]]
    refs = [r if r and os.path.exists(r) else None for r in p.get("refs") or []]
    progress(1, "Reading the description")
    reader = picturenet.TextReader()
    people = p.get("people") or []
    together = len(people) == 2
    yes, said = _texts(reader, tok, parts, people, height, width)
    no, all_over = _texts(reader, tok, [p.get("against"), NEGATIVE], [], height, width)
    del reader
    faces, blank, where = _faces(refs, float(p.get("ipScale", 0.62)), height, width)
    check_cancel()
    progress(3, "Preparing the picture model")
    net = _keep("net", (height, width), lambda: picturenet.PictureNet(height, width, READINGS))
    random = np.random.default_rng(int(p.get("seed", 1)))
    steps = picturenet.Steps(int(p.get("steps", 5)))
    x = random.standard_normal((1, 4, height // 8, width // 8)).astype(np.float32)
    n = len(steps.at)
    for i, t in enumerate(steps.at):
        check_cancel()
        progress(10 + 75 * i / n, f"Drawing, pass {i + 1} of {n}")
        noise = _apart(net, x, int(t), yes, faces, FAINT * where.max((1, 2, 3)), steps.keep[t]) if together and i < APART else net(x, int(t), yes, said, faces, where)
        if guidance > 1 and i < GUIDED:
            other = net(x, int(t), no, all_over, blank, where)
            noise = other + guidance * (noise - other)
        x = steps.next(i, x, noise, random)
    check_cancel()
    progress(86, "Developing the picture")
    px = _keep("decoder", (height, width), lambda: picturenet.decoder(height, width)).decode(x)[0].transpose(1, 2, 0)
    img = Image.fromarray(((np.clip(px, -1, 1) + 1) * 127.5).round().astype(np.uint8))
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    img.save(p["out"])
    return {"path": p["out"], "prompt": ", ".join(split_prompt(tok, parts)), "seed": int(p.get("seed", 1)), "width": width, "height": height, "steps": n, "seconds": round(time.time() - t0, 1), "identityRefs": sum(map(bool, refs))}


def embed_reference(p, progress):
    """params: image, out. Cuts out the face and stores what CLIP ViT-H sees in it, for the IP-Adapter."""
    import torch
    from PIL import Image
    from transformers import CLIPImageProcessor, CLIPVisionModelWithProjection
    import faces
    unload()  # the image encoder is large
    src, crop = p["image"], p["out"] + ".face.png"
    r = faces.crop_face({"path": src, "out": crop, "margin": float(p.get("margin", 0.5))})
    progress(10, "Loading the image encoder")
    torch.set_num_threads(threads())
    enc = CLIPVisionModelWithProjection.from_pretrained(model_path("clip-vit-h-image-encoder", "models", "image_encoder"), torch_dtype=torch.float32).eval()
    px = CLIPImageProcessor()(Image.open(crop if r.get("found") else src).convert("RGB"), return_tensors="pt").pixel_values
    with torch.inference_mode():
        pos, neg = (enc(x, output_hidden_states=True).hidden_states[-2] for x in (px, torch.zeros_like(px)))
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    torch.save({"pos": pos[0].clone(), "neg": neg[0].clone()}, p["out"])
    del enc
    release_memory()
    return {"path": p["out"], "faceFound": bool(r.get("found")), "cropPath": crop if r.get("found") else None}


def unload():
    _loaded.clear()
    release_memory()
