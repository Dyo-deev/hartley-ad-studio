"""Building blocks for running networks as OpenVINO graphs made directly from their weight files.

Lip-sync (lipnet.py) and pictures (picturenet.py) use networks of the same family, Stable Diffusion 1. This module holds
what they share: reading weights, layers in 8-bit arithmetic, the U-shaped network and the picture codec."""
import json
import os
import struct

import numpy as np
import openvino as ov
from openvino import opset13 as op

import common

SCALE = 0.18215  # the scale of Stable Diffusion 1 latents


class Weights:
    """Reads tensors from a .safetensors file without loading the file as a whole."""

    def __init__(self, path, prefix=""):
        with open(path, "rb") as f:
            n = struct.unpack("<Q", f.read(8))[0]
            self.head = json.loads(f.read(n))
        self.head.pop("__metadata__", None)
        self.prefix = prefix
        self.data = np.memmap(path, np.uint8, "r", offset=8 + n)

    def __contains__(self, k):
        return self.prefix + k in self.head

    def __call__(self, k):
        h = self.head[self.prefix + k]
        a, b = h["data_offsets"]
        return np.array(self.data[a:b].view({"F16": np.float16, "F32": np.float32}[h["dtype"]]).reshape(h["shape"]), np.float32)


def ints(*v):
    return op.constant(np.array(v, np.int64))


def number(v):
    return op.constant(np.float32(v))


def silu(a):
    return a / (1 + np.exp(-a))


def read_ranges(name):
    """Measured value ranges for 8-bit arithmetic (made by scripts/calibrate.py), or none."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), name + "-ranges.json")
    if os.environ.get("STUDIO_FLOAT") == "1" or not os.path.exists(path):
        return {}
    with open(path) as f:
        return json.load(f)


def _full_bytes():
    """Without VNNI instructions, sums of 8-bit products can overflow, so weights then use 7 bits."""
    try:
        with open("/proc/cpuinfo") as f:
            return "vnni" in f.read()
    except OSError:
        return False


class Graph:
    """Layers whose input range is known run in 8-bit arithmetic: two to three times faster and a quarter of the memory."""

    measure = False  # keep the smallest and largest input of every layer as extra outputs

    def __init__(self, weights, channels_last=False, ranges=None):
        self.w = weights
        self.last = channels_last  # the MuseTalk file stores convolution weights channels last
        self.ranges = ranges or {}
        self.top = 127 if _full_bytes() else 63
        self.seen = {}  # layer -> its input, for measuring ranges

    def _input(self, x, name):
        self.seen[name] = x
        if name not in self.ranges:
            return x
        lo, hi = self.ranges[name]
        lo, hi = min(lo, 0.0), max(hi, 1e-6)
        step = (hi - lo) / 255
        lo = -round(-lo / step) * step  # zero must be one of the steps
        a, b = number(lo), number(lo + 255 * step)
        return op.fake_quantize(x, a, b, a, b, 256)

    def _weight(self, w, name):
        w = np.ascontiguousarray(w)
        if name not in self.ranges:
            return op.constant(w)
        scale = np.maximum(np.abs(w).reshape(len(w), -1).max(1), 1e-12) / self.top
        scale = scale.reshape(-1, *[1] * (w.ndim - 1)).astype(np.float32)
        return op.multiply(op.convert(op.constant(np.round(w / scale).astype(np.int8)), np.float32), op.constant(scale))

    def conv(self, x, name, stride=1, pad=1, end=None):
        w = self.w(name + ".weight")
        if self.last:
            w = w.transpose(0, 3, 1, 2)
        y = op.convolution(self._input(x, name), self._weight(w, name), [stride] * 2, [pad] * 2, [pad if end is None else end] * 2, [1, 1])
        return op.add(y, op.constant(self.w(name + ".bias").reshape(1, -1, 1, 1))) if name + ".bias" in self.w else y

    def linear(self, x, name):
        w = self.w(name + ".weight")
        y = op.matmul(self._input(x, name), self._weight(w.reshape(w.shape[0], w.shape[1]), name), False, True)
        return op.add(y, op.constant(self.w(name + ".bias"))) if name + ".bias" in self.w else y

    def group(self, x, name, eps):
        return op.group_normalization(x, op.constant(self.w(name + ".weight")), op.constant(self.w(name + ".bias")), 32, eps)

    def layer(self, x, name):
        y = op.mvn(x, ints(-1), True, 1e-5, "inside_sqrt")
        return op.add(op.multiply(y, op.constant(self.w(name + ".weight"))), op.constant(self.w(name + ".bias")))

    def res(self, x, name, eps=1e-5, time=None):
        """`time`: what the network knows about the step, as numbers when it never changes, as a node when it does."""
        h = self.conv(op.swish(self.group(x, name + ".norm1", eps)), name + ".conv1")
        if time is not None:
            w, b = self.w(name + ".time_emb_proj.weight"), self.w(name + ".time_emb_proj.bias")
            t = op.constant((w @ time + b).reshape(1, -1, 1, 1)) if isinstance(time, np.ndarray) else op.reshape(op.add(op.matmul(time, op.constant(w), False, True), op.constant(b)), ints(1, -1, 1, 1), False)
            h = op.add(h, t)
        h = self.conv(op.swish(self.group(h, name + ".norm2", eps)), name + ".conv2")
        return op.add(self.conv(x, name + ".conv_shortcut", pad=0) if name + ".conv_shortcut.weight" in self.w else x, h)

    def heads(self, x, n, dim):
        return op.transpose(op.reshape(x, ints(0, 0, n, dim // n), True), ints(0, 2, 1, 3))

    def merge(self, x, dim):
        return op.reshape(op.transpose(x, ints(0, 2, 1, 3)), ints(0, 0, dim), True)

    def attention(self, x, context, names, n, dim, mask=None):
        q, k, v = (self.heads(self.linear(s, name), n, dim) for s, name in zip((x, context, context), names))
        y = op.scaled_dot_product_attention(q, k, v) if mask is None else op.scaled_dot_product_attention(q, k, v, mask)
        return self.linear(self.merge(y, dim), names[3])

    @staticmethod
    def enlarge(x, h, w):
        return op.interpolate(x, ints(h, w), "nearest", "sizes", axes=ints(2, 3), coordinate_transformation_mode="asymmetric", nearest_mode="floor")

    def finish(self, outputs, inputs):
        self.names = list(self.seen) if self.measure else []
        for k in self.names:
            flat = op.reshape(self.seen[k], ints(-1), False)
            outputs = [*outputs, op.reduce_min(flat, ints(0), False), op.reduce_max(flat, ints(0), False)]
        self.seen = {}
        return ov.Core().compile_model(ov.Model(outputs, inputs), "CPU", common.openvino_config()).create_infer_request()


def first(request, inputs):
    """Run a graph and copy its first result."""
    return next(iter(request.infer(inputs).values())).copy()


class UNet(Graph):
    """The U-shaped network of Stable Diffusion 1. Subclasses provide `time` and what the cross attention looks at."""

    CHANNELS = (320, 640, 1280, 1280)

    def step_embedding(self, step):
        """What the network is told about the step (0 to 999)."""
        at = step * np.exp(-np.log(10000.0) * np.arange(160) / 160)
        wave = np.concatenate([np.cos(at), np.sin(at)]).astype(np.float32)
        e = silu(self.w("time_embedding.linear_1.weight") @ wave + self.w("time_embedding.linear_1.bias"))
        return silu(self.w("time_embedding.linear_2.weight") @ e + self.w("time_embedding.linear_2.bias")).astype(np.float32)

    def cross(self, x, name, dim, size):
        """Attention to something outside the picture: text, sound, a face."""
        raise NotImplementedError

    def _spatial(self, x, name, dim, size):
        y = self.conv(self.group(x, name + ".norm", 1e-6), name + ".proj_in", pad=0)
        y = op.transpose(op.reshape(y, ints(0, dim, size[0] * size[1]), True), ints(0, 2, 1))
        t = name + ".transformer_blocks.0"
        n = self.layer(y, t + ".norm1")
        y = op.add(y, self.attention(n, n, [f"{t}.attn1.{p}" for p in ("to_q", "to_k", "to_v", "to_out.0")], 8, dim))
        y = op.add(y, self.cross(self.layer(y, t + ".norm2"), t + ".attn2", dim, size))
        a, gate = op.split(self.linear(self.layer(y, t + ".norm3"), t + ".ff.net.0.proj"), op.constant(np.array(2, np.int64)), 2).outputs()
        y = op.add(y, self.linear(op.multiply(a, op.gelu(gate, "erf")), t + ".ff.net.2"))
        y = op.reshape(op.transpose(y, ints(0, 2, 1)), ints(0, dim, *size), True)
        return op.add(x, self.conv(y, name + ".proj_out", pad=0))

    def build(self, x, height, width):
        C = self.CHANNELS
        sizes = [(height, width)]
        for _ in range(3):
            sizes.append(tuple(-(-s // 2) for s in sizes[-1]))
        x = self.conv(x, "conv_in")
        skips = [x]
        for b in range(4):
            for i in range(2):
                x = self.res(x, f"down_blocks.{b}.resnets.{i}", time=self.time)
                if b < 3:
                    x = self._spatial(x, f"down_blocks.{b}.attentions.{i}", C[b], sizes[b])
                skips.append(x)
            if b < 3:
                x = self.conv(x, f"down_blocks.{b}.downsamplers.0.conv", stride=2)
                skips.append(x)
        x = self.res(x, "mid_block.resnets.0", time=self.time)
        x = self._spatial(x, "mid_block.attentions.0", C[3], sizes[3])
        x = self.res(x, "mid_block.resnets.1", time=self.time)
        for b in range(4):
            for i in range(3):
                x = self.res(op.concat([x, skips.pop()], 1), f"up_blocks.{b}.resnets.{i}", time=self.time)
                if b > 0:
                    x = self._spatial(x, f"up_blocks.{b}.attentions.{i}", C[3 - b], sizes[3 - b])
            if b < 3:
                x = self.conv(self.enlarge(x, *sizes[2 - b]), f"up_blocks.{b}.upsamplers.0.conv")
        return self.conv(op.swish(self.group(x, "conv_norm_out", 1e-5)), "conv_out")


class Codec(Graph):
    """The Stable Diffusion 1 picture codec (VAE), for pictures of a fixed size in values from -1 to 1."""

    EXACT = ("decoder.conv_out", "decoder.up_blocks.3")  # in 8 bits, these last layers leave a fine grain on the skin

    def __init__(self, path, height, width, ranges, encode=0, decode=1):
        super().__init__(Weights(path), ranges={k: v for k, v in ranges.items() if not k.startswith(self.EXACT)})
        self.old = "encoder.mid_block.attentions.0.query.weight" in self.w  # layer names changed over the years
        self.size = (height // 8, width // 8)
        self.enc = self.dec = None
        if encode:
            x = op.parameter([encode, 3, height, width], np.float32, "picture")
            self.enc = self.finish([self._encoder(x)], [x])
            self.enc_names = self.names
        if decode:
            z = op.parameter([decode, 4, *self.size], np.float32, "latent")
            self.dec = self.finish([self._decoder(z)], [z])
            self.dec_names = self.names

    def _middle(self, x, part):
        x = self.res(x, f"{part}.mid_block.resnets.0", 1e-6)
        a = f"{part}.mid_block.attentions.0"
        names = [f"{a}.{k}" for k in (("query", "key", "value", "proj_attn") if self.old else ("to_q", "to_k", "to_v", "to_out.0"))]
        h, w = self.size
        y = op.transpose(op.reshape(self.group(x, a + ".group_norm", 1e-6), ints(0, 512, h * w), True), ints(0, 2, 1))
        y = self.attention(y, y, names, 1, 512)
        x = op.add(x, op.reshape(op.transpose(y, ints(0, 2, 1)), ints(0, 512, h, w), True))
        return self.res(x, f"{part}.mid_block.resnets.1", 1e-6)

    def _encoder(self, x):
        x = self.conv(x, "encoder.conv_in")
        for b in range(4):
            for i in range(2):
                x = self.res(x, f"encoder.down_blocks.{b}.resnets.{i}", 1e-6)
            if b < 3:
                x = self.conv(x, f"encoder.down_blocks.{b}.downsamplers.0.conv", stride=2, pad=0, end=1)
        x = self.conv(op.swish(self.group(self._middle(x, "encoder"), "encoder.conv_norm_out", 1e-6)), "encoder.conv_out")
        mean = op.split(self.conv(x, "quant_conv", pad=0), op.constant(np.array(1, np.int64)), 2).outputs()[0]
        return op.multiply(mean, number(SCALE))

    def _decoder(self, z):
        x = self.conv(op.multiply(z, number(1 / SCALE)), "post_quant_conv", pad=0)
        x = self._middle(self.conv(x, "decoder.conv_in"), "decoder")
        h, w = self.size
        for b in range(4):
            for i in range(3):
                x = self.res(x, f"decoder.up_blocks.{b}.resnets.{i}", 1e-6)
            if b < 3:
                h, w = h * 2, w * 2
                x = self.conv(self.enlarge(x, h, w), f"decoder.up_blocks.{b}.upsamplers.0.conv")
        return self.conv(op.swish(self.group(x, "decoder.conv_norm_out", 1e-6)), "decoder.conv_out")

    def encode(self, pictures):
        return first(self.enc, [pictures])

    def decode(self, latents):
        return first(self.dec, [latents])
