"""Wan 2.2 TI2V-5B video transformer (FastWan weights) on the CPU, or an Intel GPU, through OpenVINO.

The 5-billion-parameter model is run one block at a time: each block is built as a small INT8 graph from the
memory-mapped GGUF file, used and dropped while the next one is prepared in the background. That keeps private
memory below about 2 GB, gives progress after every block and lets a job stop within a few seconds."""
import math
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from common import check_cancel, openvino_config
from wan_gguf import Weights

DIM, HEADS, HEAD_DIM, LAYERS, LATENT, TEXT_DIM, TEXT_LEN = 3072, 24, 128, 30, 48, 4096, 512
LINEAR = ("self_attn.q", "self_attn.k", "self_attn.v", "self_attn.o", "cross_attn.q", "cross_attn.k", "cross_attn.v", "cross_attn.o", "ffn.0", "ffn.2")
PLAIN = ("modulation", "norm3.weight", "norm3.bias", "self_attn.norm_q.weight", "self_attn.norm_k.weight", "cross_attn.norm_q.weight", "cross_attn.norm_k.weight")
TRIALS = 6  # blocks used to find the faster way to use the processor
f32 = np.float32


def _gelu_tanh(x):
    return 0.5 * x * (1 + np.tanh(math.sqrt(2 / math.pi) * (x + 0.044715 * x ** 3)))


def _silu(x):
    return x / (1 + np.exp(-x))


class VideoTransformer:
    def __init__(self, gguf, device="CPU", group=128):
        import openvino as ov
        from openvino import opset13 as op
        self.ov, self.op = ov, op
        self.weights = Weights(gguf)
        self.group = group
        self.core = ov.Core()
        self.device = device
        self.hyper = None if device == "CPU" else False  # use processors that share a core? None: still finding out
        self.trials = {True: [], False: []}

    def _config(self, i):
        if self.device != "CPU":
            return {"INFERENCE_PRECISION_HINT": "f32"}
        return openvino_config(self._uses_pairs(i), DYNAMIC_QUANTIZATION_GROUP_SIZE=self.group)

    def _uses_pairs(self, i):
        """All blocks cost the same, so the first ones are run both ways and the faster way is kept."""
        return i % 2 == 0 if self.hyper is None else self.hyper

    def _note(self, i, seconds):
        if self.hyper is None:
            self.trials[self._uses_pairs(i)].append(seconds)
            if i >= TRIALS - 1:
                self.hyper = min(self.trials[True]) <= min(self.trials[False]) * 1.03

    # ------------------------------------------------------------------ graph pieces
    def _const(self, a):
        a = np.ascontiguousarray(a)
        return self.op.constant(a if a.flags.writeable else a.copy(), shared_memory=True)

    def _num(self, v):
        return self.op.constant(np.array(v, f32))

    def _ints(self, v):
        return self.op.constant(np.array(v, np.int64))

    def _reshape(self, x, shape):
        return self.op.reshape(x, self._ints(shape), False)

    def _linear(self, x, weight, bias):
        op = self.op
        q, scale = weight
        w = self._reshape(op.multiply(op.convert(self._const(q), f32), self._const(scale)), [q.shape[0], q.shape[1] * q.shape[2]])
        return op.add(op.matmul(x, w, False, True), self._const(bias.reshape(1, 1, -1)))

    def _layer_norm(self, x):
        return self.op.mvn(x, self._ints([-1]), True, 1e-6, "INSIDE_SQRT")

    def _rms_norm(self, x, w):
        op = self.op
        rms = op.sqrt(op.add(op.reduce_mean(op.multiply(x, x), self._ints([-1]), True), self._num(1e-6)))
        return op.multiply(op.divide(x, rms), self._const(w.reshape(1, 1, -1)))

    def _heads(self, x):
        return self.op.transpose(self._reshape(x, [1, -1, HEADS, HEAD_DIM]), self._ints([0, 2, 1, 3]))

    def _merge(self, x):
        return self._reshape(self.op.transpose(x, self._ints([0, 2, 1, 3])), [1, -1, DIM])

    def _rotate(self, x, cos, sin):
        op = self.op
        re, im = op.split(self._reshape(x, [1, -1, HEADS, HEAD_DIM // 2, 2]), self._ints(4), 2).outputs()
        out = op.concat([op.subtract(op.multiply(re, cos), op.multiply(im, sin)), op.add(op.multiply(re, sin), op.multiply(im, cos))], 4)
        return op.transpose(self._reshape(out, [1, -1, HEADS, HEAD_DIM]), self._ints([0, 2, 1, 3]))

    def _build_block(self, i):
        op, w = self.op, self.weights
        prefix = f"blocks.{i}."
        q8 = {n: w.q8_groups(prefix + n + ".weight", self.group) for n in LINEAR}
        fl = {n: w.f32(prefix + n) for n in (*PLAIN, *(n + ".bias" for n in LINEAR))}
        fc = lambda x, n: self._linear(x, q8[n], fl[n + ".bias"])
        length, text, clean = self.length, self.context.shape[1], self.clean
        x = op.parameter([1, length, DIM], f32, "x")
        emb = op.parameter([2, 6, DIM], f32, "emb")
        ctx = op.parameter([1, text, DIM], f32, "ctx")
        cos = op.parameter([1, length, 1, HEAD_DIM // 2, 1], f32, "cos")
        sin = op.parameter([1, length, 1, HEAD_DIM // 2, 1], f32, "sin")
        pad = op.parameter([1, 1, 1, text], f32, "pad")
        shifts = op.add(emb, self._const(fl["modulation"].reshape(1, 6, DIM)))

        def mod(j):
            """Row 0 modulates the tokens of a given (clean) first frame, row 1 all generated tokens."""
            m = op.gather(shifts, self._ints(j), self._ints(1))
            row = lambda r: self._reshape(op.gather(m, self._ints(r), self._ints(0)), [1, 1, DIM])
            if clean == 0:
                return row(1)
            return op.concat([op.broadcast(row(0), self._ints([1, clean, DIM])), op.broadcast(row(1), self._ints([1, length - clean, DIM]))], 1)

        one = self._num(1.0)
        attention = op.scaled_dot_product_attention
        h = op.add(op.multiply(self._layer_norm(x), op.add(one, mod(1))), mod(0))
        q = self._rotate(self._rms_norm(fc(h, "self_attn.q"), fl["self_attn.norm_q.weight"]), cos, sin)
        k = self._rotate(self._rms_norm(fc(h, "self_attn.k"), fl["self_attn.norm_k.weight"]), cos, sin)
        v = self._heads(fc(h, "self_attn.v"))
        x1 = op.add(x, op.multiply(fc(self._merge(attention(q, k, v)), "self_attn.o"), mod(2)))
        h = op.add(op.multiply(self._layer_norm(x1), self._const(fl["norm3.weight"].reshape(1, 1, -1))), self._const(fl["norm3.bias"].reshape(1, 1, -1)))
        q = self._heads(self._rms_norm(fc(h, "cross_attn.q"), fl["cross_attn.norm_q.weight"]))
        k = self._heads(self._rms_norm(fc(ctx, "cross_attn.k"), fl["cross_attn.norm_k.weight"]))
        v = self._heads(fc(ctx, "cross_attn.v"))
        x2 = op.add(x1, fc(self._merge(attention(q, k, v, pad)), "cross_attn.o"))
        h = op.add(op.multiply(self._layer_norm(x2), op.add(one, mod(4))), mod(3))
        out = op.add(x2, op.multiply(fc(op.gelu(fc(h, "ffn.0"), "tanh"), "ffn.2"), mod(5)))
        return self.core.compile_model(self.ov.Model([out], [x, emb, ctx, cos, sin, pad]), self.device, self._config(i))

    # ------------------------------------------------------------------ around the blocks
    def prepare(self, frames, rows, cols, text, first_frame):
        """frames/rows/cols: size of the token grid. text: prompt embeddings. first_frame: the first frame is given."""
        w = self.weights
        self.grid = (frames, rows, cols)
        self.length = frames * rows * cols
        self.clean = rows * cols if first_frame else 0
        axis = lambda n, d: np.outer(np.arange(n), 1.0 / 10000 ** (np.arange(0, d, 2, dtype=np.float64) / d))
        t, h, c = axis(frames, 44), axis(rows, 42), axis(cols, 42)
        angle = np.concatenate([np.broadcast_to(t[:, None, None], (*self.grid, 22)), np.broadcast_to(h[None, :, None], (*self.grid, 21)),
                                np.broadcast_to(c[None, None], (*self.grid, 21))], -1).reshape(1, self.length, 1, HEAD_DIM // 2, 1)
        self.cos, self.sin = np.cos(angle).astype(f32), np.sin(angle).astype(f32)
        # The model was trained with prompts padded to 512 tokens. All padding tokens are identical, so one token
        # with a weight of log(count) gives the same result for a fraction of the work.
        n = text.shape[0]
        padded = np.concatenate([text, np.zeros((1, TEXT_DIM), f32)]) if n < TEXT_LEN else text
        hidden = _gelu_tanh(padded @ w.f32("text_embedding.0.weight").T + w.f32("text_embedding.0.bias"))
        self.context = (hidden @ w.f32("text_embedding.2.weight").T + w.f32("text_embedding.2.bias"))[None].astype(f32)
        self.pad = np.zeros((1, 1, 1, padded.shape[0]), f32)
        if n < TEXT_LEN:
            self.pad[..., -1] = math.log(TEXT_LEN - n)
        self.time_weights = [w.f32(k) for k in ("time_embedding.0.weight", "time_embedding.0.bias", "time_embedding.2.weight", "time_embedding.2.bias",
                                                "time_projection.1.weight", "time_projection.1.bias")]
        self.patch = (w.f32("patch_embedding.weight").reshape(DIM, LATENT * 4), w.f32("patch_embedding.bias"))
        self.head = (w.f32("head.head.weight"), w.f32("head.head.bias"), w.f32("head.modulation").reshape(2, DIM))

    def _time(self, t):
        a = float(t) * 10000.0 ** (-np.arange(128) / 128)
        w0, b0, w2, b2, wp, bp = self.time_weights
        e = w2 @ _silu(w0 @ np.concatenate([np.cos(a), np.sin(a)]).astype(f32) + b0) + b2
        return e, (wp @ _silu(e) + bp).reshape(6, DIM)

    def velocity(self, latent, t, on_block=None):
        """latent [48, frames, 2*rows, 2*cols] at time t (0..1000) -> predicted velocity of the same shape."""
        frames, rows, cols = self.grid
        tokens = latent.reshape(LATENT, frames, rows, 2, cols, 2).transpose(1, 2, 4, 0, 3, 5).reshape(1, self.length, LATENT * 4)
        x = (tokens @ self.patch[0].T + self.patch[1]).astype(f32)
        e0, m0 = self._time(0.0)
        e1, m1 = self._time(t)
        emb = np.stack([m0, m1]).astype(f32)
        with ThreadPoolExecutor(1) as pool:
            ahead = pool.submit(self._build_block, 0)
            for i in range(LAYERS):
                block = ahead.result()
                ahead = pool.submit(self._build_block, i + 1) if i + 1 < LAYERS else None
                check_cancel()
                request = block.create_infer_request()
                started = time.time()
                request.infer({0: x, 1: emb, 2: self.context, 3: self.cos, 4: self.sin, 5: self.pad}, share_inputs=True)
                self._note(i, time.time() - started)
                x = request.get_output_tensor(0).data.copy()
                del request, block
                if on_block:
                    on_block(i + 1, LAYERS)
        weight, bias, shift = self.head
        normed = (x - x.mean(-1, keepdims=True)) / np.sqrt(x.var(-1, keepdims=True) + 1e-6)
        out = np.empty((1, self.length, LATENT * 4), f32)
        for a, b, e in ((0, self.clean, e0), (self.clean, self.length, e1)):
            if b > a:
                m = shift + e[None]
                out[:, a:b] = (normed[:, a:b] * (1 + m[1]) + m[0]) @ weight.T + bias
        return out.reshape(frames, rows, cols, 2, 2, LATENT).transpose(5, 0, 1, 3, 2, 4).reshape(LATENT, frames, 2 * rows, 2 * cols)

