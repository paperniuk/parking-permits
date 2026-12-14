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

