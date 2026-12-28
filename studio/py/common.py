"""Shared helpers for the Cloud Ultra Studio AI worker."""
import gc
import os
import threading
import time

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
