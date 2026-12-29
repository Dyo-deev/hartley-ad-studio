"""The three networks behind lip-sync, built directly as OpenVINO graphs from their weight files.

* MouthNet: the MuseTalk 1.5 network (MIT, Tencent Music Entertainment). It gets a face with its lower half hidden, the
  same face complete, and the sound around this moment, and draws the lower half in a single step.
* FaceCodec: turns 256x256 face pictures into the network's compact form and back. This is TAESD (MIT, Ollin Boer Bohan), a
  small stand-in for the Stable Diffusion picture codec. It is softer, but only the shape of the mouth matters here.
* VoiceEncoder: Whisper tiny's encoder (MIT, OpenAI), which describes the sound for MouthNet."""
import numpy as np
from openvino import opset13 as op

from graphs import Graph, UNet, Weights, first, ints, number, read_ranges

SIZE = 256


class MouthNet(UNet):
    def __init__(self, path, batch=1):
        super().__init__(Weights(path), channels_last=True, ranges=read_ranges("lipnet").get("mouth"))
        self.time = self.step_embedding(0)  # the network always runs at step 0, so this never changes
        x = op.parameter([batch, 8, SIZE // 8, SIZE // 8], np.float32, "face")
        self.voice = op.parameter([batch, 50, 384], np.float32, "voice")
        self.net = self.finish([self.build(x, SIZE // 8, SIZE // 8)], [x, self.voice])
        at = np.arange(50)[:, None] * np.exp(np.arange(0, 384, 2) * (-np.log(10000.0) / 384))
        self.order = np.zeros((50, 384), np.float32)
        self.order[:, 0::2], self.order[:, 1::2] = np.sin(at), np.cos(at)

    def cross(self, x, name, dim, size):
        return self.attention(x, self.voice, [f"{name}.{p}" for p in ("to_q", "to_k", "to_v", "to_out.0")], 8, dim)

    def __call__(self, face, voice):
        """face [n, 8, 32, 32], voice [n, 50, 384] -> latents of the finished faces [n, 4, 32, 32]."""
        return first(self.net, [face, voice + self.order])


class FaceCodec(Graph):
    """`encode` takes the hidden and the complete face together."""

    def __init__(self, path):
        super().__init__(Weights(path), ranges=read_ranges("lipnet").get("codec"))
        x = op.parameter([2, 3, SIZE, SIZE], np.float32, "pictures")
        y = self._block(self.conv(op.multiply(op.add(x, number(1)), number(0.5)), "encoder.layers.0"), "encoder.layers.1")
        for at in (2, 6, 10):
            y = self.conv(y, f"encoder.layers.{at}", stride=2)
            for i in range(1, 4):
                y = self._block(y, f"encoder.layers.{at + i}")
        self.enc = self.finish([self.conv(y, "encoder.layers.14")], [x])
        self.enc_names = self.names
        z = op.parameter([1, 4, SIZE // 8, SIZE // 8], np.float32, "latent")
        y = op.relu(self.conv(op.multiply(op.tanh(op.multiply(z, number(1 / 3))), number(3)), "decoder.layers.0"))
        size = SIZE // 8
        for at in (2, 7, 12):
            for i in range(3):
                y = self._block(y, f"decoder.layers.{at + i}")
            size *= 2
            y = self.conv(self.enlarge(y, size, size), f"decoder.layers.{at + 4}")
        y = self.conv(self._block(y, "decoder.layers.17"), "decoder.layers.18")
        self.dec = self.finish([op.subtract(op.multiply(y, number(2)), number(1))], [z])
        self.dec_names = self.names

    def _block(self, x, name):
        y = x
        for i in (0, 2):
            y = op.relu(self.conv(y, f"{name}.conv.{i}"))
        return op.relu(op.add(self.conv(y, name + ".conv.4"), x))

    def encode(self, pictures):
        return first(self.enc, [pictures])

    def decode(self, latents):
        return first(self.dec, [latents])


class VoiceEncoder(Graph):
    """Whisper tiny's encoder with all of its intermediate results: 50 descriptions of the sound per second."""

    def __init__(self, path):
        super().__init__(Weights(path))
        x = op.parameter([1, 80, 1, 3000], np.float32, "mel")
        conv = lambda y, name, stride: op.gelu(op.add(op.convolution(y, op.constant(np.ascontiguousarray(self.w(name + ".weight").transpose(0, 2, 1)[:, :, None])), [1, stride], [0, 1], [0, 1], [1, 1]),
                                                       op.constant(self.w(name + ".bias").reshape(1, -1, 1, 1))), "erf")
        y = conv(conv(x, "conv1", 1), "conv2", 2)
        y = op.add(op.transpose(op.squeeze(y, ints(2)), ints(0, 2, 1)), op.constant(self.w("embed_positions.weight")[None]))
        states = []
        for i in range(4):
            states.append(y)
            b = f"layers.{i}"
            n = self.layer(y, b + ".self_attn_layer_norm")
            y = op.add(y, self.attention(n, n, [f"{b}.self_attn.{k}" for k in ("q_proj", "k_proj", "v_proj", "out_proj")], 6, 384))
            y = op.add(y, self.linear(op.gelu(self.linear(self.layer(y, b + ".final_layer_norm"), b + ".fc1"), "erf"), b + ".fc2"))
        states.append(self.layer(y, "layer_norm"))
        self.net = self.finish([op.concat([op.unsqueeze(s, ints(2)) for s in states], 2)], [x])

    def __call__(self, sound):
        """16 kHz mono sound -> [50 per second, 5, 384]."""
        out = []
        for at in range(0, len(sound), 30 * 16000):
            piece = sound[at:at + 30 * 16000]
            y = next(iter(self.net.infer([_mel(piece)[None, :, None]]).values()))[0]
            out.append(y[:int(np.ceil(len(piece) / 320))].copy())
        return np.concatenate(out)


def _filters(count=80, size=400, rate=16000):
    """Mel filters as Whisper uses them (Slaney's scale and normalisation)."""
    def to_mel(f):
        return np.where(f >= 1000.0, 15.0 + np.log(np.maximum(f, 1e-9) / 1000.0) * 27.0 / np.log(6.4), 3.0 * f / 200.0)

    def to_hz(m):
        return np.where(m >= 15.0, 1000.0 * np.exp(np.log(6.4) / 27.0 * (m - 15.0)), 200.0 * m / 3.0)
    freqs = np.linspace(0, rate / 2, size // 2 + 1)
    edges = to_hz(np.linspace(to_mel(np.array(0.0)), to_mel(np.array(rate / 2.0)), count + 2))
    slopes = edges[None] - freqs[:, None]
    width = np.diff(edges)
    tri = np.maximum(0, np.minimum(-slopes[:, :-2] / width[:-1], slopes[:, 2:] / width[1:]))
    return (tri * (2.0 / (edges[2:] - edges[:-2]))).T.astype(np.float32)


def _mel(sound):
    """The first 30 seconds of a sound as the log mel picture Whisper expects [80, 3000]."""
    x = np.zeros(30 * 16000 + 400, np.float32)
    s = np.zeros(30 * 16000, np.float32)
    s[:len(sound)] = sound[:len(s)]
    x[:] = np.pad(s, 200, mode="reflect")
    window = np.hanning(401)[:-1].astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(x, 400)[::160][:3000]
    power = np.abs(np.fft.rfft(frames * window, axis=1)).astype(np.float32) ** 2
    m = np.log10(np.maximum(_filters() @ power.T, 1e-10))
    return ((np.maximum(m, m.max() - 8.0) + 4.0) / 4.0).astype(np.float32)
