# Find a spot — the live parking game

The "One more thing" of our talk: people scan a QR code, get a car from our
database and try to park it. Every move runs a real SQL statement, and the
projector shows the zones, the violations, the unpaid fines and the SQL that
just ran. See `SPEC.md` for the full spec.

## Files

| File | What it is |
|---|---|
| `server.py` | The whole server. Python 3 standard library only. |
| `game.sql` | Game tables (`player`, `parked`, `sql_log`) and the `active_permits` view. Runs after the schema and the data. |
| `static/` | The two screens, the stylesheet, the top-down car sprites (`sprites.js`, in the style of `slides/img/lot.svg`), and the vendored QR library (MIT, see `qrcode.LICENSE.txt`). |
| `loadtest.py` | The 60-player load test. |
| `shots.py` | Takes the screenshots in `shots/` with headless Chrome over CDP. |
| `shots/` | `screen-30.png` (the projector with about 36 cars parked) and the four phone states: green gate, red gate, ticket, paid. |

The six course tables stay untouched. `game.db` is created next to the server
and is git-ignored by the `*.db` rule.

## Running

    python3 extra/game/server.py

- Phone: `http://localhost:8000/play`, projector: `http://localhost:8000/screen`.
- The database is built from `db/schema.sql`, `db/data.sql` and `game.sql`
  when `game.db` does not exist yet. Delete `game.db` for a clean start, or
  use the reset below.
- Environment:
  - `PORT` — port to listen on (default `8000`).
  - `PUBLIC_URL` — the address inside the QR code (default `http://localhost:8000`).
  - `ADMIN_TOKEN` — set to enable `POST /admin/reset`. Not set: the endpoint is off.

Example for the real run:

    ADMIN_TOKEN=a-long-random-string PORT=8000 \
    PUBLIC_URL=https://parking.example.edu python3 extra/game/server.py

## Reset between runs

    curl -sS -X POST -H "X-Admin-Token: $ADMIN_TOKEN" http://localhost:8000/admin/reset

Rebuilds the database from the three SQL files: the same 55 rows, and the
players, parked cars, violations and ticker start empty. We reset before every
run, so every run starts the same.

## How the game works

1. A player takes a car from the lot, or registers a new one (server makes the
   `G-` plate). The lot never shows permit status — finding it out is the game.
2. **Park in a zone**: one SQL query joins `active_permits`, `permit_zone` and
   `zone`. Green gate: the car is in `parked` and stands on the projector.
   Red gate: the reason (no permit, expired, revoked, other zones) and the
   options below.
3. **Park anyway**: the car parks, a guard catches it with 50% chance and
   writes a ticket (a violation with a fine of 300, 400, 500 or 800).
4. **Buy a permit**: one transaction inserts into `permit` and `permit_zone`.
   If the second insert fails, everything rolls back.
5. **Pay my fines** and **Leave**, same idea.
6. After every action the phone shows the SQL that ran. The projector polls
   one JSON endpoint once a second. One action per player every 2 seconds.

Each lot has a game-only capacity: Building 7 = 12, Motorcycle = 12,
Dormitory 3 = 16, in the `game_zone` table of `game.sql`. The drawn bays
equal it and the counter shows parked / spots. A full lot turns cars away
before the permit check (`result: "full"`, the car stops at the gate and
turns back), so no lot ever takes more cars than it has bays. The course
capacities (120 / 250 / 100) in `db/` stay as they are.

The moto lot is for motorcycles only (`BIKE_MODELS`, by model): a car cannot
buy a Motorcycle Parking permit (`Motorcycles only.`) and a car that tries to
park there gets a red gate with the reason `motorcycles only`; parking anyway
there always ends in a ticket. Motorcycles may also park in the car lots, and
the projector draws the moto zone with motorcycle bays only.

The projector draws one drone view of a full parking complex: the entrance
and the exit with gates and barriers, the road with lamps, the buildings
(BUILDING 7, MOTORCYCLE SHED, DORM 3), trees, and the three lots as a single
scene with aisles and drives between them. Cars stand in their real colour
from `vehicle.color`, motorcycles in the bike bays, plates on the cars. A car
that parks drives in through the gate into a free bay; a car turned away backs
out under a red flash; a caught car gets a ticket and a red outline while the
fine is unpaid. The phone shows your own car at the gate, the barrier, the
reason on a sign, the paper ticket, and a mini map of the three lots with the
free spots, so you see where to park. `prefers-reduced-motion` is respected
on both screens.

## Hidden rollback demo

Tap the title "Find a spot" five times: a red `rollback demo` badge appears.
The next permit purchase fails on purpose at the second insert, so the
transaction rolls back, no permit is left behind, and the ticker shows red.
Tap five times again to turn the badge off.

With curl instead (needs a player cookie from `/play`):

    curl -sS -X POST -H "Content-Type: application/json" \
         -H "Cookie: findaspot_player=THE_ID" \
         -d '{"zone_id": 1, "force_fail": true}' \
         http://localhost:8000/api/buy

## Hosting behind the proxy

The server speaks plain HTTP on `0.0.0.0:$PORT`. On our Mac server it sits
behind an HTTPS reverse proxy; the proxy needs:

- TLS for our domain, forwarding to `localhost:8000`. With Caddy that is two
  lines:

      parking.example.edu {
          reverse_proxy localhost:8000
      }

- `PUBLIC_URL` set to the https address, so the QR code points where phones
  can actually reach us.
- Nothing else: no WebSockets, no sticky sessions, no shared database. It is
  plain HTTP with JSON polling, and `game.db` must stay on the local disk
  (SQLite in WAL mode does not like network shares).

## Screenshots

    python3 extra/game/shots.py http://localhost:8000

Resets the database, parks about 36 cars, then writes `shots/screen-30.png`
(1920×1080) and the phone states `play-green.png`, `play-red.png`,
`play-ticket.png`, `play-paid.png` (390×844) with headless Chrome over CDP.
The server needs `ADMIN_TOKEN=testtoken` running for the reset.

## Load test

    python3 extra/game/loadtest.py [url] [players] [seconds]

Defaults: `http://localhost:8000`, 60 players, 120 seconds. Players do random
actions (take, register, park, park anyway, buy, pay, leave). Business answers
like "that car is taken" (400/409) are counted, not errors; 5xx, network
errors, `database is locked` and 429s are errors. The last run:

    60 players, 120 seconds: no errors

## 60-second script for the talk

1. *(QR code on the projector)* "This is our database, live. Scan it and get
   a car."
2. "DEMO-001, a Toyota with a permit. Park in Building 7 — green, the gate
   opens. On the projector: there it stands."
3. "But the Motorcycle Parking — red: *permit for other zones*. Let's park
   anyway… and the guard catches it. A ticket."
4. "Look at the middle: the Motorcycle bar just grew by one. On the right:
   Kevin Chou is in Most wanted, and his total just went up."
5. "Pay my fines — and he is gone from the list. Every move you just saw was
   a real SQL statement. Read them in the ticker at the bottom."
6. *(optional, if there is time)* "And when we buy a permit, the database
   writes two rows in one transaction. If the second write fails, both are
   rolled back — a permit without a zone can never exist." *(tap the title
   five times, buy a permit, show the red ticker line)*

## Notes

- Every value goes into SQL with `?`. The SQL in the ticker and on the phone
  is rendered with its values for display only; what runs is always the
  prepared statement.
- "Valid today" always means the same as the view: `status = 'active' AND
  CURRENT_DATE BETWEEN start_date AND end_date`.
- Both screens say "Built with AI tools", because they are.