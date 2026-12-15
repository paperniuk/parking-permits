#!/usr/bin/env python3
"""Load test for "Find a spot".

Simulates players doing random actions and reports every error.
Run the server first:

    python3 extra/game/server.py
    python3 extra/game/loadtest.py [url] [players] [seconds]

Defaults: http://localhost:8000, 60 players, 120 seconds.
Business answers (400/409, like "that car is taken") are counted, not errors.
5xx, network errors, "database is locked" and 429s are errors.
"""

import json
import random
import sys
import threading
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000").rstrip("/")
PLAYERS = int(sys.argv[2]) if len(sys.argv) > 2 else 60
SECONDS = int(sys.argv[3]) if len(sys.argv) > 3 else 120

stats_lock = threading.Lock()
stats = {"ok": 0, "handled": {}, "failed": []}


def record_ok():
    with stats_lock:
        stats["ok"] += 1


def record_handled(kind):
    with stats_lock:
        stats["handled"][kind] = stats["handled"].get(kind, 0) + 1


def record_failure(detail):
    with stats_lock:
        stats["failed"].append(detail)


class Player:
    def __init__(self, index):
        self.index = index
        self.jar = CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.deadline = time.monotonic() + SECONDS

    def request(self, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(URL + path, data=data,
                                     headers={"Content-Type": "application/json"} if data else {})
        try:
            with self.opener.open(req, timeout=15) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read())
            except Exception:
                return e.code, {}
        except Exception as e:
            return 0, {"error": repr(e)}

    def act(self, path, body, kind):
        status, data = self.request(path, body)
        if not isinstance(data, dict):
            data = {}
        if "database is locked" in json.dumps(data):
            record_failure(f"player {self.index} {kind}: database is locked")
        if status == 200:
            record_ok()
        elif status in (400, 409):
            record_handled(kind + " " + str(status))
        else:
            record_failure(f"player {self.index} {kind}: {status} {data.get('error')!r}")
        # the game allows one action per player every 2 seconds
        time.sleep(random.uniform(2.1, 3.2))
        return data

    def run(self):
        status, me = self.request("/api/me")
        if status != 200:
            record_failure(f"player {self.index}: /api/me {status} {me}")
            return
        while time.monotonic() < self.deadline:
            status, me = self.request("/api/me")
            if status != 200:
                record_failure(f"player {self.index}: /api/me {status} {me}")
                break
            self.step(me)
            time.sleep(random.uniform(2.1, 3.2))

    def step(self, me):
        if me.get("car") is None:
            if me["available"] and random.random() < 0.6:
                car = random.choice(me["available"])
                self.act("/api/take", {"plate_number": car["plate_number"]}, "take")
            else:
                catalog = me["catalog"]
                owner = random.choice(me["owners"])
                self.act("/api/register", {
                    "make": random.choice(catalog["makes"]),
                    "model": random.choice(catalog["models"]),
                    "color": random.choice(catalog["colors"]),
                    "owner_id": owner["owner_id"],
                }, "register")
            return

        if me["parked"] is None:
            choices = [("park", z["zone_id"]) for z in me["zones"] for _ in range(3)]
            choices += [("buy", z["zone_id"]) for z in me["zones"]]
            choices += [("pay", None)]
            kind, zone = random.choice(choices)
            if kind == "park":
                data = self.act("/api/park", {"zone_id": zone}, "park")
                if data.get("result") == "red" and random.random() < 0.7:
                    follow = random.choice(("anyway", "buy", "pay"))
                    if follow == "anyway":
                        self.act("/api/park", {"zone_id": zone, "anyway": True}, "anyway")
                    elif follow == "buy":
                        self.act("/api/buy", {"zone_id": zone}, "buy")
                    else:
                        self.act("/api/pay", {}, "pay")
            elif kind == "buy":
                self.act("/api/buy", {"zone_id": zone}, "buy")
            else:
                self.act("/api/pay", {}, "pay")
        else:
            kind, _ = random.choice((("leave", None), ("leave", None), ("pay", None)))
            if kind == "leave":
                self.act("/api/leave", {}, "leave")
            else:
                self.act("/api/pay", {}, "pay")


def main():
    print(f"load test: {PLAYERS} players, {SECONDS} seconds, {URL}", flush=True)
    try:
        with urllib.request.urlopen(URL + "/api/screen", timeout=10) as r:
            r.read()
    except Exception as e:
        print(f"the server is not running at {URL}: {e!r}", flush=True)
        sys.exit(2)

    started = time.monotonic()
    threads = [threading.Thread(target=Player(i).run, daemon=True) for i in range(PLAYERS)]
    for t in threads:
        t.start()

    while time.monotonic() - started < SECONDS + 3:
        time.sleep(10)
        with stats_lock:
            print(f"  t+{int(time.monotonic() - started)}s  ok={stats['ok']}  "
                  f"handled={sum(stats['handled'].values())}  failed={len(stats['failed'])}",
                  flush=True)

    for t in threads:
        t.join(timeout=15)

    with stats_lock:
        failed = list(stats["failed"])
        handled = dict(stats["handled"])
        ok = stats["ok"]

    print(f"\nrequests ok: {ok}")
    if handled:
        print("business answers (not errors):")
        for kind, count in sorted(handled.items()):
            print(f"  {kind}: {count}")
    if failed:
        print(f"\n{len(failed)} ERRORS:")
        for line in failed[:20]:
            print("  " + line)
        sys.exit(1)
    print("\nno errors")


if __name__ == "__main__":
    main()