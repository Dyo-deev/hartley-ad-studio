"""Latent <-> pixels for Wan 2.2 video.

* encode_image: the original Wan 2.2 encoder (Apache-2.0), used once per clip to turn a photo into the first frame.
* FrameDecoder: TAEHV "taew2_2" (MIT, (c) Ollin Boer Bohan, github.com/madebyollin/taehv), a small decoder that turns
  latents into frames in seconds. The original decoder needs more than 10 GB and many minutes per clip on a CPU."""
import re

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

MEAN = [-0.2289, -0.0052, -0.1323, -0.2339, -0.2799, 0.0174, 0.1838, 0.1557, -0.1382, 0.0542, 0.2813, 0.0891, 0.157, -0.0098, 0.0375, -0.1825,
        -0.2246, -0.1207, -0.0698, 0.5109, 0.2665, -0.2108, -0.2158, 0.2502, -0.2055, -0.0322, 0.1109, 0.1567, -0.0729, 0.0899, -0.2799, -0.123,
        -0.0313, -0.1649, 0.0117, 0.0723, -0.2839, -0.2083, -0.052, 0.3748, 0.0152, 0.1957, 0.1433, -0.2944, 0.3573, -0.0548, -0.1681, -0.0667]
STD = [0.4765, 1.0364, 0.4514, 1.1677, 0.5313, 0.499, 0.4818, 0.5013, 0.8158, 1.0344, 0.5894, 1.0901, 0.6885, 0.6165, 0.8454, 0.4978,
       0.5759, 0.3523, 0.7135, 0.6804, 0.5833, 1.4146, 0.8986, 0.5659, 0.7069, 0.5338, 0.4889, 0.4917, 0.4069, 0.4999, 0.6866, 0.4093,
       0.5709, 0.6065, 0.6415, 0.4944, 0.5726, 1.2042, 0.5458, 1.6887, 0.3971, 1.06, 0.3943, 0.5537, 0.5444, 0.4089, 0.7468, 0.7744]
CONFIG = dict(attn_scales=[], base_dim=160, decoder_base_dim=256, dim_mult=[1, 2, 4, 4], dropout=0.0, in_channels=12, is_residual=True, latents_mean=MEAN,
              latents_std=STD, num_res_blocks=2, out_channels=12, patch_size=2, scale_factor_spatial=16, scale_factor_temporal=4,
              temperal_downsample=[False, True, True], z_dim=48)


def _diffusers_key(k):
    """Names in the original checkpoint -> names in diffusers' AutoencoderKLWan (encoder half only)."""
    if k.startswith("conv1."):
        return "quant_conv." + k[6:]
    k = re.sub(r"^encoder\.conv1\.", "encoder.conv_in.", k)
    k = re.sub(r"^encoder\.head\.0\.", "encoder.norm_out.", k)
    k = re.sub(r"^encoder\.head\.2\.", "encoder.conv_out.", k)
    for a, b in ((".middle.0.", ".mid_block.resnets.0."), (".middle.1.", ".mid_block.attentions.0."), (".middle.2.", ".mid_block.resnets.1.")):
        k = k.replace(a, b)
    k = re.sub(r"^encoder\.downsamples\.(\d+)\.downsamples\.\d+\.(resample|time_conv)", r"encoder.down_blocks.\1.downsampler.\2", k)
    k = re.sub(r"^encoder\.downsamples\.(\d+)\.downsamples\.(\d+)", r"encoder.down_blocks.\1.resnets.\2", k)
    for a, b in ((".residual.0.", ".norm1."), (".residual.2.", ".conv1."), (".residual.3.", ".norm2."), (".residual.6.", ".conv2."), (".shortcut.", ".conv_shortcut.")):
        k = k.replace(a, b)
    return k


def encode_image(path, image):
    """image: uint8 [height, width, 3], sides divisible by 32 -> normalised latent [48, 1, height/16, width/16]."""
    from diffusers import AutoencoderKLWan
    from safetensors import safe_open
    with torch.device("meta"):
        vae = AutoencoderKLWan(**CONFIG)
    vae.decoder = None
    vae.post_quant_conv = None
    with safe_open(path, "pt") as f:
        state = {_diffusers_key(k): f.get_tensor(k).float() for k in f.keys() if k.startswith(("encoder.", "conv1."))}
    vae.load_state_dict(state, strict=True, assign=True)
    vae.eval()
    x = torch.from_numpy(np.ascontiguousarray(image)).permute(2, 0, 1).float().div(127.5).sub(1)[None, :, None]
    with torch.inference_mode():
        z = vae.encode(x).latent_dist.mode()[0]
    z = (z - torch.tensor(MEAN).view(-1, 1, 1, 1)) / torch.tensor(STD).view(-1, 1, 1, 1)
    return z.numpy().astype(np.float32)


# ----------------------------------------------------------------------------------------------- tiny decoder
class _Clamp(nn.Module):
    def forward(self, x):
        return torch.tanh(x / 3) * 3


class _Memory(nn.Module):
    """Residual block that also sees the previous frame's features."""

    def __init__(self, n):
        super().__init__()
        self.conv = nn.Sequential(nn.Conv2d(n * 2, n, 3, padding=1), nn.ReLU(), nn.Conv2d(n, n, 3, padding=1), nn.ReLU(), nn.Conv2d(n, n, 3, padding=1))

    def forward(self, x, past):
        return F.relu(self.conv(torch.cat([x, past], 1)) + x)


class _Grow(nn.Module):
    """One latent step becomes `stride` steps in time."""

    def __init__(self, n, stride):
        super().__init__()
        self.conv = nn.Conv2d(n, n * stride, 1, bias=False)

    def forward(self, x):
        return self.conv(x).reshape(-1, x.shape[1], x.shape[2], x.shape[3])


class FrameDecoder:
    """Streams frames: feed latents in order, get RGB frames; memory use does not grow with clip length."""

    def __init__(self, path):
        from safetensors.torch import load_file
        conv = lambda a, b, bias=True: nn.Conv2d(a, b, 3, padding=1, bias=bias)
        up = lambda: nn.Upsample(scale_factor=2)
        self.net = nn.Sequential(
            _Clamp(), conv(48, 256), nn.ReLU(), _Memory(256), _Memory(256), _Memory(256), up(), _Grow(256, 1), conv(256, 128, False),
            _Memory(128), _Memory(128), _Memory(128), up(), _Grow(128, 2), conv(128, 64, False),
            _Memory(64), _Memory(64), _Memory(64), up(), _Grow(64, 2), conv(64, 64, False), nn.ReLU(), conv(64, 12))
        state = {k[len("decoder."):]: v.float() for k, v in load_file(path).items() if k.startswith("decoder.")}
        want = self.net.state_dict()
        for k, v in state.items():  # the checkpoint's first Grow layer is stored with spare time steps: keep the last
            if k in want and v.shape[0] > want[k].shape[0]:
                state[k] = v[-want[k].shape[0]:]
        self.net.load_state_dict(state, strict=True)
        self.net.eval()
        self.past = {}
        self.skip = 3  # the causal decoder's first three frames are warm-up

    @torch.inference_mode()
    def step(self, latent):
        """latent [48, n, h, w] -> list of uint8 frames [H, W, 3]."""
        x = torch.from_numpy(np.ascontiguousarray(latent)).float().permute(1, 0, 2, 3)
        for i, layer in enumerate(self.net):
            if isinstance(layer, _Memory):
                past = torch.cat([self.past.get(i, torch.zeros_like(x[:1])), x[:-1]])
                self.past[i] = x[-1:].clone()
                x = layer(x, past)
            else:
                x = layer(x)
        frames = (F.pixel_shuffle(x, 2).clamp(0, 1) * 255).round().to(torch.uint8).permute(0, 2, 3, 1).numpy()
        if self.skip:
            cut = min(self.skip, len(frames))
            frames, self.skip = frames[cut:], self.skip - cut
        return list(frames)
