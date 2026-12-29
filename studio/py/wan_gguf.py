"""Read model weights from GGUF files without loading the whole file into memory."""
import numpy as np


class Weights:
    """Memory-mapped GGUF tensors: any type as float32, or Q8_0 tensors as grouped INT8 for the INT8 kernels."""

    def __init__(self, path):
        from gguf import GGUFReader
        self.reader = GGUFReader(path)
        self.tensors = {t.name: t for t in self.reader.tensors}

    def shape(self, name):
        return tuple(int(v) for v in reversed(self.tensors[name].shape))

    def f32(self, name, rows=None):
        from gguf.quants import dequantize
        t = self.tensors[name]
        data = t.data if rows is None else t.data[rows]
        if t.tensor_type.name == "F32":
            return np.asarray(data, np.float32)
        return dequantize(np.ascontiguousarray(data), t.tensor_type).astype(np.float32, copy=False)

    def q8_groups(self, name, group=128):
        """Q8_0 (blocks of 32 values with one scale each) -> int8 [out, groups, group] and scale [out, groups, 1].

        Wider groups let the CPU's dot-product instructions run about 1.5x faster than the 32-wide originals."""
        t = self.tensors[name]
        out, inn = self.shape(name)
        if t.tensor_type.name != "Q8_0" or inn % group:
            raise ValueError(f"{name}: expected a Q8_0 matrix whose width is a multiple of {group}")
        raw = np.asarray(t.data).reshape(out, inn // 32, 34)
        n = group // 32
        scale = raw[..., :2].copy().view(np.float16).astype(np.float32)[..., 0].reshape(out, inn // group, n)
        q = raw[..., 2:].view(np.int8).reshape(out, inn // group, n, 32)
        top = np.maximum(np.abs(scale).max(-1, keepdims=True), 1e-12)
        res = np.empty((out, inn // group, group), np.int8)
        step = max(1, 4_000_000 // inn)
        for a in range(0, out, step):
            b = min(out, a + step)
            tmp = q[a:b].astype(np.float32)
            tmp *= (scale[a:b] / top[a:b])[..., None]
            np.rint(tmp, tmp)
            res[a:b] = tmp.reshape(b - a, inn // group, group)
        return res, top.astype(np.float32)
