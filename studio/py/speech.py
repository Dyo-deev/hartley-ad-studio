"""Text-to-speech (Kokoro-82M, Apache-2.0) and speech-to-text with word timings (faster-whisper, MIT)."""
import difflib
import os
import re
import time

from common import model_path

_tts = None
_asr = None


def _kokoro():
    global _tts
    if _tts is None:
        from kokoro_onnx import Kokoro
        import onnxruntime as ort
        base = model_path("kokoro-v1.0")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = int(os.environ.get("STUDIO_THREADS", os.cpu_count() or 1))
        sess = ort.InferenceSession(os.path.join(base, "kokoro-v1.0.onnx"), sess_options=opts, providers=["CPUExecutionProvider"])
        _tts = Kokoro.from_session(sess, os.path.join(base, "voices-v1.0.bin"))
    return _tts


def voices(_params=None, _progress=None):
    return {"voices": sorted(_kokoro().get_voices())}


def synthesize(p, progress):
    """params: text, voice, speed, lang, out. Writes a 24 kHz mono WAV."""
    import numpy as np
    import soundfile as sf
    k = _kokoro()
    text = re.sub(r"\s+", " ", p["text"]).strip()
    if not text:
        raise ValueError("There is no text to speak.")
    t0 = time.time()
    samples, sr = k.create(text, voice=p.get("voice", "af_heart"), speed=float(p.get("speed", 1.0)), lang=p.get("lang", "en-us"))
    # Trim long leading/trailing silence but keep a natural breath at the ends.
    thr = 0.005
    idx = np.where(np.abs(samples) > thr)[0]
    if len(idx):
        a = max(0, idx[0] - int(0.08 * sr))
        b = min(len(samples), idx[-1] + int(0.25 * sr))
        samples = samples[a:b]
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    sf.write(p["out"], samples, sr)
    return {"path": p["out"], "duration": round(len(samples) / sr, 3), "sampleRate": sr, "seconds": round(time.time() - t0, 2)}


def synthesize_many(p, progress):
    """params: segments[{text, voice, speed, lang}], gap, out. Speaks each segment with its own voice and joins them."""
    import numpy as np
    import soundfile as sf
    k = _kokoro()
    gap = float(p.get("gap", 0.28))
    parts, spans, t = [], [], 0.0
    segs = [s for s in p["segments"] if re.sub(r"\s+", " ", s.get("text", "")).strip()]
    if not segs:
        raise ValueError("There is no text to speak.")
    for i, seg in enumerate(segs):
        progress(100.0 * i / len(segs), f"Speaking {i + 1}/{len(segs)}")
        text = re.sub(r"\s+", " ", seg["text"]).strip()
        samples, sr = k.create(text, voice=seg.get("voice", "af_heart"), speed=float(seg.get("speed", 1.0)), lang=seg.get("lang", "en-us"))
        idx = np.where(np.abs(samples) > 0.005)[0]
        if len(idx):
            samples = samples[max(0, idx[0] - int(0.06 * sr)): min(len(samples), idx[-1] + int(0.2 * sr))]
        if parts:
            parts.append(np.zeros(int(gap * sr), dtype=samples.dtype))
            t += gap
        spans.append({"start": round(t, 3), "end": round(t + len(samples) / sr, 3), "voice": seg.get("voice")})
        parts.append(samples)
        t += len(samples) / sr
    audio = np.concatenate(parts)
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    sf.write(p["out"], audio, sr)
    return {"path": p["out"], "duration": round(len(audio) / sr, 3), "sampleRate": sr, "spans": spans}


def _whisper():
    global _asr
    if _asr is None:
        from faster_whisper import WhisperModel
        _asr = WhisperModel(model_path("faster-whisper-base.en"), device="cpu", compute_type="int8", cpu_threads=int(os.environ.get("STUDIO_THREADS", os.cpu_count() or 1)))
    return _asr


def _load_16k(path):
    """Decode to 16 kHz mono float32 without PyAV (avoids a PyAV/faster-whisper version mismatch)."""
    import numpy as np
    import soundfile as sf
    data, sr = sf.read(path, dtype="float32", always_2d=True)
    data = data.mean(axis=1)
    if sr != 16000:
        n = int(round(len(data) * 16000 / sr))
        data = np.interp(np.linspace(0, len(data) - 1, n), np.arange(len(data)), data).astype("float32")
    return data


def transcribe(p, progress):
    """params: path. Returns text and word timings as heard in the audio."""
    segments, info = _whisper().transcribe(_load_16k(p["path"]), language="en", word_timestamps=True, beam_size=1, vad_filter=False, condition_on_previous_text=False)
    words, text = [], []
    for seg in segments:
        text.append(seg.text.strip())
        for w in seg.words or []:
            words.append({"w": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3), "p": round(float(w.probability), 3)})
    return {"text": " ".join(text).strip(), "words": words, "duration": round(info.duration, 3)}


def _norm(w):
    return re.sub(r"[^a-z0-9']", "", w.lower())


def align(p, progress):
    """Give every word of the script a start/end time, using what Whisper heard.

    params: path, text, duration (optional). Words Whisper missed are spaced evenly between heard neighbours,
    so captions always show the script's own spelling.
    """
    heard = transcribe({"path": p["path"]}, progress)
    script = [w for w in re.findall(r"\S+", p["text"])]
    sn = [_norm(w) for w in script]
    hn = [_norm(w["w"]) for w in heard["words"]]
    sm = difflib.SequenceMatcher(a=sn, b=hn, autojunk=False)
    times = [None] * len(script)
    matched = 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                hw = heard["words"][j1 + k]
                times[i1 + k] = [hw["start"], hw["end"]]
                matched += 1
        elif tag == "replace" and (i2 - i1) == (j2 - j1):
            for k in range(i2 - i1):
                hw = heard["words"][j1 + k]
                times[i1 + k] = [hw["start"], hw["end"]]
                matched += 1
    dur = float(p.get("duration") or heard["duration"])
    # Fill gaps by even spacing between known neighbours.
    i = 0
    while i < len(times):
        if times[i] is None:
            j = i
            while j < len(times) and times[j] is None:
                j += 1
            lo = times[i - 1][1] if i > 0 else 0.0
            hi = times[j][0] if j < len(times) else dur
            n = j - i
            step = max(0.0, (hi - lo)) / n if n else 0
            for k in range(n):
                times[i + k] = [round(lo + k * step, 3), round(lo + (k + 1) * step, 3)]
            i = j
        else:
            i += 1
    words = [{"w": script[k], "start": times[k][0], "end": max(times[k][1], times[k][0] + 0.05)} for k in range(len(script))]
    return {"words": words, "matched": matched, "total": len(script), "heard": heard["text"], "coverage": round(matched / max(1, len(script)), 3)}


def unload():
    global _tts, _asr
    _tts = None
    _asr = None
