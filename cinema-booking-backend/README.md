# Cinema Ticket Booking System — Backend (TV4)

Node.js (Express) REST API on top of Microsoft SQL Server. It serves movies, showtimes and seat availability,
holds seats, takes a simulated payment and confirms bookings, using a pluggable concurrency-control service
(pessimistic = TV2, optimistic = TV3).

Project layout
```
src/            routes, services (booking flow, concurrency strategies, payment), repositories (SQL)
db/             SQL scripts, in run order (01 schema+seed from TV1, 02 HoldToken patch, 03/04 TV1 queries & tests)
docs/           API_CONTRACT.md (for TV5), INTEGRATION_NOTES.md (for TV1-TV3), TASK_BOARD.md
scripts/        concurrency-demo.js (fires simultaneous requests and prints real counts/timings)
test/           automated tests (no database needed)
```

## 1. Prerequisites
- Node.js 18 or newer (`node -v`)
- SQL Server Express + SSMS (as in TV1's package)
- Git

## 2. Prepare SQL Server (once)
1. SQL Server Configuration Manager → *SQL Server Network Configuration* → enable **TCP/IP** (and set a fixed port 1433 under *IPAll*, or use `DB_INSTANCE`). Restart the SQL Server service.
2. SSMS → server Properties → Security → **SQL Server and Windows Authentication mode**. Restart the service.
3. Run the scripts in `db/` in order, in SSMS:
   1. `01_Create_Database.sql` — creates `CinemaTicketBooking`, tables, views, sample data (run once on a fresh server)
   2. `02_patch_hold_token.sql` — adds `HoldToken` (needed by this backend; see `docs/INTEGRATION_NOTES.md`)
4. Create an application login (change the password):
   ```sql
   CREATE LOGIN cinema_app WITH PASSWORD = 'ChangeMe_123!', CHECK_POLICY = OFF;
   USE CinemaTicketBooking;
   CREATE USER cinema_app FOR LOGIN cinema_app;
   ALTER ROLE db_datareader ADD MEMBER cinema_app;
   ALTER ROLE db_datawriter ADD MEMBER cinema_app;
   ```

## 3. Run the backend
```bash
npm install
cp .env.example .env        # Windows: copy .env.example .env   — then edit DB_USER / DB_PASSWORD
npm start                   # API on http://localhost:3000/api
```
Check: open `http://localhost:3000/api/health` → `"database": "up"`, then `http://localhost:3000/api/movies`.

Tests that need no database: `npm test`.

## 4. Choosing the concurrency strategy
`CONCURRENCY_STRATEGY=pessimistic` or `optimistic` in `.env` (restart after changing).
For comparison tests set `ALLOW_STRATEGY_OVERRIDE=true` and send header `X-Concurrency-Strategy` per request.

## 5. Quick manual test (curl)
```bash
curl http://localhost:3000/api/showtimes/1/seats
curl -X POST http://localhost:3000/api/showtimes/1/holds -H "Content-Type: application/json" -d '{"seatIds":[1,2]}'
# copy holdToken from the response, then:
curl -X POST http://localhost:3000/api/bookings -H "Content-Type: application/json" \
     -d '{"holdToken":"<TOKEN>","customerName":"Test User"}'
curl "http://localhost:3000/api/bookings?customerName=Test%20User"
```
Simultaneous requests: `npm run concurrency-demo -- --mode same --requests 10 --showtime 1 --seat 1`

To reset the sample data, drop the database in SSMS and rerun the `db/` scripts.

## 6. Troubleshooting
| Symptom | Likely cause |
|---|---|
| `/api/health` says `database: down` | TCP/IP disabled, wrong port/instance, wrong login, SQL authentication mode not enabled |
| `Invalid column name 'HoldToken'` | `02_patch_hold_token.sql` not run |
| `Login failed for user` | Check `DB_USER` / `DB_PASSWORD` in `.env`; mixed mode enabled? |
| Port 3000 in use | Change `PORT` in `.env` |

## 7. Team workflow
Feature branches (`feature/<name>-<topic>`), merge through pull requests with at least one review, never force-push `main`,
do not commit `.env`. Task board: `docs/TASK_BOARD.md`. Final checks: `SUBMISSION_CHECKLIST.md`.
