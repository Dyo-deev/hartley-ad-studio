"""Raw RGB frames in and out of FFmpeg."""
import os
import subprocess

import numpy as np

FFMPEG = os.environ.get("FFMPEG_PATH", "ffmpeg")


class Writer:
    """Encodes uint8 RGB frames to H.264. High quality by default because the clip is graded and encoded again later."""

    def __init__(self, path, width, height, fps, crf=13, preset="fast", vf=None):
        self.path = path
        self.tmp = path + ".part.mp4"
        cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}", "-r", str(fps), "-i", "-", "-an",
               "-vf", ",".join(x for x in (vf, "scale=out_color_matrix=bt709:out_range=tv", "format=yuv420p") if x),
               "-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
               "-movflags", "+faststart", self.tmp]
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
        self.count = 0

    def write(self, frame):
        try:
            self.proc.stdin.write(np.ascontiguousarray(frame).tobytes())
        except BrokenPipeError:
            raise RuntimeError("FFmpeg stopped while encoding: " + self.proc.stderr.read().decode(errors="ignore")[-300:]) from None
        self.count += 1

    def close(self):
        self.proc.stdin.close()
        err = self.proc.stderr.read().decode(errors="ignore")
        if self.proc.wait() != 0:
            raise RuntimeError("FFmpeg could not encode the clip: " + err[-300:])
        os.replace(self.tmp, self.path)
        return self.count

    def abort(self):
        try:
            self.proc.kill()
            self.proc.wait()
        finally:
            if os.path.exists(self.tmp):
                os.remove(self.tmp)

    def __enter__(self):
        return self

    def __exit__(self, kind, _value, _tb):
        if kind is None:
            self.close()
        else:
            self.abort()


def probe(path):
    """(width, height, fps, seconds) using ffprobe next to ffmpeg."""
    exe = os.path.join(os.path.dirname(FFMPEG), "ffprobe") if os.path.dirname(FFMPEG) else "ffprobe"
    out = subprocess.run([exe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate:format=duration", "-of", "default=nw=1", path],
                         capture_output=True, text=True, check=True).stdout
    d = dict(line.split("=", 1) for line in out.strip().splitlines() if "=" in line)
    a, b = (d.get("avg_frame_rate", "0/1").split("/") + ["1"])[:2]
    return int(d["width"]), int(d["height"]), (float(a) / float(b) if float(b) else 0.0), float(d.get("duration") or 0)


def read_frames(path, width, height, fps=None, start=0.0, seconds=None, crop=True):
    """Yield uint8 RGB frames scaled to width x height."""
    fit = f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=lanczos,crop={width}:{height}" if crop else f"scale={width}:{height}:flags=lanczos"
    vf = (f"fps={fps}," if fps else "") + fit
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error"] + (["-ss", f"{start:.3f}"] if start else []) + ["-i", path] + (["-t", f"{seconds:.3f}"] if seconds else [])
    cmd += ["-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    size = width * height * 3
    try:
        while True:
            buf = p.stdout.read(size)
            if len(buf) < size:
                break
            yield np.frombuffer(buf, np.uint8).reshape(height, width, 3)
    finally:
        p.kill()
        p.wait()
