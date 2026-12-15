-- 1. Which cars may park in Building 7 today?
SELECT DISTINCT v.plate_number, o.first_name, o.last_name
FROM permit p
JOIN vehicle v ON p.plate_number = v.plate_number
JOIN owner o ON v.owner_id = o.owner_id
JOIN permit_zone pz ON p.permit_id = pz.permit_id
JOIN zone z ON pz.zone_id = z.zone_id
WHERE z.zone_name = 'Building 7 Underground Parking'
  AND p.status = 'active'
  AND CURRENT_DATE BETWEEN p.start_date AND p.end_date
ORDER BY v.plate_number;

-- 2. Which zone has the most violations?
SELECT z.zone_name, COUNT(*) AS violation_count
FROM violation v
JOIN zone z ON v.zone_id = z.zone_id
GROUP BY z.zone_id, z.zone_name
ORDER BY violation_count DESC, z.zone_name;

-- 3. View: permits that are valid today
DROP VIEW IF EXISTS active_permits;

CREATE VIEW active_permits AS
SELECT *
FROM permit
WHERE status = 'active'
  AND CURRENT_DATE BETWEEN start_date AND end_date;

SELECT * FROM active_permits;

-- 4. Which vehicles have no valid permit?
SELECT v.plate_number, o.first_name, o.last_name
FROM vehicle v
JOIN owner o ON v.owner_id = o.owner_id
LEFT JOIN active_permits p ON v.plate_number = p.plate_number
WHERE p.plate_number IS NULL
ORDER BY v.plate_number;

-- 5. Who has unpaid fines, and how much?
SELECT o.first_name, o.last_name,
       SUM(vl.fine_amount) AS total_unpaid
FROM violation vl
JOIN vehicle v ON vl.plate_number = v.plate_number
JOIN owner o ON v.owner_id = o.owner_id
WHERE vl.paid = 0
GROUP BY o.owner_id, o.first_name, o.last_name
ORDER BY total_unpaid DESC, o.last_name;
