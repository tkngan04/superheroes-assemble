# API Contract (v1) — for TV5 (Frontend)

Base URL: `http://localhost:3000/api` · JSON in/out · CORS enabled · no authentication (simple name entry).

**Conventions**
- Dates/times are strings **without time zone** (cinema wall-clock), e.g. `"2027-01-15T19:00:00"`. Show them as-is.
- Seat status values: `AVAILABLE`, `HELD`, `BOOKED` (an expired hold is already reported as `AVAILABLE`).
- Errors always look like: `{ "error": { "code": "SEAT_UNAVAILABLE", "message": "...", "details": { ... } } }`.
- Seats are identified by `seatId` (from the seat list). Labels like `A3` = `seatRow` + `seatNumber`.

## Booking flow the UI follows
1. `GET /movies` → pick movie → `GET /movies/:id/showtimes` → pick showtime
2. `GET /showtimes/:id/seats` → draw seat map
3. User picks seats → `POST /showtimes/:id/holds` → **success** = seats held (start countdown from `holdSecondsRemaining`); **409** = show conflict message and refresh the seat map
4. User enters name → `POST /bookings` with the `holdToken` → success screen
5. "Cancel selection" / leaving the page → `DELETE /holds/:holdToken`
6. History screen → `GET /bookings?customerName=...`

## Endpoints

| Method & path | Purpose | Success |
|---|---|---|
| `GET /health` | API + DB status | `200 {status, database, concurrencyStrategy}` (`503` if DB down) |
| `GET /movies` | List movies | `200 {movies:[{movieId,title,durationMinutes,genre,description}]}` |
| `GET /movies/:movieId` | One movie | `200 {movie}` · `404 MOVIE_NOT_FOUND` |
| `GET /movies/:movieId/showtimes?upcoming=true` | Showtimes of a movie | `200 {showtimes:[{showtimeId,movieId,movieTitle,roomId,roomName,startTime}]}` |
| `GET /showtimes/:showtimeId` | One showtime | `200 {showtime:{..., hasStarted}}` · `404 SHOWTIME_NOT_FOUND` |
| `GET /showtimes/:showtimeId/seats?status=AVAILABLE` | Seat map (status filter optional) | `200 {showtimeId, seats:[{seatId,seatRow,seatNumber,seatType,status,holdUntil,holdSecondsRemaining}], summary:{available,held,booked}}` |
| `POST /showtimes/:showtimeId/holds` | Hold seats (all or nothing) | `201 {hold:{holdToken,showtimeId,seatIds,holdUntil,holdSecondsRemaining}, meta:{strategy,retries}}` |
| `DELETE /holds/:holdToken` | Release a hold | `200 {released: <seat count>}` · `404 HOLD_NOT_FOUND` |
| `POST /bookings` | Simulated payment + confirm | `201 {booking:{bookingId,customerName,bookingTime,status,movieTitle,startTime,seats:[{seatRow,seatNumber,label}],payment:{method,reference,status}}}` |
| `GET /bookings?customerName=&limit=` | Booking history (newest first, default 50, max 200) | `200 {bookings:[...]}` |
| `GET /bookings/:bookingId` | One booking | `200 {booking}` · `404 BOOKING_NOT_FOUND` |

### `POST /showtimes/:showtimeId/holds`
Request:
```json
{ "seatIds": [3, 4], "holdSeconds": 300 }
```
`holdSeconds` is optional (server default 300, max 900). 1–8 distinct seats.

Conflict (**409**) — somebody else already holds/booked at least one seat; nothing was held:
```json
{ "error": { "code": "SEAT_UNAVAILABLE", "message": "One or more seats are no longer available.",
             "details": { "unavailableSeatIds": [4] } }, "meta": { "strategy": "optimistic", "retries": 1 } }
```

### `POST /bookings`
Request:
```json
{ "holdToken": "<uuid from the hold>", "customerName": "Nguyen Van A",
  "payment": { "method": "CARD", "simulateDecline": false } }
```
`payment` is optional; `method` ∈ `SIMULATED | CARD | CASH`; `simulateDecline: true` demonstrates a failed payment.

## Error codes
| HTTP | code | Meaning / what the UI should do |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_JSON` | Bad input; show `message` |
| 402 | `PAYMENT_DECLINED` | Seats are still held (`details.seatsStillHeldUntil`); let the user retry |
| 404 | `*_NOT_FOUND`, `SEAT_NOT_FOUND` | Resource missing |
| 404 / 410 | `HOLD_NOT_FOUND` / `HOLD_EXPIRED` | Hold is no longer valid → ask the user to pick seats again |
| 409 | `SEAT_UNAVAILABLE` | **Conflict** → show "seat just taken", reload seat map |
| 409 | `SHOWTIME_STARTED`, `DUPLICATE_SEAT_RECORD`, `CONSTRAINT_VIOLATION`, `BOOKING_INCONSISTENT` | Show generic failure |
| 503 | `DEADLOCK_RETRY`, `DB_UNAVAILABLE` | Safe to retry shortly |
