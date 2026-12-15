-- Game tables for "Find a spot". Runs after db/schema.sql and db/data.sql.
-- The six course tables stay as they are; everything the game adds lives here.

DROP VIEW IF EXISTS active_permits;
DROP TABLE IF EXISTS sql_log;
DROP TABLE IF EXISTS parked;
DROP TABLE IF EXISTS player;

-- One car per player. plate_number stays NULL until the player takes or
-- registers a car. UNIQUE allows several NULLs in SQLite.
CREATE TABLE player (
    player_id   TEXT PRIMARY KEY,
    plate_number VARCHAR(10) UNIQUE
                REFERENCES vehicle(plate_number),
    joined_at   TEXT NOT NULL
);

-- Which car stands where now. A car has at most one spot.
CREATE TABLE parked (
    plate_number VARCHAR(10) PRIMARY KEY
                 REFERENCES vehicle(plate_number),
    zone_id      INTEGER NOT NULL
                 REFERENCES zone(zone_id),
    since        TEXT NOT NULL
);

-- What the projector shows in its SQL ticker.
CREATE TABLE sql_log (
    log_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    ran_at   TEXT NOT NULL,
    sql_text TEXT NOT NULL,
    params   TEXT NOT NULL,
    outcome  TEXT NOT NULL CHECK (outcome IN ('ok', 'error', 'rollback'))
);

-- Same view as in db/queries.sql, so the game checks permits the same way.
CREATE VIEW active_permits AS
SELECT *
FROM permit
WHERE status = 'active'
  AND CURRENT_DATE BETWEEN start_date AND end_date;