#!/usr/bin/env python3
"""Find a spot: the live parking game for our talk.

A phone screen at /play and a projector screen at /screen. Every move runs a
real SQL statement on a SQLite database built from db/schema.sql, db/data.sql
and extra/game/game.sql. The projector shows the zones, the violations, the
unpaid fines and the SQL that just ran.

Python 3 standard library only.

Run:   python3 extra/game/server.py
Env:   PORT         port to listen on (default 8000)
       PUBLIC_URL   the address inside the QR code (default http://localhost:8000)
       ADMIN_TOKEN  set to enable POST /admin/reset (unset: the endpoint is off)
"""

import json
import os
import random
import re
import secrets
import sqlite3
import threading
import time
from datetime import date, datetime
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(os.path.dirname(BASE_DIR))
DB_PATH = os.path.join(BASE_DIR, "game.db")
STATIC_DIR = os.path.join(BASE_DIR, "static")
SQL_FILES = (
    os.path.join(REPO_DIR, "db", "schema.sql"),
    os.path.join(REPO_DIR, "db", "data.sql"),
    os.path.join(BASE_DIR, "game.sql"),
)

PORT = int(os.environ.get("PORT", "8000"))
PUBLIC_URL = os.environ.get("PUBLIC_URL", "http://localhost:8000").rstrip("/")
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN")

PLAYER_COOKIE = "findaspot_player"
PLAYER_ID_RE = re.compile(r"^[0-9a-f]{32}$")
LOT_PLATE_RE = re.compile(r"^DEMO-\d{3}$")
ACTION_COOLDOWN = 2.0
FINE_AMOUNTS = (300, 400, 500, 800)

# A motorcycle, by model. The moto lot is for these and only these; the
# same list drives the sprites on both screens.
BIKE_MODELS = ("CBR500R", "MT-07", "Ninja 400")
TABLE_NAMES = ("owner", "vehicle", "zone", "permit", "permit_zone", "violation")

# Short fixed lists for "register a new car". Players pick, never type.
MAKES = ("Toyota", "Honda", "Nissan", "Yamaha", "Ford", "BMW")
MODELS = ("Corolla", "Civic", "Yaris", "MT-07", "Focus", "320i", "Swift", "Ninja 400")
COLORS = ("White", "Black", "Red", "Blue", "Silver", "Grey")
CAR_SPECS = (
    ("Toyota", "Corolla"),
    ("Honda", "Civic"),
    ("Toyota", "Yaris"),
    ("Ford", "Focus"),
    ("BMW", "320i"),
    ("Nissan", "Swift"),
)
BIKE_SPECS = (
    ("Honda", "CBR500R"),
    ("Yamaha", "MT-07"),
    ("Kawasaki", "Ninja 400"),
)

# The reason a gate is red -> the reason that goes on the ticket.
VIOLATION_REASON = {
    "no permit": "Illegal parking",
    "permit revoked": "Illegal parking",
    "permit expired": "Expired permit",
    "permit for other zones": "Parking in restricted zone",
    "motorcycles only": "Illegal parking",
}

# Every statement the game runs. Values always go in with ?.
Q_PLAYER_UPSERT = "INSERT OR IGNORE INTO player (player_id, joined_at) VALUES (?, ?)"
Q_PLAYER_FIND = "SELECT player_id, plate_number FROM player WHERE player_id = ?"
Q_PLAYER_SET_CAR = "UPDATE player SET plate_number = ? WHERE player_id = ? AND plate_number IS NULL"
Q_PLAYER_RELEASE_CAR = "UPDATE player SET plate_number = NULL WHERE player_id = ?"
Q_TAKE_CHECK = (
    "SELECT 1 AS ok FROM vehicle v "
    "LEFT JOIN player p ON p.plate_number = v.plate_number "
    "WHERE v.plate_number = ? AND p.player_id IS NULL"
)
Q_AVAILABLE = (
    "SELECT v.plate_number, v.make, v.model FROM vehicle v "
    "LEFT JOIN player p ON p.plate_number = v.plate_number "
    "WHERE v.plate_number LIKE 'DEMO-%' AND p.player_id IS NULL "
    "ORDER BY v.plate_number"
)
Q_CAR = (
    "SELECT v.plate_number, v.make, v.model, v.color, o.first_name, o.last_name, "
    "COALESCE((SELECT SUM(fine_amount) FROM violation vl "
    "WHERE vl.plate_number = v.plate_number AND vl.paid = 0), 0) AS unpaid "
    "FROM vehicle v JOIN owner o ON o.owner_id = v.owner_id "
    "WHERE v.plate_number = ?"
)
Q_PARKED = (
    "SELECT p.zone_id, z.zone_name, p.since FROM parked p "
    "JOIN zone z ON z.zone_id = p.zone_id WHERE p.plate_number = ?"
)
Q_ZONES = "SELECT zone_id, zone_name, capacity, monthly_fee FROM zone ORDER BY zone_id"
Q_ZONE_ONE = "SELECT zone_id, zone_name, monthly_fee FROM zone WHERE zone_id = ?"
Q_OWNERS = "SELECT owner_id, first_name, last_name FROM owner ORDER BY owner_id"
Q_OWNER_ONE = "SELECT owner_id FROM owner WHERE owner_id = ?"
Q_MAX_G_PLATE = "SELECT plate_number FROM vehicle WHERE plate_number LIKE 'G-%' ORDER BY plate_number DESC LIMIT 1"
Q_INSERT_VEHICLE = "INSERT INTO vehicle (plate_number, make, model, color, owner_id) VALUES (?, ?, ?, ?, ?)"
Q_PERMIT_CHECK = (
    "SELECT COUNT(*) AS n FROM active_permits ap "
    "JOIN permit_zone pz ON pz.permit_id = ap.permit_id "
    "JOIN zone z ON z.zone_id = pz.zone_id "
    "WHERE ap.plate_number = ? AND z.zone_id = ?"
)
Q_PARK_REASON = (
    "SELECT CASE "
    "WHEN COUNT(*) = 0 THEN 'no permit' "
    "WHEN SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) > 0 THEN 'permit revoked' "
    "WHEN SUM(CASE WHEN status = 'expired' "
    "OR CURRENT_DATE NOT BETWEEN start_date AND end_date THEN 1 ELSE 0 END) > 0 "
    "THEN 'permit expired' "
    "ELSE 'permit for other zones' END AS reason "
    "FROM permit WHERE plate_number = ?"
)
Q_INSERT_PARKED = "INSERT INTO parked (plate_number, zone_id, since) VALUES (?, ?, ?)"
Q_INSERT_VIOLATION = (
    "INSERT INTO violation (violation_date, reason, fine_amount, paid, plate_number, zone_id) "
    "VALUES (?, ?, ?, ?, ?, ?)"
)
Q_INSERT_PERMIT = "INSERT INTO permit (start_date, end_date, status, plate_number) VALUES (?, ?, ?, ?)"
Q_INSERT_PERMIT_ZONE = "INSERT INTO permit_zone (permit_id, zone_id) VALUES (?, ?)"
Q_TODAY = "SELECT CURRENT_DATE AS d"
Q_VEHICLE_ONE = "SELECT color, model FROM vehicle WHERE plate_number = ?"
Q_GAME_SPOTS = "SELECT COALESCE((SELECT spots FROM game_zone WHERE zone_id = ?), 20) AS spots"
Q_GAME_SPOTS_ALL = "SELECT zone_id, spots FROM game_zone"
Q_ZONE_COUNT = "SELECT COUNT(*) AS n FROM parked WHERE zone_id = ?"
Q_UNPAID_COUNT = "SELECT COUNT(*) AS n FROM violation WHERE plate_number = ? AND paid = 0"
Q_PAY_FINES = "UPDATE violation SET paid = 1 WHERE plate_number = ? AND paid = 0"
Q_LEAVE = "DELETE FROM parked WHERE plate_number = ?"
# Screen: query 2 from db/queries.sql, exactly.
Q_VIOLATIONS_BY_ZONE = (
    "SELECT z.zone_name, COUNT(*) AS violation_count FROM violation v "
    "JOIN zone z ON v.zone_id = z.zone_id "
    "GROUP BY z.zone_id, z.zone_name "
    "ORDER BY violation_count DESC, z.zone_name"
)
# Screen: query 5 from db/queries.sql, exactly, top 6.
Q_MOST_WANTED = (
    "SELECT o.first_name, o.last_name, SUM(vl.fine_amount) AS total_unpaid "
    "FROM violation vl "
    "JOIN vehicle v ON vl.plate_number = v.plate_number "
    "JOIN owner o ON v.owner_id = o.owner_id "
    "WHERE vl.paid = 0 "
    "GROUP BY o.owner_id, o.first_name, o.last_name "
    "ORDER BY total_unpaid DESC, o.last_name "
    "LIMIT 6"
)
Q_SCREEN_PARKED = "SELECT zone_id, plate_number FROM parked ORDER BY zone_id, plate_number"
# For the top-down cars on the projector: colour, make, model and whether an
# unpaid fine still stands. Additive: the screen draws from this.
Q_PARKED_CARS = (
    "SELECT p.plate_number, p.zone_id, v.color, v.make, v.model, "
    "EXISTS(SELECT 1 FROM violation vl WHERE vl.plate_number = p.plate_number "
    "AND vl.paid = 0) AS unpaid "
    "FROM parked p JOIN vehicle v ON v.plate_number = p.plate_number "
    "ORDER BY p.plate_number"
)
Q_TICKER = "SELECT log_id, ran_at, sql_text, params, outcome FROM sql_log ORDER BY log_id DESC LIMIT 30"
Q_PLAYER_COUNT = "SELECT COUNT(*) AS n FROM player WHERE plate_number IS NOT NULL"
Q_CONTROL_PARKED = (
    "SELECT p.plate_number, p.zone_id, p.since, v.color, v.make, v.model, "
    "o.first_name, o.last_name, "
    "COALESCE((SELECT SUM(fine_amount) FROM violation vl "
    "WHERE vl.plate_number = p.plate_number AND vl.paid = 0), 0) AS unpaid "
    "FROM parked p "
    "JOIN vehicle v ON v.plate_number = p.plate_number "
    "JOIN owner o ON o.owner_id = v.owner_id "
    "ORDER BY p.zone_id, p.since, p.plate_number"
)
Q_CONTROL_UNPAID_SUMMARY = (
    "SELECT COUNT(*) AS cnt, COALESCE(SUM(fine_amount), 0) AS total "
    "FROM violation WHERE paid = 0"
)
Q_CONTROL_VEHICLE_COUNT = "SELECT COUNT(*) AS n FROM vehicle"
Q_CLEAR_ALL_PARKED = "DELETE FROM parked"
Q_CLEAR_ZONE_PARKED = "DELETE FROM parked WHERE zone_id = ?"
Q_PAY_ALL_FINES = "UPDATE violation SET paid = 1 WHERE paid = 0"

RESET_DROP_GAME_OBJECTS = (
    "DROP VIEW IF EXISTS active_permits;\n"
    "DROP TABLE IF EXISTS game_zone;\n"
    "DROP TABLE IF EXISTS sql_log;\n"
    "DROP TABLE IF EXISTS parked;\n"
    "DROP TABLE IF EXISTS player;\n"
)

_local = threading.local()
WRITE_LOCK = threading.Lock()
RESET_FLAG = {"on": False}
_rate_lock = threading.Lock()
_last_action = {}

# Recent gate moves, so the projector can animate a car being turned away or
# getting a ticket. In memory only; the ring keeps the last 30.
GATE_LOCK = threading.Lock()
GATE_EVENTS = []
_gate_event_id = 0


def push_gate_event(plate, zone_id, result, color, model):
    global _gate_event_id
    with GATE_LOCK:
        _gate_event_id += 1
        GATE_EVENTS.append({
            "id": _gate_event_id,
            "plate_number": plate,
            "zone_id": zone_id,
            "result": result,
            "color": color,
            "model": model,
            "at": time.time(),
        })
        del GATE_EVENTS[:-30]


def gate_events_snapshot():
    with GATE_LOCK:
        return [dict(event) for event in GATE_EVENTS]


class ApiError(Exception):
    def __init__(self, message, status=400, sql=None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.sql = sql


def get_conn():
    """One connection per thread. WAL, foreign keys on, wait instead of failing."""
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(DB_PATH, timeout=15.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA busy_timeout = 10000")
        _local.conn = conn
    return conn


def now_iso():
    return datetime.now().isoformat(timespec="seconds")


def log_stmt(conn, sql, params, outcome):
    conn.execute(
        "INSERT INTO sql_log (ran_at, sql_text, params, outcome) VALUES (?, ?, ?, ?)",
        (now_iso(), sql, json.dumps(list(params)), outcome),
    )


def fmt_param(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def render_sql(sql, params):
    """Fill the ? placeholders with their values. For display only, never executed."""
    parts = sql.split("?")
    out = parts[0]
    for index, part in enumerate(parts[1:]):
        value = params[index] if index < len(params) else "?"
        out += fmt_param(value) + part
    return out


def plus_one_year(day):
    try:
        return day.replace(year=day.year + 1)
    except ValueError:  # 29 February
        return day.replace(year=day.year + 1, month=2, day=28)


def rate_limited(player_id):
    now = time.monotonic()
    with _rate_lock:
        if len(_last_action) > 4096:
            for key in [k for k, t in _last_action.items() if now - t > 120]:
                del _last_action[key]
        last = _last_action.get(player_id)
        if last is not None and now - last < ACTION_COOLDOWN:
            return True
        _last_action[player_id] = now
        return False


def ensure_player(player_id):
    conn = get_conn()
    row = conn.execute(Q_PLAYER_FIND, (player_id,)).fetchone()
    if row is None:
        conn.execute(Q_PLAYER_UPSERT, (player_id, now_iso()))


def car_of(conn, player_id):
    row = conn.execute(Q_PLAYER_FIND, (player_id,)).fetchone()
    return row["plate_number"] if row else None


def safe_rollback(conn):
    try:
        conn.execute("ROLLBACK")
    except sqlite3.Error:
        pass  # BEGIN may have failed; nothing to roll back


def build_database():
    conn = sqlite3.connect(DB_PATH, isolation_level=None)
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        for path in SQL_FILES:
            with open(path, encoding="utf-8") as handle:
                conn.executescript(handle.read())
    finally:
        conn.close()


class GameHandler(BaseHTTPRequestHandler):
    server_version = "FindASpot/1.0"
    protocol_version = "HTTP/1.1"

    CONTENT_TYPES = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".json": "application/manifest+json; charset=utf-8",
        ".webmanifest": "application/manifest+json; charset=utf-8",
        ".txt": "text/plain; charset=utf-8",
        ".png": "image/png",
        ".svg": "image/svg+xml",
    }

    def log_message(self, fmt, *args):
        pass  # quiet on purpose

    # ---------- plumbing ----------

    def _json(self, obj, status=200, extra_headers=None):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _file(self, path, ctype):
        try:
            with open(path, "rb") as handle:
                body = handle.read()
        except OSError:
            return self._json({"ok": False, "error": "not found"}, 404)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")
        self.end_headers()
        self.wfile.write(body)

    def _player_id(self):
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except Exception:
            return None
        morsel = jar.get(PLAYER_COOKIE)
        if morsel is None:
            return None
        value = morsel.value
        return value if PLAYER_ID_RE.match(value) else None

    def _body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        if length > 16384:
            raise ApiError("Request body too large.", 413)
        try:
            data = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError):
            raise ApiError("Expected JSON.", 400)
        if not isinstance(data, dict):
            raise ApiError("Expected a JSON object.", 400)
        return data

    def _send_error(self, exc):
        payload = {"ok": False, "error": exc.message}
        if exc.sql:
            payload["sql"] = exc.sql
        self._json(payload, exc.status)

    # ---------- routing ----------

    def do_GET(self):
        path = urlparse(self.path).path
        try:
            if path == "/":
                self.send_response(302)
                self.send_header("Location", "/play")
                self.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")
                self.send_header("Content-Length", "0")
                self.end_headers()
            elif path == "/robots.txt":
                body = b"User-agent: *\nDisallow: /\n"
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")
                self.end_headers()
                self.wfile.write(body)
            elif path == "/play":
                self._file(os.path.join(STATIC_DIR, "play.html"), self.CONTENT_TYPES[".html"])
            elif path == "/screen":
                self._file(os.path.join(STATIC_DIR, "screen.html"), self.CONTENT_TYPES[".html"])
            elif path == "/control":
                self._file(os.path.join(STATIC_DIR, "control.html"), self.CONTENT_TYPES[".html"])
            elif path == "/sw.js":
                self._file(os.path.join(STATIC_DIR, "sw.js"), self.CONTENT_TYPES[".js"])
            elif path.startswith("/static/"):
                self._static(path[len("/static/"):])
            elif path == "/api/me":
                self._api_me()
            elif path == "/api/screen":
                self._api_screen()
            elif path == "/api/control/state":
                self._api_control_state()
            else:
                self._json({"ok": False, "error": "not found"}, 404)
        except ApiError as exc:
            self._send_error(exc)
        except Exception as exc:
            print("ERROR GET", path, repr(exc), flush=True)
            self._json({"ok": False, "error": "server error"}, 500)

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            if path == "/admin/reset":
                self._admin_reset()
            elif path == "/api/logout":
                self._api_logout()
            elif path in (
                "/api/control/clear",
                "/api/control/fill",
                "/api/control/add_one",
                "/api/control/unpark",
                "/api/control/clear_fines",
                "/api/control/reset",
            ):
                self._control_action(path)
            elif path in ("/api/take", "/api/register", "/api/park", "/api/buy", "/api/pay", "/api/leave"):
                self._action(path)
            else:
                self._json({"ok": False, "error": "not found"}, 404)
        except ApiError as exc:
            self._send_error(exc)
        except Exception as exc:
            print("ERROR POST", path, repr(exc), flush=True)
            self._json({"ok": False, "error": "server error"}, 500)

    def _static(self, name):
        name = os.path.normpath(name)
        if os.path.isabs(name) or name.startswith(".."):
            return self._json({"ok": False, "error": "not found"}, 404)
        full = os.path.join(STATIC_DIR, name)
        if not os.path.isfile(full):
            return self._json({"ok": False, "error": "not found"}, 404)
        ext = os.path.splitext(full)[1].lower()
        self._file(full, self.CONTENT_TYPES.get(ext, "application/octet-stream"))

    def _action(self, path):
        if RESET_FLAG["on"]:
            raise ApiError("The database is resetting. Try again in a second.", 503)
        player_id = self._player_id()
        if player_id is None:
            raise ApiError("Open /play first so we know who you are.", 400)
        ensure_player(player_id)
        if rate_limited(player_id):
            raise ApiError("One action every 2 seconds. Slow down.", 429)
        body = self._body()
        handlers = {
            "/api/take": self._api_take,
            "/api/register": self._api_register,
            "/api/park": self._api_park,
            "/api/buy": self._api_buy,
            "/api/pay": self._api_pay,
            "/api/leave": self._api_leave,
        }
        payload = handlers[path](player_id, body)
        self._json(payload)

    # ---------- read endpoints ----------

    def _api_me(self):
        if RESET_FLAG["on"]:
            raise ApiError("The database is resetting. Try again in a second.", 503)
        player_id = self._player_id()
        new_cookie = player_id is None
        if new_cookie:
            player_id = secrets.token_hex(16)
        ensure_player(player_id)

        conn = get_conn()
        plate = car_of(conn, player_id)
        payload = {
            "player_id": player_id,
            "car": None,
            "parked": None,
            "available": [],
            "zones": [dict(row) for row in conn.execute(Q_ZONES)],
            "owners": [
                {"owner_id": row["owner_id"], "name": row["first_name"] + " " + row["last_name"]}
                for row in conn.execute(Q_OWNERS)
            ],
            "catalog": {"makes": list(MAKES), "models": list(MODELS), "colors": list(COLORS)},
        }
        if plate is not None:
            car = conn.execute(Q_CAR, (plate,)).fetchone()
            payload["car"] = {
                "plate_number": car["plate_number"],
                "make": car["make"],
                "model": car["model"],
                "color": car["color"],
                "owner_name": car["first_name"] + " " + car["last_name"],
                "unpaid": round(float(car["unpaid"]), 2),
            }
            parked = conn.execute(Q_PARKED, (plate,)).fetchone()
            if parked is not None:
                payload["parked"] = {
                    "zone_id": parked["zone_id"],
                    "zone_name": parked["zone_name"],
                    "since": parked["since"],
                }
        else:
            payload["available"] = [dict(row) for row in conn.execute(Q_AVAILABLE)]

        headers = None
        if new_cookie:
            headers = {"Set-Cookie": f"{PLAYER_COOKIE}={player_id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400"}
        self._json(payload, extra_headers=headers)

    def _api_screen(self):
        if RESET_FLAG["on"]:
            raise ApiError("The database is resetting. Try again in a second.", 503)
        conn = get_conn()
        cars_by_zone = {}
        for row in conn.execute(Q_SCREEN_PARKED):
            cars_by_zone.setdefault(row["zone_id"], []).append(row["plate_number"])
        spots_by_zone = {row["zone_id"]: row["spots"]
                         for row in conn.execute(Q_GAME_SPOTS_ALL)}
        zones = []
        for row in conn.execute(Q_ZONES):
            zone = dict(row)
            zone["cars"] = cars_by_zone.get(zone["zone_id"], [])
            zone["spots"] = spots_by_zone.get(zone["zone_id"], 20)
            zones.append(zone)
        ticker = []
        for row in conn.execute(Q_TICKER):
            ticker.append({
                "id": row["log_id"],
                "ran_at": row["ran_at"],
                "sql": render_sql(row["sql_text"], json.loads(row["params"])),
                "outcome": row["outcome"],
            })
        self._json({
            "zones": zones,
            "parked_cars": [
                {
                    "plate_number": row["plate_number"],
                    "zone_id": row["zone_id"],
                    "color": row["color"],
                    "make": row["make"],
                    "model": row["model"],
                    "unpaid": bool(row["unpaid"]),
                }
                for row in conn.execute(Q_PARKED_CARS)
            ],
            "gate_events": gate_events_snapshot(),
            "violations_by_zone": [dict(row) for row in conn.execute(Q_VIOLATIONS_BY_ZONE)],
            "most_wanted": [
                {
                    "first_name": row["first_name"],
                    "last_name": row["last_name"],
                    "total_unpaid": round(float(row["total_unpaid"]), 2),
                }
                for row in conn.execute(Q_MOST_WANTED)
            ],
            "ticker": ticker,
            "players": conn.execute(Q_PLAYER_COUNT).fetchone()["n"],
            "play_url": PUBLIC_URL + "/play",
        })

    # ---------- actions ----------

    def _api_take(self, player_id, body):
        plate = body.get("plate_number")
        if not isinstance(plate, str) or not LOT_PLATE_RE.match(plate):
            raise ApiError("Pick a car from the list.", 400)
        conn = get_conn()
        sql = [render_sql(Q_PLAYER_SET_CAR, (plate, player_id))]
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if car_of(conn, player_id) is not None:
                    raise ApiError("You already have a car.", 409)
                if conn.execute(Q_TAKE_CHECK, (plate,)).fetchone() is None:
                    raise ApiError("That car is not in the lot.", 409)
                cur = conn.execute(Q_PLAYER_SET_CAR, (plate, player_id))
                if cur.rowcount == 0:
                    raise ApiError("That car is not in the lot.", 409)
                log_stmt(conn, Q_PLAYER_SET_CAR, (plate, player_id), "ok")
                conn.execute("COMMIT")
            except ApiError:
                safe_rollback(conn)
                raise
            except sqlite3.IntegrityError:
                safe_rollback(conn)
                log_stmt(conn, Q_PLAYER_SET_CAR, (plate, player_id), "error")
                raise ApiError("That car was just taken. Pick another.", 409)
            except Exception:
                safe_rollback(conn)
                raise
        return {"ok": True, "plate_number": plate, "sql": sql}

    def _api_register(self, player_id, body):
        make = body.get("make")
        model = body.get("model")
        color = body.get("color")
        owner_id = body.get("owner_id")
        if make not in MAKES:
            raise ApiError("Pick a make from the list.", 400)
        if model not in MODELS:
            raise ApiError("Pick a model from the list.", 400)
        if color not in COLORS:
            raise ApiError("Pick a color from the list.", 400)
        if not isinstance(owner_id, int) or isinstance(owner_id, bool):
            raise ApiError("Pick an owner from the list.", 400)

        conn = get_conn()
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if car_of(conn, player_id) is not None:
                    raise ApiError("You already have a car.", 409)
                if conn.execute(Q_OWNER_ONE, (owner_id,)).fetchone() is None:
                    raise ApiError("Pick an owner from the list.", 400)
                last = conn.execute(Q_MAX_G_PLATE).fetchone()
                number = 1
                if last is not None:
                    try:
                        number = int(last["plate_number"][2:]) + 1
                    except ValueError:
                        number = 1
                plate = f"G-{number:03d}"
                params = (plate, make, model, color, owner_id)
                conn.execute(Q_INSERT_VEHICLE, params)
                log_stmt(conn, Q_INSERT_VEHICLE, params, "ok")
                cur = conn.execute(Q_PLAYER_SET_CAR, (plate, player_id))
                if cur.rowcount == 0:
                    raise ApiError("Could not attach the car to you. Try again.", 409)
                log_stmt(conn, Q_PLAYER_SET_CAR, (plate, player_id), "ok")
                conn.execute("COMMIT")
            except ApiError:
                safe_rollback(conn)
                raise
            except sqlite3.IntegrityError:
                safe_rollback(conn)
                raise ApiError("Plate mix-up. Try again.", 409)
            except Exception:
                safe_rollback(conn)
                raise
        return {
            "ok": True,
            "plate_number": plate,
            "sql": [
                render_sql(Q_INSERT_VEHICLE, (plate, make, model, color, owner_id)),
                render_sql(Q_PLAYER_SET_CAR, (plate, player_id)),
            ],
        }

    def _api_park(self, player_id, body):
        zone_id = body.get("zone_id")
        anyway = bool(body.get("anyway"))
        if not isinstance(zone_id, int) or isinstance(zone_id, bool):
            raise ApiError("Pick a zone.", 400)

        conn = get_conn()
        plate = car_of(conn, player_id)
        if plate is None:
            raise ApiError("Take or register a car first.", 400)
        zone = conn.execute(Q_ZONE_ONE, (zone_id,)).fetchone()
        if zone is None:
            raise ApiError("Pick a zone.", 400)
        veh = conn.execute(Q_VEHICLE_ONE, (plate,)).fetchone()
        parked = conn.execute(Q_PARKED, (plate,)).fetchone()
        if parked is not None:
            raise ApiError(f"You are already parked in {parked['zone_name']}. Leave first.", 409)

        sql = []
        # A full lot turns cars away before the permit check. The count is a
        # real query, so it lands in the ticker like everything else.
        spots = conn.execute(Q_GAME_SPOTS, (zone_id,)).fetchone()["spots"]
        if self._lot_full(conn, zone_id, spots, sql):
            push_gate_event(plate, zone_id, "full", veh["color"], veh["model"])
            return {"ok": True, "result": "full", "zone_name": zone["zone_name"], "sql": sql}

        # The moto lot is for motorcycles only: a car never gets green there,
        # and "park anyway" is not a maybe but a sure ticket.
        bikes_only = zone_id == 2 and veh["model"] not in BIKE_MODELS
        if bikes_only and not anyway:
            push_gate_event(plate, zone_id, "red", veh["color"], veh["model"])
            return {
                "ok": True,
                "result": "red",
                "reason": "motorcycles only",
                "zone_id": zone_id,
                "zone_name": zone["zone_name"],
                "monthly_fee": float(zone["monthly_fee"]),
                "sql": sql,
            }

        if not bikes_only:
            # The check: one query joining active_permits, permit_zone and zone.
            n = conn.execute(Q_PERMIT_CHECK, (plate, zone_id)).fetchone()["n"]
            sql.append(render_sql(Q_PERMIT_CHECK, (plate, zone_id)))
            log_stmt(conn, Q_PERMIT_CHECK, (plate, zone_id), "ok")

            if n > 0:
                with WRITE_LOCK:
                    conn.execute("BEGIN IMMEDIATE")
                    try:
                        # Re-count inside the transaction: two players cannot
                        # take the last spot at once.
                        if self._lot_full(conn, zone_id, spots, sql):
                            safe_rollback(conn)
                            push_gate_event(plate, zone_id, "full", veh["color"], veh["model"])
                            return {"ok": True, "result": "full",
                                    "zone_name": zone["zone_name"], "sql": sql}
                        self._park_insert(conn, plate, zone_id)
                        conn.execute("COMMIT")
                    except Exception:
                        safe_rollback(conn)
                        raise
                push_gate_event(plate, zone_id, "green", veh["color"], veh["model"])
                return {"ok": True, "result": "green", "zone_name": zone["zone_name"], "sql": sql}

            reason = conn.execute(Q_PARK_REASON, (plate,)).fetchone()["reason"]
            sql.append(render_sql(Q_PARK_REASON, (plate,)))
            log_stmt(conn, Q_PARK_REASON, (plate,), "ok")

            if not anyway:
                push_gate_event(plate, zone_id, "red", veh["color"], veh["model"])
                return {
                    "ok": True,
                    "result": "red",
                    "reason": reason,
                    "zone_id": zone_id,
                    "zone_name": zone["zone_name"],
                    "monthly_fee": float(zone["monthly_fee"]),
                    "sql": sql,
                }
            caught = random.random() < 0.5
        else:
            reason = "motorcycles only"
            caught = True
        ticket = None
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if self._lot_full(conn, zone_id, spots, sql):
                    safe_rollback(conn)
                    push_gate_event(plate, zone_id, "full", veh["color"], veh["model"])
                    return {"ok": True, "result": "full",
                            "zone_name": zone["zone_name"], "sql": sql}
                self._park_insert(conn, plate, zone_id)
                if caught:
                    violation_date = conn.execute(Q_TODAY).fetchone()["d"]
                    reason_text = VIOLATION_REASON[reason]
                    fine = random.choice(FINE_AMOUNTS)
                    params = (violation_date, reason_text, fine, 0, plate, zone_id)
                    cur = conn.execute(Q_INSERT_VIOLATION, params)
                    log_stmt(conn, Q_INSERT_VIOLATION, params, "ok")
                    ticket = {
                        "violation_id": cur.lastrowid,
                        "date": violation_date,
                        "reason": reason_text,
                        "fine_amount": fine,
                        "zone_name": zone["zone_name"],
                        "plate_number": plate,
                    }
                conn.execute("COMMIT")
            except sqlite3.IntegrityError:
                safe_rollback(conn)
                raise ApiError("Could not park. Try again.", 409)
            except Exception:
                safe_rollback(conn)
                raise

        if caught:
            push_gate_event(plate, zone_id, "caught", veh["color"], veh["model"])
            return {"ok": True, "result": "caught", "ticket": ticket, "zone_name": zone["zone_name"], "sql": sql}
        push_gate_event(plate, zone_id, "free", veh["color"], veh["model"])
        return {"ok": True, "result": "free", "zone_name": zone["zone_name"], "sql": sql}

    def _park_insert(self, conn, plate, zone_id):
        params = (plate, zone_id, now_iso())
        conn.execute(Q_INSERT_PARKED, params)
        log_stmt(conn, Q_INSERT_PARKED, params, "ok")

    def _lot_full(self, conn, zone_id, spots, sql):
        params = (zone_id,)
        n = conn.execute(Q_ZONE_COUNT, params).fetchone()["n"]
        sql.append(render_sql(Q_ZONE_COUNT, params))
        log_stmt(conn, Q_ZONE_COUNT, params, "ok")
        return n >= spots

    def _api_buy(self, player_id, body):
        zone_id = body.get("zone_id")
        force_fail = bool(body.get("force_fail"))
        if not isinstance(zone_id, int) or isinstance(zone_id, bool):
            raise ApiError("Pick a zone.", 400)

        conn = get_conn()
        plate = car_of(conn, player_id)
        if plate is None:
            raise ApiError("Take or register a car first.", 400)
        zone = conn.execute(Q_ZONE_ONE, (zone_id,)).fetchone()
        if zone is None:
            raise ApiError("Pick a zone.", 400)
        veh = conn.execute(Q_VEHICLE_ONE, (plate,)).fetchone()
        if zone_id == 2 and veh["model"] not in BIKE_MODELS:
            raise ApiError("Motorcycles only.", 409)

        # Dates from the database itself, so "today" matches CURRENT_DATE.
        today = conn.execute(Q_TODAY).fetchone()["d"]
        end = plus_one_year(date.fromisoformat(today)).isoformat()
        permit_params = (today, end, "active", plate)
        sql = [render_sql(Q_INSERT_PERMIT, permit_params)]

        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            permit_id = None
            permit_zone_params = (None, zone_id)
            try:
                cur = conn.execute(Q_INSERT_PERMIT, permit_params)
                log_stmt(conn, Q_INSERT_PERMIT, permit_params, "ok")
                permit_id = cur.lastrowid
                # The hidden test switch: aim the second insert at a zone that
                # does not exist, so the foreign key rejects it and we roll back.
                permit_zone_params = (permit_id, -1 if force_fail else zone_id)
                sql.append(render_sql(Q_INSERT_PERMIT_ZONE, permit_zone_params))
                conn.execute(Q_INSERT_PERMIT_ZONE, permit_zone_params)
                log_stmt(conn, Q_INSERT_PERMIT_ZONE, permit_zone_params, "ok")
                conn.execute("COMMIT")
            except sqlite3.Error:
                safe_rollback(conn)
                log_stmt(conn, Q_INSERT_PERMIT_ZONE, permit_zone_params, "rollback")
                raise ApiError(
                    "The second insert failed, so the whole transaction was rolled "
                    "back. No permit was created.",
                    409,
                    sql=sql,
                )
            except Exception:
                safe_rollback(conn)
                raise
        return {
            "ok": True,
            "permit": {
                "zone_name": zone["zone_name"],
                "start": today,
                "end": end,
                "monthly_fee": float(zone["monthly_fee"]),
            },
            "sql": sql,
        }

    def _api_pay(self, player_id, body):
        conn = get_conn()
        plate = car_of(conn, player_id)
        if plate is None:
            raise ApiError("Take or register a car first.", 400)
        if conn.execute(Q_UNPAID_COUNT, (plate,)).fetchone()["n"] == 0:
            raise ApiError("You have no unpaid fines.", 409)
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                cur = conn.execute(Q_PAY_FINES, (plate,))
                log_stmt(conn, Q_PAY_FINES, (plate,), "ok")
                conn.execute("COMMIT")
            except Exception:
                safe_rollback(conn)
                raise
        return {"ok": True, "paid_count": cur.rowcount, "sql": [render_sql(Q_PAY_FINES, (plate,))]}

    def _api_leave(self, player_id, body):
        conn = get_conn()
        plate = car_of(conn, player_id)
        if plate is None:
            raise ApiError("Take or register a car first.", 400)
        if conn.execute(Q_PARKED, (plate,)).fetchone() is None:
            raise ApiError("You are not parked.", 409)
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                conn.execute(Q_LEAVE, (plate,))
                log_stmt(conn, Q_LEAVE, (plate,), "ok")
                conn.execute("COMMIT")
            except Exception:
                safe_rollback(conn)
                raise
        return {"ok": True, "sql": [render_sql(Q_LEAVE, (plate,))]}

    def _api_logout(self):
        if RESET_FLAG["on"]:
            raise ApiError("The database is resetting. Try again in a second.", 503)
        self._body()  # drain POST body so HTTP/1.1 keep-alive stays in sync
        player_id = self._player_id()
        released = None
        if player_id is not None:
            conn = get_conn()
            with WRITE_LOCK:
                conn.execute("BEGIN IMMEDIATE")
                try:
                    plate = car_of(conn, player_id)
                    if plate is not None and conn.execute(Q_PARKED, (plate,)).fetchone() is None:
                        conn.execute(Q_PLAYER_RELEASE_CAR, (player_id,))
                        log_stmt(conn, Q_PLAYER_RELEASE_CAR, (player_id,), "ok")
                        released = plate
                    conn.execute("COMMIT")
                except Exception:
                    safe_rollback(conn)
                    raise
        headers = {"Set-Cookie": f"{PLAYER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"}
        self._json({"ok": True, "released": released}, extra_headers=headers)

    # ---------- control panel ----------

    def _check_control_auth(self):
        if ADMIN_TOKEN is None:
            return
        token = self.headers.get("X-Admin-Token") or ""
        if not secrets.compare_digest(token, ADMIN_TOKEN):
            raise ApiError("Wrong or missing admin token.", 403)

    def _api_control_state(self):
        if RESET_FLAG["on"]:
            raise ApiError("The database is resetting. Try again in a second.", 503)
        conn = get_conn()
        spots_by_zone = {
            row["zone_id"]: row["spots"]
            for row in conn.execute(Q_GAME_SPOTS_ALL)
        }
        cars_by_zone = {}
        for row in conn.execute(Q_CONTROL_PARKED):
            cars_by_zone.setdefault(row["zone_id"], []).append({
                "plate_number": row["plate_number"],
                "zone_id": row["zone_id"],
                "since": row["since"],
                "color": row["color"],
                "make": row["make"],
                "model": row["model"],
                "owner_name": row["first_name"] + " " + row["last_name"],
                "unpaid": round(float(row["unpaid"]), 2),
            })
        zones = []
        total_parked = 0
        total_spots = 0
        for row in conn.execute(Q_ZONES):
            z = dict(row)
            z["spots"] = spots_by_zone.get(z["zone_id"], 20)
            z["cars"] = cars_by_zone.get(z["zone_id"], [])
            z["parked"] = len(z["cars"])
            z["percent"] = round((z["parked"] / z["spots"]) * 100) if z["spots"] else 0
            total_parked += z["parked"]
            total_spots += z["spots"]
            zones.append(z)
        unpaid_row = conn.execute(Q_CONTROL_UNPAID_SUMMARY).fetchone()
        ticker = [
            {
                "id": row["log_id"],
                "ran_at": row["ran_at"],
                "sql": render_sql(row["sql_text"], json.loads(row["params"])),
                "outcome": row["outcome"],
            }
            for row in list(conn.execute(Q_TICKER))[:8]
        ]
        self._json({
            "ok": True,
            "auth_required": ADMIN_TOKEN is not None,
            "zones": zones,
            "summary": {
                "parked": total_parked,
                "spots": total_spots,
                "percent": round((total_parked / total_spots) * 100) if total_spots else 0,
                "players": conn.execute(Q_PLAYER_COUNT).fetchone()["n"],
                "unpaid_count": unpaid_row["cnt"],
                "unpaid_total": round(float(unpaid_row["total"]), 2),
                "vehicles_total": conn.execute(Q_CONTROL_VEHICLE_COUNT).fetchone()["n"],
            },
            "ticker": ticker,
        })

    def _control_action(self, path):
        if RESET_FLAG["on"]:
            raise ApiError("The database is resetting. Try again in a second.", 503)
        self._check_control_auth()
        body = self._body()
        handlers = {
            "/api/control/clear": self._control_clear,
            "/api/control/fill": self._control_fill,
            "/api/control/add_one": self._control_add_one,
            "/api/control/unpark": self._control_unpark,
            "/api/control/clear_fines": self._control_clear_fines,
            "/api/control/reset": self._control_reset,
        }
        payload = handlers[path](body)
        self._json(payload)

    def _next_g_number(self, conn):
        last = conn.execute(Q_MAX_G_PLATE).fetchone()
        if last is None:
            return 1
        try:
            return int(last["plate_number"][2:]) + 1
        except ValueError:
            return 1

    def _pick_or_create_vehicle(self, conn, zone_id, next_num_ref, owner_ids):
        """Return (plate, color, model) for an unparked vehicle eligible for zone_id."""
        if zone_id == 2:
            placeholders = ",".join("?" for _ in BIKE_MODELS)
            row = conn.execute(
                f"SELECT v.plate_number, v.color, v.model FROM vehicle v "
                f"LEFT JOIN parked p ON p.plate_number = v.plate_number "
                f"WHERE p.plate_number IS NULL AND v.model IN ({placeholders}) "
                f"ORDER BY RANDOM() LIMIT 1",
                BIKE_MODELS,
            ).fetchone()
            if row is not None:
                return row["plate_number"], row["color"], row["model"]
            make, model = random.choice(BIKE_SPECS)
        else:
            placeholders = ",".join("?" for _ in BIKE_MODELS)
            row = conn.execute(
                f"SELECT v.plate_number, v.color, v.model FROM vehicle v "
                f"LEFT JOIN parked p ON p.plate_number = v.plate_number "
                f"WHERE p.plate_number IS NULL "
                f"ORDER BY CASE WHEN v.model NOT IN ({placeholders}) THEN 0 ELSE 1 END, RANDOM() "
                f"LIMIT 1",
                BIKE_MODELS,
            ).fetchone()
            if row is not None:
                return row["plate_number"], row["color"], row["model"]
            make, model = random.choice(CAR_SPECS)

        plate = f"G-{next_num_ref[0]:03d}"
        next_num_ref[0] += 1
        color = random.choice(COLORS)
        owner_id = random.choice(owner_ids)
        params = (plate, make, model, color, owner_id)
        conn.execute(Q_INSERT_VEHICLE, params)
        log_stmt(conn, Q_INSERT_VEHICLE, params, "ok")
        return plate, color, model

    def _control_clear(self, body):
        zone_id = body.get("zone_id")
        if zone_id is not None and (not isinstance(zone_id, int) or isinstance(zone_id, bool)):
            raise ApiError("Invalid zone_id.", 400)
        conn = get_conn()
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if zone_id is None:
                    cur = conn.execute(Q_CLEAR_ALL_PARKED)
                    log_stmt(conn, Q_CLEAR_ALL_PARKED, (), "ok")
                    sql = [Q_CLEAR_ALL_PARKED]
                else:
                    if conn.execute(Q_ZONE_ONE, (zone_id,)).fetchone() is None:
                        raise ApiError("Unknown zone.", 400)
                    cur = conn.execute(Q_CLEAR_ZONE_PARKED, (zone_id,))
                    log_stmt(conn, Q_CLEAR_ZONE_PARKED, (zone_id,), "ok")
                    sql = [render_sql(Q_CLEAR_ZONE_PARKED, (zone_id,))]
                conn.execute("COMMIT")
            except ApiError:
                safe_rollback(conn)
                raise
            except Exception:
                safe_rollback(conn)
                raise
        return {"ok": True, "removed": cur.rowcount, "sql": sql}

    def _control_fill(self, body):
        percent = body.get("percent")
        zone_id = body.get("zone_id")
        with_violations = bool(body.get("with_violations", False))
        if not isinstance(percent, (int, float)) or isinstance(percent, bool) or not (0 <= percent <= 100):
            raise ApiError("percent must be between 0 and 100.", 400)
        if zone_id is not None and (not isinstance(zone_id, int) or isinstance(zone_id, bool)):
            raise ApiError("Invalid zone_id.", 400)

        conn = get_conn()
        added = 0
        removed = 0
        violations_added = 0
        events = []

        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                spots_by_zone = {
                    row["zone_id"]: row["spots"]
                    for row in conn.execute(Q_GAME_SPOTS_ALL)
                }
                all_zone_ids = [row["zone_id"] for row in conn.execute(Q_ZONES)]
                if zone_id is not None:
                    if zone_id not in all_zone_ids:
                        raise ApiError("Unknown zone.", 400)
                    target_zones = [zone_id]
                else:
                    target_zones = all_zone_ids

                owner_ids = [row["owner_id"] for row in conn.execute(Q_OWNERS)]
                today = conn.execute(Q_TODAY).fetchone()["d"]
                next_num_ref = [self._next_g_number(conn)]

                for zid in target_zones:
                    spots = spots_by_zone.get(zid, 20)
                    target = round(spots * percent / 100.0)
                    current_rows = conn.execute(
                        "SELECT plate_number FROM parked WHERE zone_id = ? "
                        "ORDER BY CASE WHEN plate_number LIKE 'G-%' THEN 0 ELSE 1 END, since DESC",
                        (zid,),
                    ).fetchall()
                    cur_count = len(current_rows)

                    if cur_count > target:
                        to_remove = [r["plate_number"] for r in current_rows[: cur_count - target]]
                        for plate in to_remove:
                            conn.execute(Q_LEAVE, (plate,))
                            log_stmt(conn, Q_LEAVE, (plate,), "ok")
                            removed += 1
                    elif cur_count < target:
                        need = target - cur_count
                        for i in range(need):
                            plate, color, model = self._pick_or_create_vehicle(
                                conn, zid, next_num_ref, owner_ids
                            )
                            self._park_insert(conn, plate, zid)
                            added += 1
                            got_ticket = with_violations and (random.random() < 0.25)
                            if got_ticket:
                                reason_text = random.choice(list(set(VIOLATION_REASON.values())))
                                fine = random.choice(FINE_AMOUNTS)
                                vparams = (today, reason_text, fine, 0, plate, zid)
                                conn.execute(Q_INSERT_VIOLATION, vparams)
                                log_stmt(conn, Q_INSERT_VIOLATION, vparams, "ok")
                                violations_added += 1
                                events.append((plate, zid, "caught", color, model))
                            else:
                                events.append((plate, zid, "green", color, model))
                conn.execute("COMMIT")
            except ApiError:
                safe_rollback(conn)
                raise
            except Exception:
                safe_rollback(conn)
                raise

        for ev in events[-6:]:
            push_gate_event(*ev)
        return {
            "ok": True,
            "percent": round(percent),
            "added": added,
            "removed": removed,
            "violations_added": violations_added,
        }

    def _control_add_one(self, body):
        zone_id = body.get("zone_id")
        with_violation = bool(body.get("with_violation", False))
        if not isinstance(zone_id, int) or isinstance(zone_id, bool):
            raise ApiError("Pick a zone.", 400)

        conn = get_conn()
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if conn.execute(Q_ZONE_ONE, (zone_id,)).fetchone() is None:
                    raise ApiError("Unknown zone.", 400)
                spots = conn.execute(Q_GAME_SPOTS, (zone_id,)).fetchone()["spots"]
                cur_n = conn.execute(Q_ZONE_COUNT, (zone_id,)).fetchone()["n"]
                if cur_n >= spots:
                    raise ApiError("Zone is already full.", 409)
                owner_ids = [row["owner_id"] for row in conn.execute(Q_OWNERS)]
                next_num_ref = [self._next_g_number(conn)]
                plate, color, model = self._pick_or_create_vehicle(
                    conn, zone_id, next_num_ref, owner_ids
                )
                self._park_insert(conn, plate, zone_id)
                if with_violation:
                    today = conn.execute(Q_TODAY).fetchone()["d"]
                    reason_text = random.choice(list(set(VIOLATION_REASON.values())))
                    fine = random.choice(FINE_AMOUNTS)
                    vparams = (today, reason_text, fine, 0, plate, zone_id)
                    conn.execute(Q_INSERT_VIOLATION, vparams)
                    log_stmt(conn, Q_INSERT_VIOLATION, vparams, "ok")
                conn.execute("COMMIT")
            except ApiError:
                safe_rollback(conn)
                raise
            except Exception:
                safe_rollback(conn)
                raise

        push_gate_event(plate, zone_id, "caught" if with_violation else "green", color, model)
        return {"ok": True, "plate_number": plate, "zone_id": zone_id, "violation": with_violation}

    def _control_unpark(self, body):
        plate = body.get("plate_number")
        if not isinstance(plate, str) or not plate.strip():
            raise ApiError("Missing plate_number.", 400)
        plate = plate.strip()
        conn = get_conn()
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                cur = conn.execute(Q_LEAVE, (plate,))
                if cur.rowcount == 0:
                    raise ApiError("That vehicle is not parked.", 404)
                log_stmt(conn, Q_LEAVE, (plate,), "ok")
                conn.execute("COMMIT")
            except ApiError:
                safe_rollback(conn)
                raise
            except Exception:
                safe_rollback(conn)
                raise
        return {"ok": True, "plate_number": plate}

    def _control_clear_fines(self, body):
        conn = get_conn()
        with WRITE_LOCK:
            conn.execute("BEGIN IMMEDIATE")
            try:
                cur = conn.execute(Q_PAY_ALL_FINES)
                log_stmt(conn, Q_PAY_ALL_FINES, (), "ok")
                conn.execute("COMMIT")
            except Exception:
                safe_rollback(conn)
                raise
        return {"ok": True, "paid_count": cur.rowcount}

    def _control_reset(self, body):
        counts = self._perform_reset()
        return {"ok": True, "rows": counts, "total": sum(counts.values())}

    def _perform_reset(self):
        counts = {}
        with WRITE_LOCK:
            RESET_FLAG["on"] = True
            try:
                conn = get_conn()
                conn.executescript(RESET_DROP_GAME_OBJECTS)
                for path in SQL_FILES:
                    with open(path, encoding="utf-8") as handle:
                        conn.executescript(handle.read())
                counts = {
                    name: conn.execute(f"SELECT COUNT(*) AS n FROM {name}").fetchone()["n"]
                    for name in TABLE_NAMES
                }
            finally:
                RESET_FLAG["on"] = False
        with GATE_LOCK:
            GATE_EVENTS.clear()
        with _rate_lock:
            _last_action.clear()
        return counts

    # ---------- admin ----------

    def _admin_reset(self):
        if ADMIN_TOKEN is None:
            raise ApiError("Admin is off. Set ADMIN_TOKEN to enable it.", 404)
        token = self.headers.get("X-Admin-Token") or ""
        if not secrets.compare_digest(token, ADMIN_TOKEN):
            raise ApiError("Wrong admin token.", 403)
        counts = self._perform_reset()
        self._json({"ok": True, "rows": counts, "total": sum(counts.values())})


def main():
    if not os.path.exists(DB_PATH):
        build_database()
        print(f"built {DB_PATH} from the schema, the data and game.sql", flush=True)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), GameHandler)
    server.daemon_threads = True
    print(f"find a spot:  /play  /screen  /control  on port {PORT}", flush=True)
    print(f"qr url: {PUBLIC_URL}/play    admin reset: {'on' if ADMIN_TOKEN else 'off'}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("bye", flush=True)


if __name__ == "__main__":
    main()