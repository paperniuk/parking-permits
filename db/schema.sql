-- create table: primary keys, at least 2 foreign keys,
-- one many-to-many table, one check or unique
DROP TABLE IF EXISTS violation;
DROP TABLE IF EXISTS permit_zone;
DROP TABLE IF EXISTS permit;
DROP TABLE IF EXISTS vehicle;
DROP TABLE IF EXISTS zone;
DROP TABLE IF EXISTS owner;

CREATE TABLE owner (
    owner_id   INTEGER PRIMARY KEY,
    first_name VARCHAR(50)  NOT NULL,
    last_name  VARCHAR(50)  NOT NULL,
    role       VARCHAR(20)  NOT NULL,
    email      VARCHAR(100) NOT NULL UNIQUE,
    phone      VARCHAR(20)
);

CREATE TABLE zone (
    zone_id     INTEGER PRIMARY KEY,
    zone_name   VARCHAR(50)  NOT NULL UNIQUE,
    capacity    INTEGER      NOT NULL CHECK (capacity > 0),
    monthly_fee DECIMAL(8,2) NOT NULL CHECK (monthly_fee >= 0)
);

CREATE TABLE vehicle (
    plate_number VARCHAR(10) PRIMARY KEY,
    make         VARCHAR(30) NOT NULL,
    model        VARCHAR(30) NOT NULL,
    color        VARCHAR(20),
    owner_id     INTEGER     NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES owner(owner_id)
);

CREATE TABLE permit (
    permit_id    INTEGER PRIMARY KEY,
    start_date   DATE        NOT NULL,
    end_date     DATE        NOT NULL,
    status       VARCHAR(20) NOT NULL
                 CHECK (status IN ('active', 'expired', 'revoked')),
    plate_number VARCHAR(10) NOT NULL,
    CHECK (end_date >= start_date),
    FOREIGN KEY (plate_number) REFERENCES vehicle(plate_number)
);

CREATE INDEX idx_permit_plate_number ON permit(plate_number);

CREATE TABLE permit_zone (
    permit_id INTEGER NOT NULL,
    zone_id   INTEGER NOT NULL,
    PRIMARY KEY (permit_id, zone_id),
    FOREIGN KEY (permit_id) REFERENCES permit(permit_id),
    FOREIGN KEY (zone_id)   REFERENCES zone(zone_id)
);

CREATE TABLE violation (
    violation_id   INTEGER PRIMARY KEY,
    violation_date DATE         NOT NULL,
    reason         VARCHAR(100) NOT NULL,
    fine_amount    DECIMAL(8,2) NOT NULL CHECK (fine_amount >= 0),
    paid           INTEGER      NOT NULL DEFAULT 0 CHECK (paid IN (0, 1)),
    plate_number   VARCHAR(10)  NOT NULL,
    zone_id        INTEGER      NOT NULL,
    FOREIGN KEY (plate_number) REFERENCES vehicle(plate_number),
    FOREIGN KEY (zone_id)      REFERENCES zone(zone_id)
);