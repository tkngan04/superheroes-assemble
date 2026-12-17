# Integration notes (TV4 ↔ TV1 / TV2 / TV3)

## 1. Schema change TV4 needs agreed (TV1)
The agreed constraint `CK_ShowtimeSeat_Status` forces `BookingId = NULL` while a seat is `HELD`, so the schema
cannot say **who** holds a seat. Without an owner, anyone could confirm or release another user's hold.
Proposal (additive, nullable, run after `01_Create_Database.sql`): `db/02_patch_hold_token.sql` adds
`ShowtimeSeat.HoldToken UNIQUEIDENTIFIER NULL` + a filtered index. TV1: please merge this into the official
schema or propose an alternative; the backend will not work against the unpatched schema.

Rules the backend follows: `HELD` ⇒ `HoldUntil` and `HoldToken` set, `BookingId` NULL · `BOOKED` ⇒ `BookingId`
set, `HoldUntil`/`HoldToken` NULL · `AVAILABLE` ⇒ all three NULL. Taking over an expired hold is allowed
(the row is re-checked and updated inside the locking/versioning logic).

## 2. Interface for the concurrency services (TV2 pessimistic, TV3 optimistic)
Each strategy is a module in `src/services/concurrency/` exporting:
```js
module.exports = { name: 'pessimistic', holdSeats }   // async holdSeats({ showtimeId, seatIds, holdSeconds, holdToken })
```
- `seatIds` arrive validated, de-duplicated and **sorted ascending** (fixed lock order).
- On success return `{ holdToken, showtimeId, seatIds, holdUntil, holdSecondsRemaining, meta: { strategy, retries } }`
  (`getHoldSummary(tx, holdToken)` in `src/repositories/holdRepository.js` builds the first five fields).
- If any seat cannot be held: change nothing and `throw new SeatConflictError(unavailableSeatIds, meta)` → HTTP 409.
- Seats that do not exist for the showtime: `throw new AppError(404, 'SEAT_NOT_FOUND', ...)`.
- Use `withTransaction` / `addIdList` from `src/db.js`. Do not catch and hide database errors; the API maps
  deadlocks (1205) to 503 `DEADLOCK_RETRY` and constraint errors to 409.
- Register a new strategy in `src/services/concurrency/index.js`. Select with `CONCURRENCY_STRATEGY` in `.env`.

The files currently in that folder are **TV4's reference implementations** so the flow works end to end.
TV2 / TV3 own and may replace them (keep the interface). Confirming a booking and releasing a hold are the same
for every strategy and live in `bookingRepository.confirmHold` / `holdRepository.releaseHold` (TV4).

Expiry of held seats: an expired hold is reported as `AVAILABLE` by the TV1 view and may be taken over by a new
hold; there is no background cleanup job (TV2 may add one if the team wants it).

## 3. For TV3's comparison tests
Set `ALLOW_STRATEGY_OVERRIDE=true` and send header `X-Concurrency-Strategy: optimistic|pessimistic` to switch per
request. `meta.retries` in every hold response (and in 409 responses) reports optimistic retries.
`npm run concurrency-demo -- --mode same --requests 10 --showtime 1 --seat 1` prints real counts and timings.
This helper fires HTTP requests; TV1's SQL script remains the database-level test.

## 4. Known limitations (TV4 scope)
- Seeded showtime 1 only; creating more showtimes needs matching `ShowtimeSeat` rows (not done by the API).
- No authentication; `customerName` is free text. Payment is simulated and not stored in the database
  (the reference is only returned in the API response).
- `Booking.Status = PENDING` is not used: the booking row is created directly as `CONFIRMED` after payment.
