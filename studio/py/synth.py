"""Procedural music beds and sound effects (numpy/scipy synthesis).

Honest label: this is classic synthesis (oscillators, Karplus-Strong plucks, filtered noise, reverb), NOT neural
audio generation. It produces clean, loop-free, royalty-free beds and effects with no downloads and no licences.
Quality is that of a simple ambient/cinematic synthesiser."""
import os

import numpy as np
from scipy import signal as sg

SR = 44100

# -------------------------------------------------------------------------------------------------- building blocks


def midi(n):
    return 440.0 * 2 ** ((np.asarray(n, dtype=float) - 69) / 12)


def lp(x, hz, order=2):
    b, a = sg.butter(order, min(hz, SR * 0.45) / (SR / 2), "low")
    return sg.lfilter(b, a, x)


def hp(x, hz, order=2):
    b, a = sg.butter(order, max(hz, 10) / (SR / 2), "high")
    return sg.lfilter(b, a, x)


def bp(x, lo, hi, order=2):
    b, a = sg.butter(order, [max(lo, 10) / (SR / 2), min(hi, SR * 0.45) / (SR / 2)], "band")
    return sg.lfilter(b, a, x)


def env(n, a=0.01, d=0.1, s=0.7, r=0.2):
    a, d, r = int(a * SR), int(d * SR), int(r * SR)
    a, d, r = max(a, 1), max(d, 1), max(min(r, n // 2), 1)
    sus = max(n - a - d - r, 0)
    e = np.concatenate([np.linspace(0, 1, a, endpoint=False), np.linspace(1, s, d, endpoint=False), np.full(sus, s), np.linspace(s, 0, r)])
    return e[:n] if len(e) >= n else np.pad(e, (0, n - len(e)))


def osc(freq, n, kind="saw", phase=0.0):
    t = np.arange(n) / SR
    ph = (freq * t + phase) % 1.0
    if kind == "sine":
        return np.sin(2 * np.pi * ph)
    if kind == "tri":
        return 2 * np.abs(2 * ph - 1) - 1
    if kind == "square":
        return np.where(ph < 0.5, 1.0, -1.0)
    return 2 * ph - 1


def pad_note(freq, n, rng, bright=0.5):
    """Warm detuned pad voice (3 saws + sine sub, low-passed, slow attack)."""
    x = sum(osc(freq * (1 + d), n, "saw", rng.random()) for d in (-0.006, 0.0, 0.006)) / 3 + 0.5 * osc(freq / 2, n, "sine")
    x = lp(x, 500 + 3500 * bright)
    return x * env(n, a=min(1.2, n / SR * 0.35), d=0.4, s=0.8, r=min(1.5, n / SR * 0.4))


def pluck(freq, n, decay=0.996, bright=0.5, rng=None):
    """Karplus-Strong plucked string."""
    rng = rng or np.random.default_rng(1)
    period = max(int(SR / freq), 2)
    buf = rng.uniform(-1, 1, period)
    buf = lp(buf, 800 + 8000 * bright, 1)
    out = np.zeros(n)
    idx = 0
    for i in range(n):
        out[i] = buf[idx]
        nxt = buf[(idx + 1) % period]
        buf[idx] = decay * 0.5 * (buf[idx] + nxt)
        idx = (idx + 1) % period
    return out


def kick(n=None, f0=120, f1=42, dur=0.35):
    n = n or int(dur * SR)
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t * 9)


def hat(rng, dur=0.06):
    n = int(dur * SR)
    return hp(rng.normal(size=n), 7000) * np.exp(-np.arange(n) / SR * 70)


def reverb(x, wet=0.25, size=1.0):
    """Schroeder reverb on a mono or stereo array (shape [n] or [2, n])."""
    def one(sig, shift):
        combs = [int(d * size) + shift for d in (1557, 1617, 1491, 1422)]
        gains = (0.805, 0.827, 0.783, 0.764)
        acc = np.zeros_like(sig)
        for d, g in zip(combs, gains):
            a = np.zeros(d + 1)
            a[0], a[-1] = 1, -g
            acc += sg.lfilter([1.0], a, sig)
        acc /= 4
        for d, g in ((225, 0.7), (556, 0.7)):
            b = np.zeros(d + 1); b[0], b[-1] = -g, 1
            a = np.zeros(d + 1); a[0], a[-1] = 1, -g
            acc = sg.lfilter(b, a, acc)
        return acc
    if x.ndim == 1:
        return (1 - wet) * x + wet * one(x, 0)
    return np.stack([(1 - wet) * x[0] + wet * one(x[0], 0), (1 - wet) * x[1] + wet * one(x[1], 23)])


def place(buf, sig, at):
    s = int(at * SR)
    if s >= len(buf):
        return
    e = min(len(buf), s + len(sig))
    buf[s:e] += sig[: e - s]


def fade_edges(x, fin=0.8, fout=1.5):
    n = x.shape[-1]
    a, b = min(int(fin * SR), n // 2), min(int(fout * SR), n // 2)
    g = np.ones(n)
    g[:a] = np.linspace(0, 1, a)
    g[n - b:] = np.linspace(1, 0, b)
    return x * g


# -------------------------------------------------------------------------------------------------------- music

KEYS = {"C": 0, "C#": 1, "D": 2, "Eb": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "Ab": 8, "A": 9, "Bb": 10, "B": 11}
MINOR_PROG = [(0, "min"), (8, "maj"), (3, "maj"), (10, "maj")]   # i - VI - III - VII
MAJOR_PROG = [(0, "maj"), (7, "maj"), (9, "min"), (5, "maj")]    # I - V - vi - IV
TRIADS = {"maj": (0, 4, 7), "min": (0, 3, 7), "dim": (0, 3, 6)}

STYLES = {
    # mode, bpm, layers
    "tense": dict(mode="minor", bpm=72, layers=["drone", "pulse", "pad_dark", "shimmer", "riser"]),
    "dark": dict(mode="minor", bpm=64, layers=["drone", "pad_dark", "sparse_bell"]),
    "mystery": dict(mode="minor", bpm=76, layers=["drone", "sparse_bell", "pad_dark", "pluck_sparse"]),
    "emotional": dict(mode="minor", bpm=66, layers=["pad", "piano_arp", "bass_long"]),
    "warm": dict(mode="major", bpm=82, layers=["pad", "pluck_arp", "bass_long"]),
    "dreamy": dict(mode="major", bpm=72, layers=["pad", "shimmer", "pluck_sparse"]),
    "nature": dict(mode="major", bpm=64, layers=["pad", "pluck_sparse", "shimmer"]),
    "documentary": dict(mode="major", bpm=84, layers=["pad", "piano_arp", "bass_long"]),
    "playful": dict(mode="major", bpm=118, layers=["pizz", "bass_pulse", "hat"]),
    "uplifting": dict(mode="major", bpm=108, layers=["pad", "kick4", "hat", "bass_pulse", "pluck_arp"]),
    "epic": dict(mode="minor", bpm=88, layers=["pad", "taiko", "drone", "riser", "bass_long"]),
    "action": dict(mode="minor", bpm=128, layers=["kick4", "hat", "bass_pulse", "stab", "drone"]),
}


def _chord_notes(root_midi, quality, octave=0):
    return [root_midi + i + 12 * octave for i in TRIADS[quality]]


def music(p, progress=None):
    """params: style, seconds, key, bpm, seed, out. Writes a stereo 44.1 kHz WAV and returns its description."""
    import soundfile as sf
    style = p.get("style", "warm")
    if style not in STYLES:
        raise ValueError(f"Unknown music style '{style}'. Choose from: {', '.join(STYLES)}")
    cfg = STYLES[style]
    seconds = float(p.get("seconds", 20))
    n = int(seconds * SR)
    rng = np.random.default_rng(int(p.get("seed", 7)))
    key = p.get("key") or rng.choice(["A", "C", "D", "E", "F", "G"])
    tonic = 48 + KEYS.get(key, 9)  # around C3
    bpm = float(p.get("bpm") or cfg["bpm"])
    beat = 60.0 / bpm
    bar = 4 * beat
    prog = MINOR_PROG if cfg["mode"] == "minor" else MAJOR_PROG
    layers = cfg["layers"]
    L = np.zeros(n)
    R = np.zeros(n)
    nbars = int(np.ceil(seconds / bar)) + 1

    def add(sig, at, pan=0.0, gain=1.0):
        place(L, sig * gain * (1 - max(pan, 0)), at)
        place(R, sig * gain * (1 + min(pan, 0)), at)

    for b in range(nbars):
        t0 = b * bar
        deg, q = prog[b % 4]
        root = tonic + deg
        chord = _chord_notes(root, q)
        bn = int(min(bar, max(0.0, seconds - t0 + 2.0)) * SR)
        if bn <= 0:
            continue
        if "pad" in layers or "pad_dark" in layers:
            dark = "pad_dark" in layers
            for k, note in enumerate(chord):
                v = pad_note(midi(note + (-12 if dark else 0)), int(bar * 1.15 * SR), rng, bright=0.25 if dark else 0.55) * (0.10 if dark else 0.12)
                add(v, t0, pan=(k - 1) * 0.35)
        if "drone" in layers:
            d = osc(midi(tonic - 24), int(bar * 1.1 * SR), "saw")
            d = lp(d, 180 + 90 * np.sin(b)) * 0.20 + osc(midi(tonic - 12), int(bar * 1.1 * SR), "sine") * 0.07
            add(d * env(len(d), a=0.8, d=0.2, s=0.9, r=0.8), t0)
        if "bass_long" in layers:
            v = lp(osc(midi(root - 24), int(bar * SR), "tri"), 260) * 0.22 * env(int(bar * SR), a=0.05, d=0.3, s=0.7, r=0.3)
            add(v, t0)
        if "bass_pulse" in layers:
            for k in range(8):
                v = lp(osc(midi(root - 24), int(beat / 2 * SR * 0.9), "saw"), 420) * 0.2 * env(int(beat / 2 * SR * 0.9), a=0.005, d=0.08, s=0.5, r=0.05)
                add(v, t0 + k * beat / 2)
        if "pluck_arp" in layers or "piano_arp" in layers:
            piano = "piano_arp" in layers
            order = [0, 1, 2, 1, 2, 1, 0, 1] if not piano else [0, 2, 1, 2, 0, 2, 1, 2]
            step = beat / 2 if not piano else beat
            count = 8 if not piano else 4
            for k in range(count):
                note = chord[order[k] % 3] + 12
                v = pluck(midi(note), int(min(2.2, step * 4) * SR), decay=0.997 if piano else 0.994, bright=0.35 if piano else 0.6, rng=rng) * 0.35
                add(v, t0 + k * step, pan=rng.uniform(-0.3, 0.3))
        if "pluck_sparse" in layers or "sparse_bell" in layers:
            for _ in range(2):
                note = int(rng.choice(chord)) + 12 * int(rng.choice([1, 2]))
                at = t0 + float(rng.choice([0.0, 1.0, 1.5, 2.5, 3.0])) * beat
                v = pluck(midi(note), int(3.0 * SR), decay=0.998, bright=0.7, rng=rng) * 0.30
                add(v, at, pan=rng.uniform(-0.6, 0.6))
        if "pizz" in layers:
            for k in range(8):
                if rng.random() < 0.8:
                    note = chord[int(rng.integers(0, 3))] + 12
                    add(pluck(midi(note), int(0.35 * SR), decay=0.985, bright=0.8, rng=rng) * 0.4, t0 + k * beat / 2, pan=rng.uniform(-0.5, 0.5))
        if "kick4" in layers:
            kk = kick() * 0.55
            for k in range(4):
                add(kk, t0 + k * beat)
        if "taiko" in layers:
            kk = reverb(kick(f0=90, f1=36, dur=0.7) * 0.7, wet=0.35)
            add(kk, t0)
            add(kk * 0.8, t0 + 2.5 * beat)
        if "hat" in layers:
            for k in range(8):
                add(hat(rng) * (0.22 if k % 2 else 0.12), t0 + k * beat / 2 + (beat / 4 if "playful" in style else 0), pan=0.2)
        if "pulse" in layers:  # slow heartbeat-like pulse
            kk = kick(f0=70, f1=38, dur=0.4) * 0.45
            add(kk, t0)
            add(kk * 0.7, t0 + 0.35 * beat * 2)
            add(kk, t0 + 2 * beat)
            add(kk * 0.7, t0 + 2 * beat + 0.35 * beat * 2)
        if "stab" in layers and b % 2 == 0:
            for k in (0, 1.5, 3):
                st = sum(lp(osc(midi(nn + 12), int(0.18 * SR), "saw"), 2400) for nn in chord) * 0.08 * env(int(0.18 * SR), a=0.003, d=0.05, s=0.3, r=0.06)
                add(st, t0 + k * beat, pan=0.1)
        if "shimmer" in layers:
            for _ in range(3):
                note = int(rng.choice(chord)) + 24
                v = osc(midi(note), int(2.5 * SR), "sine") * 0.05 * env(int(2.5 * SR), a=0.8, d=0.2, s=0.6, r=1.2)
                add(v, t0 + float(rng.random()) * bar, pan=rng.uniform(-0.8, 0.8))
    if "riser" in layers:
        # tension riser into the final seconds
        dur = min(4.0, seconds * 0.25)
        m = int(dur * SR)
        noise = bp(rng.normal(size=m), 300, 6000) * np.linspace(0, 1, m) ** 2.5 * 0.09
        L[n - m:] += noise[:m] if n >= m else 0
        R[n - m:] += np.roll(noise, 400)[:m] if n >= m else 0
    out = np.stack([L[:n], R[:n]])
    out = reverb(out, wet=0.22 if "dark" not in style else 0.32, size=1.0 + (0.3 if style in ("dark", "mystery", "epic", "dreamy") else 0))
    out = fade_edges(out, 0.8, min(2.5, seconds * 0.2))
    peak = float(np.max(np.abs(out))) or 1.0
    out = out / peak * 0.85
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    sf.write(p["out"], out.T.astype(np.float32), SR, subtype="PCM_16")
    return {"path": p["out"], "style": style, "bpm": bpm, "key": key, "seconds": round(n / SR, 2), "method": "procedural synthesis (non-neural)"}


# --------------------------------------------------------------------------------------------------------- SFX


def _noise(n, rng):
    return rng.normal(size=n)


def sfx_rain(d, rng):
    n = int(d * SR)
    x = bp(_noise(n, rng), 1500, 9000) * 0.6 + hp(_noise(n, rng), 3000) * 0.2
    drops = np.zeros(n)
    for t in rng.uniform(0, d, int(d * 40)):
        i = int(t * SR)
        k = min(300, n - i)
        drops[i:i + k] += rng.uniform(0.2, 0.8) * np.exp(-np.arange(k) / 40.0) * rng.normal(size=k)
    return x * 0.35 + hp(drops, 2000) * 0.5


def sfx_wind(d, rng):
    n = int(d * SR)
    x = lp(_noise(n, rng), 600)
    lfo = 0.5 + 0.5 * lp(_noise(n, rng), 0.4, 1)
    lfo = lfo / (np.max(np.abs(lfo)) + 1e-9)
    return bp(x, 150, 900) * (0.25 + 0.75 * np.abs(lfo)) * 2.4


def sfx_thunder(d, rng):
    n = int(d * SR)
    t = np.arange(n) / SR
    x = lp(_noise(n, rng), 160, 3) * np.exp(-t * 0.9) * (1 + 0.8 * np.sin(t * 13) ** 2)
    x[: int(0.05 * SR)] *= np.linspace(0, 1, int(0.05 * SR))
    return x * 5


def sfx_heartbeat(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    t = 0.0
    while t < d:
        place(out, kick(f0=75, f1=40, dur=0.3) * 0.9, t)
        place(out, kick(f0=65, f1=38, dur=0.25) * 0.6, t + 0.28)
        t += 0.95
    return out


def sfx_footsteps(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    t = 0.2
    while t < d - 0.2:
        k = int(0.12 * SR)
        step = lp(_noise(k, rng), 900) * np.exp(-np.arange(k) / SR * 35) + 0.5 * kick(k, 110, 60, 0.12)
        place(out, step * rng.uniform(0.6, 1.0), t)
        t += rng.uniform(0.5, 0.62)
    return out * 1.4


def sfx_whoosh(d, rng):
    n = int(d * SR)
    x = _noise(n, rng)
    sweep = np.linspace(300, 5000, n)
    y = np.zeros(n)
    block = 2048
    for i in range(0, n, block):
        c = sweep[min(i, n - 1)]
        y[i:i + block] = bp(x[i:i + block], max(c * 0.6, 50), c * 1.4, 1) if i + block <= n else 0
    e = np.sin(np.linspace(0, np.pi, n)) ** 2
    return y * e * 3


def sfx_impact(d, rng):
    n = int(d * SR)
    t = np.arange(n) / SR
    x = kick(n, 90, 30, d) * 1.0 + lp(_noise(n, rng), 1200) * np.exp(-t * 14) * 0.6
    return reverb(x, 0.3)


def sfx_riser(d, rng):
    n = int(d * SR)
    t = np.arange(n) / SR
    f = 180 * 2 ** (t / d * 3)
    sweep = np.sin(2 * np.pi * np.cumsum(f) / SR) * 0.3
    return (sweep + bp(_noise(n, rng), 400, 7000) * 0.4) * (t / d) ** 2


def sfx_clock(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    t = 0.1
    while t < d:
        k = int(0.04 * SR)
        click = hp(_noise(k, rng), 1500) * np.exp(-np.arange(k) / SR * 180)
        place(out, click * 0.9, t)
        t += 1.0
    return out


def sfx_room_tone(d, rng):
    n = int(d * SR)
    return lp(_noise(n, rng), 300, 2) * 0.35 + 0.02 * np.sin(2 * np.pi * 50 * np.arange(n) / SR)


def sfx_city(d, rng):
    n = int(d * SR)
    x = lp(_noise(n, rng), 400, 2) * 0.5 + bp(_noise(n, rng), 300, 2500) * 0.15 * (0.6 + 0.4 * np.sin(np.arange(n) / SR * 0.4))
    for t in rng.uniform(0, d, int(d / 3)):  # distant horns/engines
        k = int(0.6 * SR)
        place(x, osc(rng.uniform(180, 330), k, "saw") * 0.03 * env(k, 0.05, 0.1, 0.6, 0.3), t)
    return x * 1.5


def sfx_fire(d, rng):
    n = int(d * SR)
    x = lp(_noise(n, rng), 500) * 0.2
    for t in rng.uniform(0, d, int(d * 25)):
        k = int(rng.uniform(0.003, 0.02) * SR)
        place(x, hp(_noise(k, rng), 1200) * rng.uniform(0.2, 1.0) * np.exp(-np.arange(k) / k * 4), t)
    return x * 1.2


def sfx_knock(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    for t in (0.1, 0.42, 0.74):
        k = int(0.18 * SR)
        thump = (lp(_noise(k, rng), 700) * 0.6 + kick(k, 190, 110, 0.18)) * np.exp(-np.arange(k) / SR * 20)
        place(out, thump, t)
    return out


def sfx_phone(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    t = 0.05
    while t < d - 0.3:
        k = int(0.22 * SR)
        place(out, np.sin(2 * np.pi * 180 * np.arange(k) / SR) * (1 + osc(40, k, "square")) * 0.4 * env(k, 0.005, 0.02, 0.9, 0.02), t)
        t += 0.5
    return out


def sfx_shutter(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    for t, g in ((0.02, 1.0), (0.09, 0.7)):
        k = int(0.03 * SR)
        place(out, hp(_noise(k, rng), 800) * np.exp(-np.arange(k) / SR * 120) * g, t)
    return out


def sfx_birds(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    for t in rng.uniform(0, d - 0.5, int(d * 1.2)):
        k = int(rng.uniform(0.08, 0.2) * SR)
        f = rng.uniform(2200, 4200) * (1 + 0.35 * np.sin(np.arange(k) / k * np.pi * rng.uniform(1, 3)))
        place(out, np.sin(2 * np.pi * np.cumsum(f) / SR) * env(k, 0.01, 0.03, 0.7, 0.04) * 0.25, t)
    return out


def sfx_waves(d, rng):
    n = int(d * SR)
    x = lp(_noise(n, rng), 1200)
    lfo = 0.55 + 0.45 * np.sin(2 * np.pi * np.arange(n) / SR / 7.5)
    return x * lfo * 2.2


def sfx_water_drip(d, rng):
    n = int(d * SR)
    out = np.zeros(n)
    for t in rng.uniform(0.1, d - 0.3, max(1, int(d * 0.8))):
        k = int(0.25 * SR)
        f = 900 + 600 * np.exp(-np.arange(k) / SR * 18)
        place(out, np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-np.arange(k) / SR * 16) * 0.5, t)
    return reverb(out, 0.3)


SFX = {"rain": sfx_rain, "wind": sfx_wind, "thunder": sfx_thunder, "heartbeat": sfx_heartbeat, "footsteps": sfx_footsteps, "whoosh": sfx_whoosh,
       "impact": sfx_impact, "riser": sfx_riser, "clock": sfx_clock, "room_tone": sfx_room_tone, "city": sfx_city, "fire": sfx_fire, "knock": sfx_knock,
       "phone": sfx_phone, "shutter": sfx_shutter, "birds": sfx_birds, "waves": sfx_waves, "drip": sfx_water_drip}


def list_sfx(_p=None, _progress=None):
    return {"sfx": sorted(SFX), "styles": sorted(STYLES)}


def sfx(p, progress=None):
    """params: name, seconds, seed, out."""
    import soundfile as sf
    name = p["name"]
    if name not in SFX:
        raise ValueError(f"Unknown sound effect '{name}'. Choose from: {', '.join(sorted(SFX))}")
    d = float(p.get("seconds", 3))
    rng = np.random.default_rng(int(p.get("seed", 3)))
    x = SFX[name](d, rng)[: int(d * SR)]
    x = np.pad(x, (0, max(0, int(d * SR) - len(x))))
    x = fade_edges(x, 0.01 if name in ("impact", "knock", "shutter", "thunder") else 0.25, 0.05 if name in ("impact", "knock", "shutter") else 0.4)
    peak = float(np.max(np.abs(x))) or 1.0
    x = x / peak * 0.8
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    sf.write(p["out"], x.astype(np.float32), SR, subtype="PCM_16")
    return {"path": p["out"], "name": name, "seconds": round(len(x) / SR, 2), "method": "procedural synthesis (non-neural)"}
