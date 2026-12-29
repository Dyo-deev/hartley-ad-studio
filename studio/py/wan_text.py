"""UMT5-XXL text encoder that streams one layer at a time from a GGUF file (about 1 GB of memory instead of 11 GB)."""
import math
import os
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from common import check_cancel
from wan_gguf import Weights

LAYERS, HEADS, HEAD_DIM, WIDTH = 24, 64, 64, 4096
MAX_TOKENS = 512
PARTS = ("attn_norm", "attn_q", "attn_k", "attn_v", "attn_o", "attn_rel_b", "ffn_norm", "ffn_gate", "ffn_up", "ffn_down")


def tokenize(prompt, tokenizer_json):
    from tokenizers import Tokenizer
    ids = Tokenizer.from_file(tokenizer_json).encode(" ".join(prompt.split())).ids
    if not ids or ids[-1] != 1:
        ids = ids + [1]  # end of sentence
    return ids[:MAX_TOKENS - 1] + [1] if len(ids) > MAX_TOKENS else ids


def _bucket(rel, buckets=32, max_distance=128):
    import torch
    half = buckets // 2
    out = (rel > 0).long() * half
    rel = rel.abs()
    exact = half // 2
    far = exact + (torch.log(rel.float().clamp(min=1) / exact) / math.log(max_distance / exact) * (half - exact)).long()
    return out + torch.where(rel < exact, rel, far.clamp(max=half - 1))


def encode(prompt, gguf, tokenizer_json, on_layer=None):
    """Return the prompt embeddings [tokens, 4096]. Padding is not included; the video model accounts for it."""
    import torch
    import torch.nn.functional as F
    ids = tokenize(prompt, tokenizer_json)
    n = len(ids)
    weights = Weights(gguf)
    tensor = lambda name, rows=None: torch.from_numpy(np.ascontiguousarray(weights.f32(name, rows)))
    norm = lambda x, w: x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + 1e-6) * w
    split = lambda x: x.view(n, HEADS, HEAD_DIM).transpose(0, 1)
    load = lambda i: {k: tensor(f"enc.blk.{i}.{k}.weight") for k in PARTS}
    with torch.inference_mode(), ThreadPoolExecutor(max(1, min(3, (os.cpu_count() or 2) - 1))) as pool:
        x = tensor("token_embd.weight", np.array(ids))
        pos = torch.arange(n)
        bucket = _bucket(pos[None, :] - pos[:, None])
        pending = [pool.submit(load, i) for i in range(min(2, LAYERS))]
        for i in range(LAYERS):
            check_cancel()
            w = pending[i].result()
            pending[i] = None
            if i + 2 < LAYERS:
                pending.append(pool.submit(load, i + 2))
            h = norm(x, w["attn_norm"])
            q, k, v = (split(F.linear(h, w[p])) for p in ("attn_q", "attn_k", "attn_v"))
            bias = w["attn_rel_b"][bucket].permute(2, 0, 1)
            a = torch.softmax(q @ k.transpose(1, 2) + bias, -1) @ v  # UMT5 does not scale by 1/sqrt(d)
            x = x + F.linear(a.transpose(0, 1).reshape(n, WIDTH), w["attn_o"])
            h = norm(x, w["ffn_norm"])
            x = x + F.linear(F.gelu(F.linear(h, w["ffn_gate"]), approximate="tanh") * F.linear(h, w["ffn_up"]), w["ffn_down"])
            if on_layer:
                on_layer(i + 1, LAYERS)
        return norm(x, tensor("enc.output_norm.weight")).numpy()
