# Tables and BCNF

A table is in BCNF if every non-trivial dependency is determined by a superkey (following Silberschatz/Korth).

| Table | Primary key | Foreign keys | Why it is in BCNF |
|---|---|---|---|
| `owner` | `owner_id` | None | Every column depends only on `owner_id` (and `email`, which is also unique), with no dependencies between non-key columns. |
| `zone` | `zone_id` | None | Every column depends only on `zone_id` (and `zone_name`, which is also unique), with no dependency between `capacity` and `monthly_fee`. |
| `vehicle` | `plate_number` | `owner_id` -> `owner(owner_id)` | All columns depend only on `plate_number`, and `model` does not determine `make` because different brands can share a model name. |
| `permit` | `permit_id` | `plate_number` -> `vehicle(plate_number)` | All permit details depend only on `permit_id`, so one vehicle can have multiple permits over time with no partial or transitive dependencies. |
| `permit_zone` | `(permit_id, zone_id)` | `permit_id` -> `permit(permit_id)`, `zone_id` -> `zone(zone_id)` | Both columns form the primary key, so there are no non-key columns and the table is automatically in BCNF. |
| `violation` | `violation_id` | `plate_number` -> `vehicle(plate_number)`, `zone_id` -> `zone(zone_id)` | All violation details depend only on `violation_id`, and `reason` (even combined with `zone_id`) does not determine `fine_amount` because the guard decides the fine for each case. |

## Note on `make` and `model` in `vehicle`

Keeping both `make` and `model` in `vehicle` does not break BCNF. Different brands can use the same model name (such as Pontiac GTO and Mitsubishi GTO), so `model` does not uniquely determine `make`.