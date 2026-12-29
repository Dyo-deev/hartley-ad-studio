"""Checks and prepares files the user uploads. Everything is re-encoded, so nothing from the original container is trusted."""
import os
import subprocess

from framepipe import FFMPEG, probe


def _run(args):
    r = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", *args], capture_output=True, text=True)
    if r.returncode != 0:
        raise ValueError("This file could not be read: " + (r.stderr.strip().splitlines() or ["unknown format"])[-1][:200])


def image(p, _progress):
    """Any readable picture -> RGB PNG (turned upright, at most 2048 px on the long side) and a thumbnail."""
    from PIL import Image, ImageOps, UnidentifiedImageError
    Image.MAX_IMAGE_PIXELS = 80_000_000
    try:
        with Image.open(p["path"]) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((2048, 2048), Image.LANCZOS)
            if min(im.size) < 200:
                raise ValueError(f"This picture is too small ({im.width}x{im.height}). Use one with at least 200 pixels on each side.")
            im.save(p["out"])
            width, height = im.size
            im.thumbnail((480, 480), Image.LANCZOS)
            im.save(p["thumb"], quality=86)
    except UnidentifiedImageError:
        raise ValueError("This picture format is not supported. Use JPEG, PNG or WebP.") from None
    return {"width": width, "height": height}


def video(p, progress):
    """Any clip FFmpeg can read -> H.264 MP4 without sound, at most 1080x1920 and 60 fps, plus a thumbnail."""
    try:
        w, h, fps, seconds = probe(p["path"])
    except Exception:  # noqa: BLE001
        raise ValueError("This file has no video in it, or the format is not supported.") from None
    limit = float(p.get("maxSeconds", 180))
    if seconds > limit + 0.5:
        raise ValueError(f"This clip is {seconds:.0f} seconds long; the limit is {limit:.0f} seconds. Trim it first.")
    progress(10, "Converting the clip")
    _run(["-i", p["path"], "-map", "0:v:0", "-an", "-map_metadata", "-1", "-vf",
          "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)':flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p",
          "-r", str(min(60, round(fps or 30, 3))), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-movflags", "+faststart", p["out"]])
    w, h, fps, seconds = probe(p["out"])
    _run(["-ss", f"{seconds / 3:.3f}", "-i", p["out"], "-frames:v", "1", "-update", "1", "-vf", "scale=480:480:force_original_aspect_ratio=decrease", p["thumb"]])
    has_audio = bool(subprocess.run([os.path.join(os.path.dirname(FFMPEG), "ffprobe") if os.path.dirname(FFMPEG) else "ffprobe", "-v", "error", "-select_streams", "a:0",
                                     "-show_entries", "stream=index", "-of", "csv=p=0", p["path"]], capture_output=True, text=True).stdout.strip())
    if has_audio and p.get("audioOut"):
        _run(["-i", p["path"], "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-ar", "48000", "-ac", "2", p["audioOut"]])
    return {"width": w, "height": h, "fps": round(fps, 3), "seconds": round(seconds, 3), "hasAudio": has_audio and bool(p.get("audioOut"))}


def audio(p, _progress):
    """Any sound file -> 48 kHz stereo WAV."""
    limit = float(p.get("maxSeconds", 600))
    _run(["-i", p["path"], "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-t", str(limit), "-ar", "48000", "-ac", str(int(p.get("channels", 2))), p["out"]])
    import soundfile as sf
    info = sf.info(p["out"])
    if info.duration < 0.2:
        raise ValueError("This sound file is empty.")
    return {"seconds": round(info.duration, 3)}


def frame(p, _progress):
    """Save one frame of a clip as a picture (to continue a clip from where it ends, or as a poster)."""
    at = p.get("at", 0)
    seek = ["-sseof", "-0.15"] if at == "last" else ["-ss", f"{float(at):.3f}"]
    _run([*seek, "-i", p["path"], "-frames:v", "1", "-update", "1", "-q:v", "2", p["out"]])
    return {"path": p["out"]}
