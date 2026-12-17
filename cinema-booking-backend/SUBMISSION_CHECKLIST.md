# Submission checklist

Tick only what was actually verified. Record who checked and when.

## Repository & setup
- [ ] Repository on the team's Git host; all members have access; `main` has the final merged code
- [ ] Work merged by pull request / review (no overwritten work); no `.env` or passwords committed
- [ ] README followed on **another member's computer** from a clean clone: DB created, API starts, `/api/health` is `up`
- [ ] `npm test` passes on that computer

## Database (TV1)
- [ ] `db/01_Create_Database.sql` + `db/02_patch_hold_token.sql` run in order without errors
- [ ] UNIQUE (ShowtimeId, SeatId) present; ERD matches the final schema

## Backend (TV4)
- [ ] Movies, showtimes, seat availability endpoints work against the real database
- [ ] Hold → payment → confirm works; expired hold, released hold, declined payment behave as documented
- [ ] Strategy switch (`pessimistic` / `optimistic`) works
- [ ] `docs/API_CONTRACT.md` matches what the running API returns (checked with TV5)

## Concurrency (TV2, TV3 with TV1's script)
- [ ] Two users, same seat: exactly one succeeds (real numbers recorded)
- [ ] N concurrent requests, same seat: 0 duplicate bookings; successes/conflicts/retries/response times recorded
- [ ] Different seats booked at the same time proceed without unnecessary blocking
- [ ] Screenshots / output saved as evidence; **no invented results**

## Frontend (TV5)
- [ ] Movie list → showtime → seat map (available/held/booked) → hold with countdown → booking → success/conflict message → history

## Report & slides
- [ ] Chapters 1–6 written from actual implementation and measured results; ERD, flowcharts, screenshots, tables included
- [ ] Member names/IDs, references and formatting checked; files open correctly
- [ ] Slides assembled; demo run from a clean setup; rehearsal done
