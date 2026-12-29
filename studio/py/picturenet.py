"""The picture model as OpenVINO graphs: Stable Diffusion 1.5 (Realistic Vision) with the LCM-LoRA merged in, so that a
picture needs 4 to 8 passes, and with the extra attention of IP-Adapter Plus Face, which keeps a learned face.

Everything is read directly from the published weight files and runs in 8-bit arithmetic."""
import numpy as np
from openvino import opset13 as op

from common import model_path
from graphs import Codec, Graph, UNet, Weights, first, ints, read_ranges

RES = {"norm1": "in_layers.0", "conv1": "in_layers.2", "time_emb_proj": "emb_layers.1", "norm2": "out_layers.0", "conv2": "out_layers.3", "conv_shortcut": "skip_connection"}
TOP = {"time_embedding.linear_1": "time_embed.0", "time_embedding.linear_2": "time_embed.2", "conv_in": "input_blocks.0.0", "conv_norm_out": "out.0", "conv_out": "out.2"}
CHECKPOINT = ("realistic-vision-v5.1", "Realistic_Vision_V5.1_fp16-no-ema.safetensors")


def _old_name(name):
    """The name of a layer in the original Stable Diffusion file."""
    layer, kind = name.rsplit(".", 1)
    if layer in TOP:
        return f"{TOP[layer]}.{kind}"
    p = layer.split(".")
    if p[0] == "mid_block":
        block, rest = f"middle_block.{1 if p[1] == 'attentions' else 2 * int(p[2])}", p[3:]
        res = p[1] == "resnets"
    else:
        b, what, i, rest = int(p[1]), p[2], int(p[3]), p[4:]
        res = what == "resnets"
        if what == "downsamplers":
            return f"input_blocks.{3 * (b + 1)}.0.op.{kind}"
        if what == "upsamplers":
            return f"output_blocks.{3 * b + 2}.{1 if b == 0 else 2}.conv.{kind}"
        block = f"input_blocks.{1 + 3 * b + i}" if p[0] == "down_blocks" else f"output_blocks.{3 * b + i}"
        block += ".0" if res else ".1"
    if res:
        rest = [RES[rest[0]], *rest[1:]]
    return ".".join([block, *rest, kind])


class Merged:
    """The weights of the picture network under the names the graph uses, with the LoRA for few passes merged in."""

    def __init__(self):
        self.base = Weights(model_path(*CHECKPOINT), "model.diffusion_model.")
        self.lora = Weights(model_path("lcm-lora-sd15", "pytorch_lora_weights.safetensors"))

    def __contains__(self, k):
        return _old_name(k) in self.base

    def __call__(self, k):
        w = self.base(_old_name(k))
        name = "lora_unet_" + k[:-len(".weight")].replace(".", "_") if k.endswith(".weight") else ""
        if name + ".lora_up.weight" in self.lora:
            up, down = self.lora(name + ".lora_up.weight"), self.lora(name + ".lora_down.weight")
            w += (up.reshape(len(up), -1) @ down.reshape(len(down), -1)).reshape(w.shape) * (float(self.lora(name + ".alpha")) / len(down))
        return w


class PictureNet(UNet):
    """One pass of the picture network for pictures of one size. `words`: how many readings of 77 tokens a text has.

    There is one text for the whole picture and one for each of up to two people, and each person can have a learned face.
    Maps say how much every text and every face counts in each part of the picture. So two people stand where they belong
    and keep their own looks, instead of becoming one person or a mixture of both."""

    def __init__(self, height, width, words=1):
        super().__init__(Merged(), ranges=read_ranges("picturenet").get("net"))
        self.size, self.words = (height, width), words
        self.face_w = Weights(model_path("ip-adapter-plus-face-sd15", "models", "ip-adapter-plus-face_sd15.safetensors"), "ip_adapter.")
        # the file numbers its layers 1, 3, 5, ... in this order: way down, way up, middle
        order = [f"down_blocks.{b}.attentions.{i}" for b in range(3) for i in range(2)] + [f"up_blocks.{b}.attentions.{i}" for b in range(1, 4) for i in range(3)] + ["mid_block.attentions.0"]
        self.number = {f"{name}.transformer_blocks.0.attn2": 2 * i + 1 for i, name in enumerate(order)}
        h, w = height // 8, width // 8
        x = op.parameter([1, 4, h, w], np.float32, "picture")
        self.time = op.parameter([1, 1280], np.float32, "step")
        self.text = op.parameter([3, 77 * words, 768], np.float32, "text")
        self.faces = op.parameter([2, 16, 768], np.float32, "faces")
        self.maps = {n: op.parameter([n, 1, h, w], np.float32, f"where{n}") for n in (3, 2)}
        self.at = {}
        self.net = self.finish([self.build(x, h, w)], [x, self.time, self.text, self.maps[3], self.faces, self.maps[2]])

    def _share(self, n, size):
        """How much each of the 3 texts or 2 faces counts for every point of a layer of this size."""
        if (n, size) not in self.at:
            small = op.interpolate(self.maps[n], ints(*size), "nearest", "sizes", axes=ints(2, 3), coordinate_transformation_mode="asymmetric", nearest_mode="floor")
            self.at[n, size] = op.reshape(small, ints(n, 1, size[0] * size[1], 1), False)
        return self.at[n, size]

    def _look(self, q, k, v, n, size, dim):
        seen = op.scaled_dot_product_attention(op.concat([q] * n, 0), self.heads(k, 8, dim), self.heads(v, 8, dim))
        return op.reduce_sum(op.multiply(seen, self._share(n, size)), ints(0), True)

    def cross(self, x, name, dim, size):
        q = self.heads(self.linear(x, name + ".to_q"), 8, dim)
        text = self._look(q, *(self.linear(self.text, f"{name}.{p}") for p in ("to_k", "to_v")), 3, size, dim)
        face = self._look(q, *(op.matmul(self.faces, op.constant(self.face_w(f"{self.number[name]}.{p}.weight")), False, True) for p in ("to_k_ip", "to_v_ip")), 2, size, dim)
        return self.linear(self.merge(op.add(text, face), dim), name + ".to_out.0")

    def __call__(self, x, step, texts, said, faces, where):
        """`texts` [3, words * 77, 768], `faces` [2, 16, 768] from face_tokens, and their maps `said` [3, 1, height / 8, width / 8]
        and `where` [2, 1, height / 8, width / 8]."""
        return first(self.net, [x, self.step_embedding(step)[None], texts, said, faces, where])


class TextReader(Graph):
    """The text encoder of the checkpoint (CLIP ViT-L/14)."""

    def __init__(self):
        super().__init__(Weights(model_path(*CHECKPOINT), "cond_stage_model.transformer.text_model."))
        ids = op.parameter([1, 77], np.int64, "tokens")
        y = op.add(op.gather(op.constant(self.w("embeddings.token_embedding.weight")), ids, op.constant(np.int64(0))), op.constant(self.w("embeddings.position_embedding.weight")[None]))
        later = op.constant(np.triu(np.full((77, 77), -np.inf, np.float32), 1)[None, None])  # a word only sees the words before it
        for i in range(12):
            b = f"encoder.layers.{i}"
            n = self.layer(y, b + ".layer_norm1")
            y = op.add(y, self.attention(n, n, [f"{b}.self_attn.{k}" for k in ("q_proj", "k_proj", "v_proj", "out_proj")], 12, 768, later))
            h = self.linear(self.layer(y, b + ".layer_norm2"), b + ".mlp.fc1")
            y = op.add(y, self.linear(op.multiply(h, op.sigmoid(op.multiply(h, op.constant(np.float32(1.702))))), b + ".mlp.fc2"))
        self.net = self.finish([self.layer(y, "final_layer_norm")], [ids])

    def __call__(self, tokens):
        """tokens [readings, 77] -> [1, readings * 77, 768]."""
        return np.concatenate([first(self.net, [np.array([row], np.int64)]) for row in tokens], 1)


def face_tokens(seen):
    """What the image encoder saw [257, 1280] -> 16 tokens for the picture network (IP-Adapter's resampler)."""
    w = Weights(model_path("ip-adapter-plus-face-sd15", "models", "ip-adapter-plus-face_sd15.safetensors"), "image_proj.")

    def norm(x, name):
        x = x - x.mean(-1, keepdims=True)
        return x / np.sqrt((x ** 2).mean(-1, keepdims=True) + 1e-5) * w(name + ".weight") + w(name + ".bias")

    def split(x):
        return x.reshape(len(x), 12, 64).transpose(1, 0, 2)
    from math import erf
    gelu = np.vectorize(lambda v: v * 0.5 * (1 + erf(v / 2 ** 0.5)), otypes=[np.float32])
    x = seen @ w("proj_in.weight").T + w("proj_in.bias")
    y = w("latents")[0]
    for i in range(4):
        a = f"layers.{i}.0"
        own = norm(y, a + ".norm2")
        k, v = np.split(np.concatenate([norm(x, a + ".norm1"), own]) @ w(a + ".to_kv.weight").T, 2, -1)
        s = split(own @ w(a + ".to_q.weight").T) @ split(k).transpose(0, 2, 1) / 8.0
        s = np.exp(s - s.max(-1, keepdims=True))
        y = y + ((s / s.sum(-1, keepdims=True)) @ split(v)).transpose(1, 0, 2).reshape(16, 768) @ w(a + ".to_out.weight").T
        y = y + gelu(norm(y, f"layers.{i}.1.0") @ w(f"layers.{i}.1.1.weight").T) @ w(f"layers.{i}.1.3.weight").T
    return norm(y @ w("proj_out.weight").T + w("proj_out.bias"), "norm_out").astype(np.float32)


class Steps:
    """The latent consistency sampler: which steps to visit, and how to get from one to the next."""

    def __init__(self, count):
        betas = np.linspace(0.00085 ** 0.5, 0.012 ** 0.5, 1000) ** 2
        self.keep = np.cumprod(1.0 - betas)
        self.at = (np.arange(1, 51) * 20 - 1)[::-1][np.floor(np.linspace(0, 50, count, endpoint=False)).astype(int)]

    def next(self, i, x, noise, random):
        t = self.at[i]
        a = self.keep[t]
        clean = (x - (1 - a) ** 0.5 * noise) / a ** 0.5
        s = t * 10.0
        y = clean * (s / (s * s + 0.25) ** 0.5) + x * (0.25 / (s * s + 0.25))
        if i + 1 == len(self.at):
            return y.astype(np.float32)
        b = self.keep[self.at[i + 1]]
        return (b ** 0.5 * y + (1 - b) ** 0.5 * random.standard_normal(x.shape)).astype(np.float32)


def decoder(height, width):
    return Codec(model_path("sd-vae-ft-mse", "diffusion_pytorch_model.safetensors"), height, width, read_ranges("picturenet").get("codec", {}))
