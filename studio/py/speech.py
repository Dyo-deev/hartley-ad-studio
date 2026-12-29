"""Text-to-speech (Kokoro-82M, Apache-2.0) and speech-to-text with word timings (faster-whisper, MIT)."""
import difflib
import os
import re
import time

from common import model_path

_tts = None
_asr = None


LENGTHS = "/encoder/Round_output_0"  # inside the voice model: how many steps every sound lasts
PAUSES = set('.,!?:;…—“”"()«» ')  # symbols of the voice model that are not sounds


def _with_lengths(path):
    """The voice model works out how long every sound lasts, but keeps that number to itself. Here it gets one more exit,
    in memory only (the file stays as it is). With it, every word has its exact time, in every language."""
    def field(number, data):
        size, head = len(data), bytearray([(number << 3) | 2])
        while size > 127:
            head.append(size & 127 | 128)
            size >>= 7
        head.append(size)
        return bytes(head) + data
    text = lambda number, value: field(number, value.encode())
    node = text(1, LENGTHS) + text(2, "duration") + text(3, "studio_duration") + text(4, "Identity")
    exit_ = text(1, "duration") + field(2, field(1, b"\x08\x01"))  # a list of ordinary numbers
    with open(path, "rb") as f:
        return f.read() + field(7, field(1, node) + field(12, exit_))  # a second piece of the graph is added to the first


def _kokoro():
    global _tts
    if _tts is None:
        from kokoro_onnx import Kokoro
        import onnxruntime as ort
        base = model_path("kokoro-v1.0")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = int(os.environ.get("STUDIO_THREADS", os.cpu_count() or 1))
        path = os.path.join(base, "kokoro-v1.0.onnx")
        try:
            sess = ort.InferenceSession(_with_lengths(path), sess_options=opts, providers=["CPUExecutionProvider"])
        except Exception:  # another build of the model: it still speaks, word times are then estimated
            sess = ort.InferenceSession(path, sess_options=opts, providers=["CPUExecutionProvider"])
        _tts = Kokoro.from_session(sess, os.path.join(base, "voices-v1.0.bin"))
    return _tts


def voices(_params=None, _progress=None):
    return {"voices": sorted(_kokoro().get_voices())}


def _letters(word):
    return max(1, len(re.sub(r"[\W_]", "", word)))


def _share(words, start, end):
    """Words over a stretch of time, each as long as its letters."""
    total, t, out = sum(map(_letters, words)), start, []
    for w in words:
        d = (end - start) * _letters(w) / total
        out.append({"w": w, "start": t, "end": t + d})
        t += d
    return out


def _clauses(items, text_of):
    """Split at the marks that both the text and its sounds keep."""
    out, cur = [], []
    for it in items:
        cur.append(it)
        if re.search(r"[.!?…;:,][\"”»)]*$", text_of(it)):
            out.append(cur)
            cur = []
    return out + ([cur] if cur else [])


def _word_times(text, parts, sounds, marks, count=lambda word: 1):
    """[{w, start, end}] for the written words, from the time of every sound. None when the two cannot be matched.
    `count(word)`: how many spoken words a written one becomes ("1234" is said as six)."""
    groups, j = [], 0  # one group of sounds per space: [start, end] of its real sounds, or None for a lone mark
    for group in sounds.split(" "):
        span = None
        for c in group:
            while j < len(marks) and marks[j].phoneme == " " and c != " ":
                j += 1
            if j >= len(marks):
                return None
            if marks[j].phoneme != c:
                continue  # a symbol the voice model does not know was left out
            if c not in PAUSES:
                span = [marks[j].start if span is None else span[0], marks[j].end]
            j += 1
        groups.append((group, span))
    if parts is not None:  # our own reading: every written piece knows its groups
        out, g = [], 0
        for written, piece in parts:
            spans = [span for _, span in groups[g:g + len(piece.split(" "))] if span]
            g += len(piece.split(" "))
            if spans:
                out.append({"w": written, "start": spans[0][0], "end": spans[-1][1]})
            elif out:
                out[-1]["w"] += written
        return out
    spoken = [x for x in groups if x[1]]
    words = text.split(" ")
    if not spoken or not words:
        return None
    a, b = _clauses(words, lambda w: w), _clauses([x for x in groups if x[0]], lambda x: x[0])
    if len(a) != len(b) or any(not any(x[1] for x in cb) for cb in b):
        return _share(words, spoken[0][1][0], spoken[-1][1][1])
    out = []
    for ca, cb in zip(a, b):
        timed = [x[1] for x in cb if x[1]]
        sizes = [1] * len(ca) if len(ca) == len(timed) else [count(w) for w in ca]
        if sum(sizes) != len(timed):
            out += _share(ca, timed[0][0], timed[-1][1])
            continue
        at = 0
        for w, n in zip(ca, sizes):
            if n:
                out.append({"w": w, "start": timed[at][0], "end": timed[at + n - 1][1]})
            elif out:
                out[-1]["w"] += " " + w  # a sign that is not said
            at += n
    return out


def _say(text, voice, speed, lang, before, after):
    """Speak one text. Returns the samples, the sample rate and the times of its words (None when they are unknown).
    `before` and `after`: seconds of quiet kept around the voice."""
    import numpy as np
    import pronounce
    k = _kokoro()
    text = re.sub(r"\s+", " ", text).strip()
    parts = pronounce.parts(text, lang, lambda words: k.tokenizer.phonemize(words, "en-us"))
    sounds = " ".join(" ".join(p for _, p in parts).split()) if parts is not None else " ".join(k.tokenizer.phonemize(text, lang).split())
    sounds = "".join(c for c in sounds if c in k.tokenizer.vocab)
    if not sounds.strip():
        raise ValueError("There is nothing to say in this text.")
    if k.has_timings:
        samples, sr, marks = k.create_timed(sounds, voice=voice, speed=speed, lang=lang, is_phonemes=True)
        said = lambda word: len(k.tokenizer.phonemize(word, lang).split()) if re.search(r"[\d&%$€£@+=#/]", word) else 1
        words = _word_times(text, parts, sounds, marks, said)
    else:
        samples, sr = k.create(sounds, voice=voice, speed=speed, lang=lang, is_phonemes=True)
        words = None
    if words:  # the last sound before a pause is given part of that pause: a word ends where its sound ends
        step = sr // 100
        level = np.sqrt((samples[: len(samples) // step * step].reshape(-1, step) ** 2).mean(1))
        heard = level > level.max() * 0.03
        for w in words:
            a, b = int(w["start"] * 100), min(len(heard), int(np.ceil(w["end"] * 100)))
            on = np.where(heard[a:b])[0]
            if len(on) and (a + on[-1] + 1) / 100 < w["end"]:
                w["end"] = max(w["start"] + 0.05, (a + on[-1] + 1) / 100)
    loud = np.where(np.abs(samples) > 0.005)[0]
    if len(loud):
        a = max(0, loud[0] - int(before * sr))
        samples = samples[a: min(len(samples), loud[-1] + int(after * sr))]
        if words:
            length = len(samples) / sr
            words = [{"w": w["w"], "start": round(min(length, max(0.0, w["start"] - a / sr)), 3), "end": round(min(length, max(0.0, w["end"] - a / sr)), 3)} for w in words]
    return samples, sr, words


def synthesize(p, progress):
    """params: text, voice, speed, lang, out. Writes a 24 kHz mono WAV."""
    import soundfile as sf
    if not re.sub(r"\s+", " ", p["text"]).strip():
        raise ValueError("There is no text to speak.")
    t0 = time.time()
    samples, sr, words = _say(p["text"], p.get("voice", "af_heart"), float(p.get("speed", 1.0)), p.get("lang", "en-us"), 0.08, 0.25)
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    sf.write(p["out"], samples, sr)
    return {"path": p["out"], "duration": round(len(samples) / sr, 3), "sampleRate": sr, "seconds": round(time.time() - t0, 2), "words": words}


def synthesize_many(p, progress):
    """params: segments[{text, voice, speed, lang}], gap, out. Speaks each segment with its own voice and joins them."""
    import numpy as np
    import soundfile as sf
    gap = float(p.get("gap", 0.28))
    parts, spans, words, t = [], [], [], 0.0
    segs = [s for s in p["segments"] if re.sub(r"\s+", " ", s.get("text", "")).strip()]
    if not segs:
        raise ValueError("There is no text to speak.")
    for i, seg in enumerate(segs):
        progress(100.0 * i / len(segs), f"Speaking {i + 1}/{len(segs)}")
        samples, sr, timed = _say(seg["text"], seg.get("voice", "af_heart"), float(seg.get("speed", 1.0)), seg.get("lang", "en-us"), 0.06, 0.2)
        if parts:
            parts.append(np.zeros(int(gap * sr), dtype=samples.dtype))
            t += gap
        spans.append({"start": round(t, 3), "end": round(t + len(samples) / sr, 3), "voice": seg.get("voice")})
        words = None if words is None or timed is None else words + [{"w": w["w"], "start": round(w["start"] + t, 3), "end": round(w["end"] + t, 3)} for w in timed]
        parts.append(samples)
        t += len(samples) / sr
    audio = np.concatenate(parts)
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    sf.write(p["out"], audio, sr)
    return {"path": p["out"], "duration": round(len(audio) / sr, 3), "sampleRate": sr, "spans": spans, "words": words}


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
