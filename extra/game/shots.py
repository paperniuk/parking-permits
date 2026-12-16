#!/usr/bin/env python3
"""Take the screenshots for the visual pass, with headless Chrome over CDP.

Run the server first, then:

    python3 extra/game/shots.py [url]

Writes extra/game/shots/screen-30.png (about 36 parked cars) and the four
phone states: play-green.png, play-red.png, play-ticket.png, play-paid.png.
Standard library only, including the little WebSocket client below.
"""

import base64
import json
import os
import socket
import sqlite3
import struct
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000").rstrip("/")
HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(HERE, "shots")
DB = os.path.join(HERE, "game.db")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
DEBUG_PORT = 9333

MODELS = ("Corolla", "Civic", "Yaris", "MT-07", "Focus", "320i", "Swift", "Ninja 400")
COLORS = ("White", "Black", "Red", "Blue", "Silver", "Grey")
MAKES = {"Corolla": "Toyota", "Civic": "Honda", "Yaris": "Toyota", "MT-07": "Yamaha",
         "Focus": "Ford", "320i": "BMW", "Swift": "Nissan", "Ninja 400": "Yamaha"}


# ---------- a minimal WebSocket client, because stdlib ----------

class WS:
    def __init__(self, host, port, path):
        self.sock = socket.create_connection((host, port))
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((
            f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        ).encode())
        head = b""
        while b"\r\n\r\n" not in head:
            head += self.sock.recv(4096)
        self.buf = head.split(b"\r\n\r\n", 1)[1]
        self._id = 0

    def _frame(self, opcode, payload):
        header = bytearray([0x80 | opcode])
        n = len(payload)
        mask = os.urandom(4)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header += struct.pack(">H", n)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", n)
        header += mask
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def _read(self, count):
        while len(self.buf) < count:
            chunk = self.sock.recv(262144)
            if not chunk:
                raise ConnectionError("chrome closed the socket")
            self.buf += chunk
        out, self.buf = self.buf[:count], self.buf[count:]
        return out

    def _recv(self):
        parts = []
        while True:
            b1, b2 = self._read(2)
            fin = b1 & 0x80
            opcode = b1 & 0x0F
            n = b2 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            payload = self._read(n) if n else b""
            if opcode == 0x9:  # ping -> pong
                self._frame(0xA, payload)
                continue
            if opcode == 0x8:
                raise ConnectionError("chrome closed the session")
            parts.append(payload)
            if fin:
                return b"".join(parts)

    def command(self, method, params=None):
        self._id += 1
        mid = self._id
        self._frame(0x1, json.dumps({"id": mid, "method": method,
                                     "params": params or {}}).encode())
        while True:
            msg = json.loads(self._recv())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})


def new_page(url="about:blank"):
    request = urllib.request.Request(
        f"http://127.0.0.1:{DEBUG_PORT}/json/new?{url}", method="PUT")
    try:
        with urllib.request.urlopen(request, timeout=10) as r:
            info = json.loads(r.read())
    except urllib.error.HTTPError:
        info = json.loads(urllib.request.urlopen(
            f"http://127.0.0.1:{DEBUG_PORT}/json/new?{url}", timeout=10).read())
    return WS("127.0.0.1", DEBUG_PORT, info["webSocketDebuggerUrl"].split(
        f"127.0.0.1:{DEBUG_PORT}", 1)[1])


# ---------- HTTP players for seeding and for the phone states ----------

class Player:
    def __init__(self):
        self.jar = CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def get(self, path):
        with self.opener.open(URL + path, timeout=10) as r:
            return json.loads(r.read())

    def post(self, path, body=None):
        data = json.dumps(body if body is not None else {}).encode()
        req = urllib.request.Request(URL + path, data=data,
                                     headers={"Content-Type": "application/json"})
        try:
            with self.opener.open(req, timeout=10) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            return json.loads(e.read())

    @property
    def cookie(self):
        for morsel in self.jar:
            if morsel.name == "findaspot_player":
                return morsel.value
        return None


def db_count(sql):
    conn = sqlite3.connect("file:" + DB + "?mode=ro", uri=True, timeout=5)
    try:
        return conn.execute(sql).fetchone()[0]
    finally:
        conn.close()


def eval_page(page, expression):
    """Run JS in the page and shout if the page threw."""
    result = page.command("Runtime.evaluate",
                          {"expression": expression, "awaitPromise": True})
    details = result.get("exceptionDetails")
    if details:
        print("  page error:", details.get("exception", {}).get("description", details))
    return result


def seed_cars(count=34):
    """Registered cars with a permit, parked where they fit.

    Bikes go to the moto lot; cars fill Building 7 first and then Dormitory 3,
    so the projector shot shows full lots and the phone states still find a
    free bay in Dormitory 3.
    """
    car_slots = {}
    cars = 0
    for i in range(count):
        if MODELS[i % len(MODELS)] in ("MT-07", "Ninja 400"):
            car_slots[i] = 2
        else:
            cars += 1
            car_slots[i] = 1 if cars <= 12 else (3 if cars <= 20 else 1)

    def one(index):
        player = Player()
        player.get("/api/me")
        model = MODELS[index % len(MODELS)]
        color = COLORS[index % len(COLORS)]
        make = MAKES[model]
        zone = car_slots[index]
        player.post("/api/register", {"make": make, "model": model,
                                      "color": color, "owner_id": index % 10 + 1})
        time.sleep(2.1)
        player.post("/api/buy", {"zone_id": zone})
        time.sleep(2.1)
        player.post("/api/park", {"zone_id": zone})

    threads = [threading.Thread(target=one, args=(i,)) for i in range(count)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    # the six seeded cars with a valid permit park in their own zone
    demo = [("DEMO-001", 1), ("DEMO-003", 1), ("DEMO-005", 2),
            ("DEMO-006", 3), ("DEMO-008", 2), ("DEMO-010", 3)]

    def one_demo(plate, zone):
        player = Player()
        player.get("/api/me")
        player.post("/api/take", {"plate_number": plate})
        time.sleep(2.1)
        player.post("/api/park", {"zone_id": zone})

    threads = [threading.Thread(target=one_demo, args=d) for d in demo]
    for t in threads:
        t.start()
    for t in threads:
        t.join()


def main():
    os.makedirs(SHOTS, exist_ok=True)
    reset = urllib.request.Request(
        URL + "/admin/reset", data=b"{}",
        headers={"Content-Type": "application/json", "X-Admin-Token": "testtoken"})
    try:
        urllib.request.urlopen(reset, timeout=20).read()
    except urllib.error.HTTPError as e:
        print(f"could not reset ({e.code}): the server needs ADMIN_TOKEN=testtoken")
        sys.exit(2)

    seed_cars()

    chrome = subprocess.Popen([
        CHROME, "--headless=new", "--disable-gpu", "--no-first-run",
        f"--remote-debugging-port={DEBUG_PORT}",
        "--user-data-dir=/tmp/chrome-shots", "--window-size=1920,1080",
        "about:blank",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{DEBUG_PORT}/json/version",
                                       timeout=2).read()
                break
            except Exception:
                time.sleep(0.3)

        # --- the projector, with about 36 cars parked
        page = new_page()
        page.command("Emulation.setDeviceMetricsOverride",
                     {"width": 1920, "height": 1080, "deviceScaleFactor": 1, "mobile": False})
        page.command("Page.navigate", {"url": URL + "/screen"})
        time.sleep(2.5)
        shot = page.command("Page.captureScreenshot", {"format": "png"})
        with open(os.path.join(SHOTS, "screen-30.png"), "wb") as f:
            f.write(base64.b64decode(shot["data"]))
        print("wrote shots/screen-30.png")

        # --- the phone, in each state
        page.command("Emulation.setDeviceMetricsOverride",
                     {"width": 390, "height": 844, "deviceScaleFactor": 1, "mobile": True})

        def phone(cookie, script, wait, name):
            page.command("Network.setCookie", {
                "name": "findaspot_player", "value": cookie,
                "url": URL, "path": "/", "httpOnly": True})
            page.command("Page.navigate", {"url": URL + "/play"})
            time.sleep(1.4)
            eval_page(page, script)
            time.sleep(wait)
            shot = page.command("Page.captureScreenshot", {"format": "png"})
            with open(os.path.join(SHOTS, name), "wb") as f:
                f.write(base64.b64decode(shot["data"]))
            print(f"wrote shots/{name}")

        # green: a car with a valid permit drives in.
        # (the seeder parks DEMO-001/003/005/006/008/010, so buy a permit for
        # a car that is still in the lot)
        green = Player()
        green.get("/api/me")
        green.post("/api/take", {"plate_number": "DEMO-004"})
        time.sleep(2.1)
        green.post("/api/buy", {"zone_id": 3})
        time.sleep(2.1)
        phone(green.cookie,
              'doAction("/api/park", {zone_id: 3})', 1.0, "play-green.png")

        # red: expired permit, the barrier stays down, the sign says why
        red = Player()
        red.get("/api/me")
        red.post("/api/take", {"plate_number": "DEMO-002"})
        time.sleep(2.1)
        phone(red.cookie,
              'doAction("/api/park", {zone_id: 3})', 2.2, "play-red.png")

        # ticket: park anyway until the guard catches it.
        # DEMO-011 has no permit, so the gate is red and the ticket is real.
        caught = Player()
        caught.get("/api/me")
        caught.post("/api/take", {"plate_number": "DEMO-011"})
        time.sleep(2.1)
        if caught.get("/api/me")["car"] is None:
            print("DEMO-011 is gone from the lot; ticket shot skipped")
        else:
            page.command("Network.setCookie", {
                "name": "findaspot_player", "value": caught.cookie,
                "url": URL, "path": "/", "httpOnly": True})
            page.command("Page.navigate", {"url": URL + "/play"})
            time.sleep(1.4)
            got = False
            for attempt in range(8):
                eval_page(page, 'doAction("/api/park", {zone_id: 3})')
                time.sleep(2.2)
                eval_page(page, 'doAction("/api/park", {zone_id: 3, anyway: true})')
                time.sleep(2.9)
                last = eval_page(page, 'JSON.stringify(window.__lastAction || null)')
                unpaid = db_count(
                    "SELECT COUNT(*) FROM violation WHERE plate_number = 'DEMO-011' AND paid = 0")
                standing = db_count(
                    "SELECT COUNT(*) FROM parked WHERE plate_number = 'DEMO-011'")
                hook = json.loads(last.get("result", {}).get("value") or "null") or {}
                payload = hook.get("data", {})
                outcome = payload.get("result") or payload.get("error")
                print(f"  attempt {attempt}: anyway={outcome} unpaid={unpaid} standing={standing}")
                if unpaid > 0:
                    got = True
                    break
                # leave over HTTP: same cookie, same server state, no page tricks
                for tries in range(3):
                    lv = caught.post("/api/leave", {})
                    time.sleep(2.3)
                    left = db_count(
                        "SELECT COUNT(*) FROM parked WHERE plate_number = 'DEMO-011'")
                    print(f"    leave try {tries}: {lv.get('error') or 'ok'}, standing now {left}")
                    if left == 0:
                        break
            if not got:
                print("the guard never caught the car; ticket shot skipped")
            else:
                time.sleep(1.2)
                shot = page.command("Page.captureScreenshot", {"format": "png"})
                with open(os.path.join(SHOTS, "play-ticket.png"), "wb") as f:
                    f.write(base64.b64decode(shot["data"]))
                print("wrote shots/play-ticket.png")

                # paid: the ticket gets its stamp
                eval_page(page, 'doAction("/api/pay", {})')
                time.sleep(1.4)
                shot = page.command("Page.captureScreenshot", {"format": "png"})
                with open(os.path.join(SHOTS, "play-paid.png"), "wb") as f:
                    f.write(base64.b64decode(shot["data"]))
                print("wrote shots/play-paid.png")
    finally:
        chrome.terminate()
        chrome.wait(timeout=10)


if __name__ == "__main__":
    main()