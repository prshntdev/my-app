#!/usr/bin/env python3
"""
Pixy Bridge - local HTTP service to control an EMEET Pixy from Bitfocus Companion (Windows).

Install:   pip install hidapi opencv-python
Run:       python pixy_bridge.py
Test:      open http://127.0.0.1:8765/status in a browser

HID commands (tracking, privacy, gesture, audio) come from community reverse
engineering of EMEET Studio traffic (gist by branzo, forked from rm1138).
They are unofficial and untested on every firmware. Pan/tilt/zoom use standard
UVC controls through DirectShow (via OpenCV).

Companion (Generic: HTTP Requests, base URL http://127.0.0.1:8765):
  Press   -> GET /move/left?speed=40
  Release -> GET /stop
Turn on "repeat while held" on the press action if you want a short deadman.
"""
import argparse
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VID, PID = 0x328F, 0x00C0          # EMEET Pixy (328f:00c0)
REPORT_LEN = 32                    # HID report incl. report ID 0x09
PAN_MIN, PAN_MAX = -150.0, 150.0
TILT_MIN, TILT_MAX = -90.0, 90.0
ZOOM_MIN, ZOOM_MAX = 100.0, 150.0
TICK = 0.05                        # movement loop: 20 steps per second
PRESET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pixy_presets.json")


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# ---------------------------------------------------------------- HID ----
class PixyHID:
    def __init__(self):
        self.lock = threading.Lock()
        self.dev = None

    @staticmethod
    def _frame(*b):
        return list(b) + [0] * (REPORT_LEN - len(b))

    def send(self, *b):
        import hid
        data = self._frame(*b)
        with self.lock:
            if self.dev is not None:
                if self.dev.write(data) >= 0:
                    return
                self.dev.close()
                self.dev = None
            infos = hid.enumerate(VID, PID)
            if not infos:
                raise RuntimeError("Pixy HID device not found")
            # vendor-defined interface first
            infos.sort(key=lambda d: 0 if d.get("usage_page", 0) >= 0xFF00 else 1)
            for info in infos:
                dev = hid.device()
                try:
                    dev.open_path(info["path"])
                    if dev.write(data) >= 0:
                        self.dev = dev
                        return
                    dev.close()
                except Exception:
                    pass
            raise RuntimeError("Could not write to any Pixy HID interface")

    def _set(self, setcmd, ackcmd):
        self.send(*setcmd)
        time.sleep(0.2)
        self.send(*ackcmd)

    def tracking(self, mode):  # 0 idle, 1 track, 2 privacy
        self._set((0x09, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, mode),
                  (0x09, 0x01, 0x01, 0x01))

    def auto_privacy(self, seconds):
        self._set((0x09, 0x02, 0x01, 0x00, 0x00, 0x04, 0x00, 0x04, clamp(int(seconds), 0, 255)),
                  (0x09, 0x02, 0x01, 0x01))

    def gesture(self, on):
        self._set((0x09, 0x04, 0x02, 0x00, 0x00, 0x02, 0x00, 0x02, 0x02, 1 if on else 0),
                  (0x09, 0x04, 0x02, 0x01, 0x00, 0x01, 0x00, 0x01, 0x02))

    def audio(self, mode):  # 1 noise cancel, 2 live, 3 original
        self._set((0x09, 0x05, 0x00, 0x03, 0x00, 0x01, 0x00, 0x01, mode),
                  (0x09, 0x05, 0x00, 0x04))


# ---------------------------------------------------------------- PTZ ----
class PixyPTZ:
    def __init__(self, index, invert_pan=False, invert_tilt=False):
        self.index = index
        self.sign_pan = -1 if invert_pan else 1
        self.sign_tilt = -1 if invert_tilt else 1
        self.cap = None
        self.cv2 = None
        self.lock = threading.Lock()
        self.pan, self.tilt, self.zoom = 0.0, 0.0, 100.0

    def _ensure(self):
        if self.cap is not None:
            return
        import cv2
        self.cv2 = cv2
        cap = cv2.VideoCapture(self.index, cv2.CAP_DSHOW)
        if not cap.isOpened():
            raise RuntimeError(
                "Could not open camera index %d. Another app may hold it, "
                "or try --camera 1." % self.index)
        self.cap = cap

    def goto(self, pan=None, tilt=None, zoom=None):
        with self.lock:
            self._ensure()
            if pan is not None:
                self.pan = clamp(pan, PAN_MIN, PAN_MAX)
                self.cap.set(self.cv2.CAP_PROP_PAN, self.pan * self.sign_pan)
            if tilt is not None:
                self.tilt = clamp(tilt, TILT_MIN, TILT_MAX)
                self.cap.set(self.cv2.CAP_PROP_TILT, self.tilt * self.sign_tilt)
            if zoom is not None:
                self.zoom = clamp(zoom, ZOOM_MIN, ZOOM_MAX)
                self.cap.set(self.cv2.CAP_PROP_ZOOM, self.zoom)

    def nudge(self, dp, dt, dz):
        self.goto(
            self.pan + dp if dp else None,
            self.tilt + dt if dt else None,
            self.zoom + dz if dz else None,
        )

    def state(self):
        return {"pan": round(self.pan, 1), "tilt": round(self.tilt, 1), "zoom": round(self.zoom, 1)}


class Mover(threading.Thread):
    """Continuous movement while a button is held, with a deadman stop."""

    def __init__(self, ptz, deadman):
        super().__init__(daemon=True)
        self.ptz = ptz
        self.deadman = deadman
        self.vel = [0.0, 0.0, 0.0]  # pan deg/s, tilt deg/s, zoom units/s
        self.last = 0.0
        self.lock = threading.Lock()
        self.error = None

    def command(self, vp, vt, vz):
        with self.lock:
            self.vel = [vp, vt, vz]
            self.last = time.time()

    def stop(self):
        self.command(0.0, 0.0, 0.0)

    def run(self):
        while True:
            time.sleep(TICK)
            with self.lock:
                v = list(self.vel)
                if any(v) and self.deadman and time.time() - self.last > self.deadman:
                    self.vel = [0.0, 0.0, 0.0]
                    continue
            if any(v):
                try:
                    self.ptz.nudge(v[0] * TICK, v[1] * TICK, v[2] * TICK)
                    self.error = None
                except Exception as e:  # keep the loop alive
                    self.error = str(e)
                    self.stop()


# ---------------------------------------------------------------- app ----
DIRS = {
    "left": (-1, 0, 0), "right": (1, 0, 0), "up": (0, 1, 0), "down": (0, -1, 0),
    "upleft": (-1, 1, 0), "upright": (1, 1, 0), "downleft": (-1, -1, 0), "downright": (1, -1, 0),
    "zoomin": (0, 0, 1), "zoomout": (0, 0, -1),
}
TRACK = {"idle": 0, "track": 1, "privacy": 2}
AUDIO = {"nc": 1, "live": 2, "org": 3}


def load_presets():
    try:
        with open(PRESET_FILE) as f:
            return json.load(f)
    except Exception:
        return {}


def save_presets(p):
    with open(PRESET_FILE, "w") as f:
        json.dump(p, f, indent=2)


def make_handler(hid_dev, ptz, mover):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _reply(self, code, obj):
            body = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _handle(self):
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            parts = [p for p in u.path.split("/") if p]
            if not parts:
                return self._reply(200, {"ok": True, "routes": "see script header"})
            cmd, args = parts[0], parts[1:]
            try:
                if cmd == "move" and args and args[0] in DIRS:
                    speed = float(q.get("speed", 30))
                    d = DIRS[args[0]]
                    mover.command(d[0] * speed, d[1] * speed, d[2] * speed * 0.5)
                elif cmd == "stop":
                    mover.stop()
                elif cmd == "center":
                    mover.stop()
                    ptz.goto(0, 0, 100)
                elif cmd == "goto":
                    ptz.goto(*(float(q[k]) if k in q else None for k in ("pan", "tilt", "zoom")))
                elif cmd == "preset" and len(args) == 2 and args[0] == "save":
                    p = load_presets()
                    p[args[1]] = ptz.state()
                    save_presets(p)
                elif cmd == "preset" and len(args) == 1:
                    s = load_presets().get(args[0])
                    if not s:
                        return self._reply(404, {"ok": False, "error": "no such preset"})
                    mover.stop()
                    ptz.goto(s["pan"], s["tilt"], s["zoom"])
                elif cmd == "mode" and args and args[0] in TRACK:
                    hid_dev.tracking(TRACK[args[0]])
                elif cmd == "gesture" and args and args[0] in ("on", "off"):
                    hid_dev.gesture(args[0] == "on")
                elif cmd == "audio" and args and args[0] in AUDIO:
                    hid_dev.audio(AUDIO[args[0]])
                elif cmd == "autoprivacy" and args:
                    hid_dev.auto_privacy(int(args[0]))
                elif cmd != "status":
                    return self._reply(404, {"ok": False, "error": "unknown route"})
                return self._reply(200, {"ok": True, **ptz.state(), "move_error": mover.error})
            except Exception as e:
                return self._reply(500, {"ok": False, "error": str(e)})

        do_GET = _handle
        do_POST = _handle

    return H


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--camera", type=int, default=0, help="DirectShow camera index")
    ap.add_argument("--deadman", type=float, default=2.0, help="auto-stop seconds (0 = off)")
    ap.add_argument("--invert-pan", action="store_true")
    ap.add_argument("--invert-tilt", action="store_true")
    a = ap.parse_args()

    hid_dev = PixyHID()
    ptz = PixyPTZ(a.camera, a.invert_pan, a.invert_tilt)
    mover = Mover(ptz, a.deadman)
    mover.start()
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(hid_dev, ptz, mover))
    print("Pixy Bridge on http://127.0.0.1:%d  (Ctrl+C to quit)" % a.port)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
