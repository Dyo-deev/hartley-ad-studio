"""Cloud Ultra Studio AI worker.

A long-lived process the Node engine talks to over JSON lines on stdin/stdout.
Requests: {"id", "method": "module.function", "params": {...}}   (also {"cancel": true})
Replies:  {"id", "type": "progress"|"result"|"error", ...}
Models stay loaded between calls and are dropped by "unload" or when the engine needs the memory."""
import importlib
import json
import os
import queue
import sys
import threading
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402

_real_stdout = sys.stdout
sys.stdout = sys.stderr  # libraries must not corrupt the protocol channel
_out_lock = threading.Lock()


def send(obj):
    with _out_lock:
        _real_stdout.write(json.dumps(obj) + "\n")
        _real_stdout.flush()


ALLOWED = {"image", "motion", "speech", "faces", "synth", "video", "enhance", "media", "lipsync"}
HEAVY = {"image", "video", "lipsync"}  # big samplers: never keep other models loaded next to them
inbox = queue.Queue()


def reader():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        if msg.get("cancel"):
            common.CANCEL.set()
            continue
        inbox.put(msg)
    inbox.put(None)


def handle(msg):
    rid = msg["id"]
    method = msg["method"]
    params = msg.get("params") or {}
    common.CANCEL.clear()
    try:
        if method == "ping":
            send({"id": rid, "type": "result", "result": {"pid": os.getpid(), "rssMB": common.rss_mb()}})
            return
        if method == "unload":
            for name in ALLOWED:
                mod = sys.modules.get(name)
                if mod is not None and hasattr(mod, "unload"):
                    mod.unload()
            common.release_memory()
            send({"id": rid, "type": "result", "result": {"rssMB": common.rss_mb()}})
            return
        mod_name, _, fn_name = method.partition(".")
        if mod_name not in ALLOWED or not fn_name or fn_name.startswith("_"):
            raise ValueError(f"Unknown method {method}")
        # Memory policy: the image sampler and the other models never stay resident together.
        for other in list(ALLOWED):
            m = sys.modules.get(other)
            if m is None or other == mod_name or not hasattr(m, "unload"):
                continue
            if mod_name in HEAVY or other in HEAVY:
                m.unload()
        common.release_memory()
        fn = getattr(importlib.import_module(mod_name), fn_name)
        progress = common.Progress(lambda d: send({"id": rid, "type": "progress", **d}))
        result = fn(params, progress)
        send({"id": rid, "type": "result", "result": result, "rssMB": common.rss_mb()})
    except common.Cancelled as e:
        send({"id": rid, "type": "error", "error": str(e), "cancelled": True})
    except MemoryError:
        send({"id": rid, "type": "error", "error": "Out of memory inside the AI worker."})
    except Exception as e:  # noqa: BLE001
        send({"id": rid, "type": "error", "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-1500:]})
    finally:
        common.release_memory()


def main():
    threading.Thread(target=reader, daemon=True).start()
    send({"type": "ready", "pid": os.getpid()})
    while True:
        msg = inbox.get()
        if msg is None:
            break
        handle(msg)


if __name__ == "__main__":
    main()
