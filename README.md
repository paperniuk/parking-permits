# Parking permits

Team 9, IN401 SQL Hack Day. A database that answers one question: can this car park in this zone today?

## Who does what

**Queries, Python, platform. Lead: Erik**

| Who | Owns | Files | Backup |
|---|---|---|---|
| Erik | Queries, the PDF, platform, opens the talk | `db/queries.sql`, `extra/` | Lovenson |
| Lovenson | Python program, bonus, platform | `app/main.py`, `extra/` | Erik |

**Design, tables, slides. Lead: Carlene**

| Who | Owns | Files | Backup |
|---|---|---|---|
| Carlene | Diagram, BCNF, data for owners and zones | `docs/er.png`, `docs/bcnf.md`, `db/data.sql` | Lo Hung-Chun |
| Lo Hung-Chun | All tables with keys and constraints, fills in all the slides | `db/schema.sql`, `slides/` | Musa |
| Musa | Data for vehicles, permits and violations, testing the database, closes the talk | `db/data.sql` | Carlene |

The owner gets it done. The backup reviews the pull request and can take over. Stuck? Ask your lead first.

Only Lo Hung-Chun edits `slides/index.html`. When your part is merged, Lo copies it into the slides and you check that your slides are right. The comments there show who presents what.

Screenshots of results go in `docs/screenshots/`.

## Stages

| Stage | Who does what | Done when |
|---|---|---|
| 1. Design | Carlene: diagram and keys. Musa: makes up the data. Lovenson: starts the Python file | Erik and Carlene agree on the diagram |
| 2. Database | Lo Hung-Chun: tables. Then Carlene and Musa: data. Carlene: BCNF | `select *` works on every table |
| 3. Code | Erik: 5 queries. Lovenson: search, insert, bonus. Musa: tests the database | everything runs from a clean start |
| 4. Slides and PDF | Lo Hung-Chun: slides. Erik: PDF. Everyone: checks their own slides | no grey text left |
| 5. Finish | Everyone: one practice run. Platform, if there is time | both files show in the portal |

Lo Hung-Chun copies each part into the slides as soon as it is merged, without waiting for stage 4.

## How we work

1. Take an issue.
2. Make a branch: `git switch -c your-branch`
3. Commit, then push: `git push -u origin your-branch`
4. Open a pull request. Your backup looks at it, then merge.

Nobody pushes straight to `main`. Questions go in Discussions or under the issue.

## Slides

Open `slides/index.html` in a browser. Arrows move, F is full screen.

Grey text is still missing. After filling it in, remove `class="todo"`.

## Rules

- Write SQL that runs in both SQLite and PostgreSQL: the Python program uses SQLite, db-fiddle uses PostgreSQL.
- Use `?` for every value in Python.
- Invent the data: no real names, plates or phone numbers.

## AI tools

- **Not used for** the diagram, tables, queries or the Python program. We write those ourselves.
- **Used for** generating the invented data, the platform in `extra/`, and the slide template with its draft wording.

Check generated data by hand before you commit it.
