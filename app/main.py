import sqlite3
from pathlib import Path


PROJECT_DIR = Path(__file__).resolve().parent.parent
DATABASE_PATH = PROJECT_DIR / "parking.db"
SCHEMA_PATH = PROJECT_DIR / "db" / "schema.sql"
DATA_PATH = PROJECT_DIR / "db" / "data.sql"


def open_database():
    conn = sqlite3.connect(DATABASE_PATH)
    conn.execute("PRAGMA foreign_keys = ON")

    if DATABASE_PATH.exists() and DATABASE_PATH.stat().st_size == 0:
        DATABASE_PATH.unlink()
        conn = sqlite3.connect(DATABASE_PATH)
        conn.execute("PRAGMA foreign_keys = ON")

    if not any(
        row[0] == "vehicle"
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    ):
        conn.executescript(SCHEMA_PATH.read_text())
        conn.executescript(DATA_PATH.read_text())

    return conn


def search_vehicle(conn):
    plate_number = input("Plate number: ").strip().upper()
    rows = conn.execute(
        """
        SELECT v.plate_number, v.make, v.model, v.color,
               o.first_name, o.last_name,
               p.permit_id, p.status, p.start_date, p.end_date,
               z.zone_name
        FROM vehicle AS v
        JOIN owner AS o ON o.owner_id = v.owner_id
        LEFT JOIN permit AS p ON p.plate_number = v.plate_number
        LEFT JOIN permit_zone AS pz ON pz.permit_id = p.permit_id
        LEFT JOIN zone AS z ON z.zone_id = pz.zone_id
        WHERE v.plate_number = ?
        ORDER BY p.permit_id, z.zone_name
        """,
        (plate_number,),
    ).fetchall()

    if not rows:
        print("No vehicle found.")
        return

    first = rows[0]
    print(
        f"{first[0]} | {first[1]} {first[2]} | {first[3] or 'Unknown color'}"
    )
    print(f"Owner: {first[4]} {first[5]}")
    for _, _, _, _, _, _, permit_id, status, start_date, end_date, zone_name in rows:
        if permit_id is None:
            print("Permit: none")
        else:
            print(
                f"Permit {permit_id}: {status} "
                f"({start_date} to {end_date}) - {zone_name or 'No zone'}"
            )


def insert_vehicle(conn):
    plate_number = input("Plate number: ").strip().upper()
    make = input("Make: ").strip()
    model = input("Model: ").strip()
    if not plate_number or not make or not model:
        print("Plate number, make, and model are required.")
        return

    color = input("Color (optional): ").strip() or None
    owner_id = input("Owner ID: ").strip()

    try:
        owner_id = int(owner_id)
        conn.execute(
            """
            INSERT INTO vehicle (plate_number, make, model, color, owner_id)
            VALUES (?, ?, ?, ?, ?)
            """,
            (plate_number, make, model, color, owner_id),
        )
        conn.commit()
    except (sqlite3.Error, ValueError) as error:
        conn.rollback()
        print(f"Insert failed: {error}")
        return

    print("Vehicle inserted.")


def renew_permit(conn):
    permit_id = input("Active permit ID to close: ").strip()
    plate_number = input("New vehicle plate number: ").strip().upper()
    start_date = input("New permit start date (YYYY-MM-DD): ").strip()
    end_date = input("New permit end date (YYYY-MM-DD): ").strip()

    try:
        result = conn.execute(
            """
            UPDATE permit
            SET status = 'revoked'
            WHERE permit_id = ? AND status = 'active'
            """,
            (permit_id,),
        )
        if result.rowcount != 1:
            raise ValueError("No active permit found with that ID.")

        new_permit = conn.execute(
            """
            INSERT INTO permit (start_date, end_date, status, plate_number)
            VALUES (?, ?, 'active', ?)
            """,
            (start_date, end_date, plate_number),
        )
        new_permit_id = new_permit.lastrowid
        conn.execute(
            """
            INSERT INTO permit_zone (permit_id, zone_id)
            SELECT ?, zone_id
            FROM permit_zone
            WHERE permit_id = ?
            """,
            (new_permit_id, permit_id),
        )
        conn.commit()
    except (sqlite3.Error, ValueError) as error:
        conn.rollback()
        print(f"Permit renewal failed: {error}")
        return

    print(f"Permit renewed as permit {new_permit_id}.")


def main():
    with open_database() as conn:
        while True:
            print("\nParking permits")
            print("1. Search vehicle")
            print("2. Insert vehicle")
            print("3. Renew permit")
            print("4. Exit")
            choice = input("Choose an option: ").strip()

            if choice == "1":
                search_vehicle(conn)
            elif choice == "2":
                insert_vehicle(conn)
            elif choice == "3":
                renew_permit(conn)
            elif choice == "4":
                break
            else:
                print("Please choose 1, 2, 3 or 4.")


if __name__ == "__main__":
    main()
