# Spec: "Find a spot", a live parking game for the whole room

## What it is

A web game for our talk on Thu 17 Dec 2026. At the end of the talk a QR code is on the projector. People in the room scan it with their phones, get a car from our database and try to park it. Every move runs a real SQL statement on our database. The projector shows the results live: zones, violations, unpaid fines and the SQL that just ran.

The point of the game is to show that the database decides. It is the "One more thing" part of the talk. It is not graded, and it is built with AI tools, so both screens say "Built with AI tools".

Context: IN401 SQL Hack Day, Team 9, theme "Parking permits". Repo root has `db/schema.sql`, `db/data.sql` and `db/queries.sql`. Read them first.

## Hard rules

- Use `db/schema.sql` and `db/data.sql` as they are. Do not change anything in `db/`, `app/`, `docs/` or `slides/`. All your files go in `extra/game/`.
- Game-only tables go in `extra/game/game.sql`, which runs after the schema and the data. Do not change the six tables of the course.
- Every value goes into SQL with `?`. Never build SQL from strings.
- Python 3 standard library only on the server: `http.server` (ThreadingHTTPServer), `sqlite3`, `json`. No pip installs. Run `PRAGMA foreign_keys = ON` on every connection.
- No free text from players anywhere. Every choice is a button or a list, because the projector shows what players do.
- English everywhere in the UI.
- Work on a branch called `game`. Short commit messages. No co-author or "Generated with" lines. Do not push or open a pull request unless asked.

## The database

Six tables: `owner`, `vehicle`, `zone`, `permit`, `permit_zone` (many-to-many between permit and zone), `violation`. The view `active_permits` is defined in `db/queries.sql`: create it the same way in `game.sql`.

Zones in the data:

| zone_id | zone_name | capacity | monthly_fee |
|---|---|---|---|
| 1 | Building 7 Underground Parking | 120 | 600 |
| 2 | Motorcycle Parking | 250 | 150 |
| 3 | Dormitory 3 Underground Parking | 100 | 500 |

Cars in the data, and what should happen to them today:

| Car | Permit | Zones |
|---|---|---|
| DEMO-001 | active | Building 7, Dormitory 3 |
| DEMO-002 | expired | Motorcycle |
| DEMO-003 | active | Building 7 |
| DEMO-004 | expired | Building 7 |
| DEMO-005 | active | Motorcycle |
| DEMO-006 | active | Dormitory 3 |
| DEMO-007 | expired | Dormitory 3 |
| DEMO-008 | active | Motorcycle |
| DEMO-009 | revoked | Building 7 |
| DEMO-010 | active | Dormitory 3 |
| DEMO-011 | none | none |

"Valid today" always means the same as the view: `status = 'active' AND CURRENT_DATE BETWEEN start_date AND end_date`.

## Game tables (`game.sql`)

- `player(player_id TEXT PRIMARY KEY, plate_number UNIQUE REFERENCES vehicle, joined_at)`: one car per player.
- `parked(plate_number PRIMARY KEY REFERENCES vehicle, zone_id REFERENCES zone, since)`: which car stands where now.
- `sql_log(log_id, ran_at, sql_text, params, outcome)`: what the projector shows in its SQL ticker.

## Phone screen (`/play`)

1. **Get a car.** The player picks one:
   - "Take a car from the lot": a list of seeded cars no other player has taken, with plate, make and model. Do not show the permit status here; finding it out is the game.
   - "Register a new car": pick make, model and color from short fixed lists and an owner from the 10 owners. The server makes the plate (`G-001`, `G-002`, …, at most 10 characters) and runs `INSERT INTO vehicle … VALUES (?, ?, ?, ?, ?)`. A new car has no permit.

   The player is kept by a random id in a cookie, so a reload does not lose the car.

2. **Your car.** Plate, make, model, owner name, and the player's unpaid fines total.

3. **Buttons:**
   - **Park in a zone** (pick one of the 3). The server checks with one SQL query whether the car has a valid permit for that zone, joining `active_permits`, `permit_zone` and `zone`. If yes, insert into `parked`, and the phone shows a green gate opening. If no, the phone shows a red gate and the reason: no permit, permit expired, permit revoked, or permit for other zones. Then it offers:
   - **Park anyway.** The car goes into `parked`. A guard catches it with a 50% chance. If caught, insert a row into `violation` with today's date, the zone, a reason that fits (`Illegal parking` if there is no permit or it was revoked, `Expired permit`, or `Parking in restricted zone` if the permit is for other zones) and a fine from 300, 400, 500, 800. The phone shows the ticket.
   - **Buy a permit** for a zone, priced at that zone's `monthly_fee`. One transaction inserts into `permit` (active, today, today + 1 year) and into `permit_zone`. If the second insert fails, roll back so no permit is left without a zone, and log the rollback in `sql_log`. Add a hidden test switch that forces this failure, so we can show the rollback.
   - **Pay my fines**: `UPDATE violation SET paid = 1 WHERE plate_number = ? AND paid = 0`.
   - **Leave**: delete from `parked`.

4. After every action the phone also shows the SQL that ran, in small monospace text.

One action per player every 2 seconds at most.

## Projector screen (`/screen`)

1920×1080, readable from the back of a room. It refreshes every second by polling one JSON endpoint.

- Left: the three zones as cards with the cars parked there now, as plates, and `parked / capacity`.
- Middle: **Violations by zone**, exactly query 2 from `db/queries.sql`, as bars.
- Right: **Most wanted**, exactly query 5 (unpaid fines per owner), top 6.
- Bottom: the SQL ticker, the last 6 statements with the values filled in for display and a green or red mark for the outcome.
- Corner: QR code to the `/play` URL, the number of players, "Built with AI tools".

For the QR code, a small vendored MIT JavaScript library in `extra/game/static/` is fine.

## Admin

- `POST /admin/reset` with header `X-Admin-Token`, token from env `ADMIN_TOKEN`: rebuild the database from `db/schema.sql`, `db/data.sql` and `extra/game/game.sql`. We reset before every run so every run starts from the same 55 rows.
- `ADMIN_TOKEN` not set: the admin endpoint is off.

## Running and hosting

- `python3 extra/game/server.py` starts on `0.0.0.0:$PORT` (default 8000). Its database file is `extra/game/game.db`; add it to `.gitignore`.
- `PUBLIC_URL` env is the address in the QR code, e.g. the domain it is hosted on. Default: `http://localhost:8000`.
- It sits behind a reverse proxy on our own Mac server with HTTPS. Do not set up the proxy, but write in the README what it needs.
- SQLite in WAL mode. About 60 players at once must work without "database is locked".

## Look

Match `slides/style.css`: dark background, white text, blue `#63a9ff`, green `#4fd68a`, red `#ff6b5e`, number plates styled like the `u` and `.plate` rules there. The phone screen has big buttons for one thumb.

## Done when

- [ ] Fresh start, then `DEMO-001` parks in Building 7: green, and it shows on the projector.
- [ ] `DEMO-001` in Motorcycle Parking: red, "permit for other zones".
- [ ] `DEMO-002` anywhere: red, "permit expired". `DEMO-009`: "permit revoked". `DEMO-011`: "no permit".
- [ ] "Park anyway" with a caught car: the zone's bar in "Violations by zone" grows by 1 and the owner shows in "Most wanted" within 2 seconds.
- [ ] "Pay my fines" removes that owner from "Most wanted" if nothing else is unpaid.
- [ ] A new car gets a `G-` plate and can buy a permit, then parks green.
- [ ] The forced rollback leaves no new row in `permit` and shows red in the ticker.
- [ ] Reset brings back exactly the seeded data: query 2 gives 5, 3, 2 and query 5 gives the six owners as before.
- [ ] 60 simulated players doing random actions for 2 minutes: no errors (include the script you used).
- [ ] `extra/game/README.md`: how to run, how to reset, what the proxy needs, and a 60-second script for the talk.
