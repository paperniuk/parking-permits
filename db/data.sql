-- insert: 10+ rows in the main tables, 30+ in total
-- Invented data only: no real names, plates or phone numbers
-- Include cases the queries need: valid and expired permits,
-- a car with no permit, a car with permits for two zones,
-- one zone with clearly more violations than the others

-- Carlene: owners, zones
INSERT INTO owner (owner_id, first_name, last_name, role, email, phone) VALUES
    (1,  'Kevin',    'Chou',     'student', 'kevin.chou@mail.yzu.edu.tw',    '0912-384-721'),
    (2,  'Jason', 'Kuo',      'faculty', 'jason.kuo@mail.yzu.edu.tw',   '0933-819-405'),
    (3,  'Daniel',   'Su',       'staff',   'daniel.su@mail.yzu.edu.tw',     '0921-604-918'),
    (4,  'Sophia',   'Yeh',      'student', 'sophia.yeh@mail.yzu.edu.tw',    '0988-275-163'),
    (5,  'Ryan',     'Cheng',    'student', 'ryan.cheng@mail.yzu.edu.tw',    NULL),
    (6,  'Hannah',   'Liao',     'faculty', 'hannah.liao@mail.yzu.edu.tw',   '0919-542-830'),
    (7,  'Marcus',   'Pan',      'visitor', 'marcus.pan@mail.yzu.edu.tw',    '0955-731-294'),
    (8,  'Chloe',    'Tseng',    'staff',   'chloe.tseng@mail.yzu.edu.tw',   '0972-418-659'),
    (9,  'Ethan',    'Kao',      'student', 'ethan.kao@mail.yzu.edu.tw',     '0963-907-142'),
    (10, 'Vivian',   'Shen',     'faculty', 'vivian.shen@mail.yzu.edu.tw',   '0928-163-875');

INSERT INTO zone (zone_id, zone_name, capacity, monthly_fee) VALUES
    (1, 'Building 7 Underground Parking',  120, 600.00),
    (2, 'Motorcycle Parking',              250, 150.00),
    (3, 'Dormitory 3 Underground Parking', 100, 500.00);

-- Musa: vehicles, permits, violations

INSERT INTO vehicle(plate_number, make, model, color, owner_id)
VALUES
('DEMO-001', 'Toyota', 'Corolla', 'White', 1),
('DEMO-002', 'Honda', 'CBR500R', 'Black', 2),
('DEMO-003', 'Nissan', 'Sentra', 'Silver', 3),
('DEMO-004', 'Hyundai', 'Elantra', 'Blue', 4),
('DEMO-005', 'Yamaha', 'MT-07', 'Red', 5),
('DEMO-006', 'Ford', 'Focus', 'Grey', 6),
('DEMO-007', 'BMW', '320i', 'Black', 7),
('DEMO-008', 'Kawasaki', 'Ninja 400', 'White', 8),
('DEMO-009', 'Kia', 'Sportage', 'Green', 9),
('DEMO-010', 'Suzuki', 'Swift', 'Yellow', 10),
('DEMO-011', 'Toyota', 'Yaris', 'Blue', 10);

INSERT INTO permit(permit_id, start_date, end_date, status, plate_number)
VALUES
(1, '2026-01-01', '2027-01-01', 'active', 'DEMO-001'),
(2, '2025-01-01', '2025-12-31', 'expired', 'DEMO-002'),
(3, '2026-06-01', '2027-06-01', 'active', 'DEMO-003'),
(4, '2025-03-01', '2026-03-01', 'expired', 'DEMO-004'),
(5, '2026-09-01', '2027-09-01', 'active', 'DEMO-005'),
(6, '2026-11-01', '2027-11-01', 'active', 'DEMO-006'),
(7, '2025-06-01', '2025-12-01', 'expired', 'DEMO-007'),
(8, '2026-12-01', '2027-12-01', 'active', 'DEMO-008'),
(9, '2026-12-10', '2027-12-10', 'revoked', 'DEMO-009'),
(10, '2026-02-01', '2027-02-01', 'active', 'DEMO-010');

INSERT INTO permit_zone (permit_id, zone_id)
VALUES
(1, 1),
(1, 3),
(2, 2),
(3, 1),
(4, 1),
(5, 2),
(6, 3),
(7, 3),
(8, 2),
(9, 1),
(10, 3);

INSERT INTO violation
(violation_id, violation_date, reason, fine_amount, paid, plate_number, zone_id)
VALUES
(1, '2026-01-15', 'Illegal parking', 500.00, 0, 'DEMO-001', 1),
(2, '2026-02-10', 'Expired permit', 300.00, 1, 'DEMO-002', 2),
(3, '2026-03-05', 'Parking in restricted zone', 800.00, 0, 'DEMO-003', 1),
(4, '2026-03-12', 'Overstaying parking time', 400.00, 1, 'DEMO-004', 3),
(5, '2026-04-20', 'Illegal parking', 400.00, 0, 'DEMO-005', 2),
(6, '2026-05-08', 'Blocking emergency access', 1000.00, 0, 'DEMO-006', 1),
(7, '2026-06-14', 'Expired permit', 400.00, 1, 'DEMO-007', 3),
(8, '2026-07-22', 'Parking in restricted zone', 800.00, 0, 'DEMO-008', 2),
(9, '2026-08-11', 'Illegal parking', 700.00, 1, 'DEMO-009', 1),
(10, '2026-09-03', 'Overstaying parking time', 600.00, 0, 'DEMO-010', 1);

