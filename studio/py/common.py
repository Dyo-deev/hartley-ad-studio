"""Shared helpers for the Cloud Ultra Studio AI worker."""
import gc
import os
import sys
import threading
import time

# OpenVINO's converter reports usage statistics to its makers when this optional package is present. The studio works
# privately on the user's computer, so the package is hidden before OpenVINO is ever imported.
sys.modules["openvino_telemetry"] = None

HOME = os.environ.get("STUDIO_HOME", os.path.expanduser("~/.cache/cloud-ultra-studio"))
MODELS = os.path.join(HOME, "models")

CANCEL = threading.Event()


class Cancelled(Exception):
    pass


def check_cancel():
    if CANCEL.is_set():
        raise Cancelled("Cancelled by the user.")


def model_path(*parts):
    return os.path.join(MODELS, *parts)


def threads():
    return max(1, int(os.environ.get("STUDIO_THREADS", os.cpu_count() or 1)))


def openvino_config(hyper=True, **extra):
    """
    Settings for OpenVINO on the processor. It leaves half of the processors idle when they come in pairs that share a
    core, which is also how many virtual machines present real ones. Using all of them was 1.5 times faster here.
    """
    return {"INFERENCE_NUM_THREADS": threads(), "ENABLE_HYPER_THREADING": hyper, "NUM_STREAMS": 1, "INFERENCE_PRECISION_HINT": "f32", **extra}


def release_memory():
    """Give memory back after a heavy job."""
    gc.collect()
    try:
        import torch
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass
    try:  # return freed heap pages to the OS (glibc)
        import ctypes
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:
        pass


def rss_mb():
    try:
        with open("/proc/self/status") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) // 1024
    except Exception:
        pass
    return 0


class Progress:
    """Callable used by modules to report progress back to the engine."""

    def __init__(self, emit):
        self.emit = emit
        self.t0 = time.time()

    def __call__(self, pct, message=""):
        self.emit({"pct": max(0, min(100, round(float(pct), 1))), "message": message, "elapsed": round(time.time() - self.t0, 1)})
