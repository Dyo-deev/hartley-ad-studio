"""Measures the value ranges that 8-bit arithmetic needs. Only for developers; the results are part of the project.

    python scripts/calibrate.py lips VOICE.wav PICTURE [PICTURE ...]    writes studio/py/lipnet-ranges.json
    python scripts/calibrate.py pictures [FACE.pt]                      writes studio/py/picturenet-ranges.json

The networks run in normal precision on very different inputs, and the smallest and largest input of every layer is noted.
Every PICTURE must show one clear face. FACE.pt is a learned face, made by the studio next to a character's picture.
KEEP=folder also stores the pictures that were drawn."""
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PY = os.path.join(HERE, "..", "studio", "py")
sys.path.insert(0, PY)
os.environ["STUDIO_FLOAT"] = "1"

import numpy as np  # noqa: E402

import graphs  # noqa: E402
from common import model_path  # noqa: E402

KEEP_FLOAT = ("conv_in", "conv_out", "quant_conv", "post_quant_conv", "encoder.layers.0", "encoder.layers.14", "decoder.layers.0", "decoder.layers.18")  # small layers next to the picture itself
MOTIFS = [  # description, and whether the learned face belongs in it
    ("RAW photo, close-up of an old man, 72 years old, grey beard, blue wool coat, harbour in fog, dawn, natural skin texture", 1),
    ("RAW photo, wide shot, snowy mountains above a green valley, small village, bright midday sun, blue sky, high detail", 0),
    ("RAW photo, medium shot of a young woman, 25 years old, red hair, laughing in a busy night market, neon light, rain", 1),
    ("RAW photo, a golden retriever runs through autumn leaves, low angle, backlight, high detail", 0),
    ("RAW photo, dark kitchen at night, a single candle on a wooden table, bread, smoke, deep shadows", 0),
    ("RAW photo, city street with tall glass buildings, yellow taxi, crowd, midday, white clouds, sharp", 0),
]


class Ranges(dict):
    def run(self, request, inputs, names):
        """Run a graph that also reports its ranges, note them, and return its result."""
        out = [np.array(v) for v in request.infer(inputs).values()]
        for i, k in enumerate(names):
            lo, hi = float(out[1 + 2 * i].ravel()[0]), float(out[2 + 2 * i].ravel()[0])
            a, b = self.get(k, (lo, hi))
            self[k] = (min(a, lo), max(b, hi))
        return out[0]

    def table(self):
        return {k: [round(a, 4), round(b, 4)] for k, (a, b) in self.items() if k not in KEEP_FLOAT and k.split(".")[-1] not in KEEP_FLOAT}


def store(name, **tables):
    with open(os.path.join(PY, name + "-ranges.json"), "w") as f:
        json.dump({k: v.table() for k, v in tables.items()}, f, separators=(",", ":"))
    print(" + ".join(str(len(v)) for v in tables.values()), "layers written")


def faces(paths):
    import cv2
    import lipsync
    finder = lipsync.FaceFinder()
    for path in paths:
        img = cv2.imread(path)[:, :, ::-1].copy()
        finder.area = None
        pts = finder(img)
        box = None if pts is None else lipsync._box(pts, img.shape[1], img.shape[0])
        if box is None:
            print("no clear face:", path)
            continue
        whole = lipsync._small(img, box).astype(np.float32).transpose(2, 0, 1) / 127.5 - 1.0
        hidden = whole.copy()
        hidden[:, 128:] = -1.0
        yield np.stack([hidden, whole])


def lips(voice, pictures):
    import lipnet
    import lipsync
    crops = list(faces(pictures))
    said = lipnet.VoiceEncoder(model_path("musetalk-1.5", "whisper_encoder.safetensors"))(lipsync._sound(voice))
    said = np.concatenate([np.zeros((4, 5, 384), np.float32), said, np.zeros((12, 5, 384), np.float32)])
    graphs.Graph.measure = True
    mouth, codec = Ranges(), Ranges()
    vae = lipnet.FaceCodec(model_path("taesd", "diffusion_pytorch_model.safetensors"))
    latents = [codec.run(vae.enc, [c], vae.enc_names) for c in crops]
    vae.enc = None
    net = lipnet.MouthNet(model_path("musetalk-1.5", "unet.safetensors"))
    done = []
    for i, k in enumerate(np.linspace(0, len(said) - 11, len(crops) * 2).astype(int)):
        done.append(mouth.run(net.net, [latents[i % len(crops)].reshape(1, 8, 32, 32), said[k:k + 10].reshape(1, 50, 384) + net.order], net.names))
        print("face", i % len(crops) + 1, "moment", int(k), flush=True)
    del net
    for z in done:
        codec.run(vae.dec, [z], vae.dec_names)
    store("lipnet", mouth=mouth, codec=codec)


def pictures(face_file=None):
    import image
    import picturenet
    height, width = 768, 448
    tok = image._tokenizer()
    reader = picturenet.TextReader()
    texts, (no, said) = [image._texts(reader, tok, [m], [], height, width)[0] for m, _ in MOTIFS], image._texts(reader, tok, [image.NEGATIVE], [], height, width)
    del reader
    refs = [face_file] if face_file else []
    faces, blank, where = image._faces(refs, 0.62, height, width)
    graphs.Graph.measure = True
    ranges, codec, done = Ranges(), Ranges(), []
    net = picturenet.PictureNet(height, width, image.READINGS)
    for k, (text, (_, person)) in enumerate(zip(texts, MOTIFS)):
        t0 = time.time()
        random, steps = np.random.default_rng(100 + k), picturenet.Steps(5)
        x = random.standard_normal((1, 4, height // 8, width // 8)).astype(np.float32)
        ask = lambda words, look, step: ranges.run(net.net, [x, net.step_embedding(int(step))[None], words, said, look, where * person], net.names)
        for i, t in enumerate(steps.at):
            noise = ask(text, faces, t)
            if i < image.GUIDED:
                other = ask(no, blank, t)
                noise = other + 1.5 * (noise - other)
            x = steps.next(i, x, noise, random)
        done.append(x)
        print(f"motif {k + 1} of {len(MOTIFS)}: {time.time() - t0:.0f} s", flush=True)
    del net
    dec = picturenet.decoder(height, width)
    for k, x in enumerate(done):
        px = codec.run(dec.dec, [x], dec.dec_names)
        if os.environ.get("KEEP"):
            from PIL import Image
            Image.fromarray(((np.clip(px[0].transpose(1, 2, 0), -1, 1) + 1) * 127.5).astype(np.uint8)).save(os.path.join(os.environ["KEEP"], f"motif-{k + 1}.png"))
    store("picturenet", net=ranges, codec=codec)


if __name__ == "__main__":
    if sys.argv[1:2] == ["lips"] and len(sys.argv) > 3:
        lips(sys.argv[2], sys.argv[3:])
    elif sys.argv[1:2] == ["pictures"]:
        pictures(*sys.argv[2:3])
    else:
        sys.exit(__doc__)
