# Chapter 3 – Pessimistic Locking and Temporary Seat Hold

*Draft by TV2. Platform: Microsoft SQL Server Express (T-SQL). Result tables in 3.7 must be filled with numbers from your own runs of `03_TV2.Test.Script.sql` and `04_TV2.Test.Concurrency.py`; do not report a test that was not run.*

## 3.1 Purpose

When two or more customers choose the same seat at the same moment, the system must sell it to exactly one of them. This chapter describes the pessimistic approach: assume that a conflict will happen, so lock the seat row before checking it. It also describes the temporary hold that lets a customer pay without keeping a database transaction open.

## 3.2 Idea of pessimistic locking

A naive implementation reads the seat status and then updates it. Between the two steps another session can do the same, so both see `AVAILABLE` and both "succeed". In pessimistic locking the read itself takes an update lock:

```sql
SELECT Status, HoldUntil
FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK)
WHERE ShowtimeId = @ShowtimeId AND SeatId = @SeatId;
```

Update locks are not compatible with each other, so a second session asking for the same row waits until the first transaction commits or rolls back. When it continues it reads the new committed state (`HELD` or `BOOKED`) and is refused. The check and the write are protected by the same lock.

## 3.3 Seat life cycle

![Seat states](07_Seat.States.png)

| Status | Meaning |
|---|---|
| AVAILABLE | free |
| HELD | reserved for one customer until `HoldUntil` (default 5 minutes) while the customer pays; identified by `HoldToken` |
| BOOKED | sold; linked to a `Booking` row |

Payment takes minutes, so the system must not keep a transaction (and its locks) open that long. Each procedure below is one short transaction (milliseconds); the `HELD` status carries the reservation between the two steps.

**Schema change.** TV1's table has no column that says who holds a seat. TV2 added `HoldToken UNIQUEIDENTIFIER` and extended the CHECK constraint so that `HELD` requires a token and `HoldUntil`, and `AVAILABLE`/`BOOKED` have no token (`01_TV2.Schema.Patch.sql`). Only the holder of the token can confirm the seats.

## 3.4 Algorithms

**usp_HoldSeats** (Figure 3.1)

![Flowchart of usp_HoldSeats](05_Flowchart.Hold.png)

*Figure 3.1 – usp_HoldSeats.*

**usp_ConfirmBooking** (Figure 3.2) locks the same rows again and accepts only seats that are `HELD` with the caller's token and not expired; then it inserts the `Booking` row and marks the seats `BOOKED`.

![Flowchart of usp_ConfirmBooking](06_Flowchart.Confirm.png)

*Figure 3.2 – usp_ConfirmBooking.*

**usp_ReleaseHold** returns the customer's own held seats to `AVAILABLE`. **usp_ReleaseExpiredHolds** is an optional clean-up job using `READPAST`, so it skips locked rows and never blocks real customers; it is not needed for correctness because `usp_HoldSeats` can take over an expired hold directly.

## 3.5 Design decisions

1. **Fixed lock order.** The seat list is split, de-duplicated and sorted; the procedure then locks the seats one by one with an explicit loop, smallest `SeatId` first. If customer A asks for seats 1→3 and customer B for 3→1, an unordered implementation can leave A holding seat 1 and waiting for seat 3 while B holds seat 3 and waits for seat 1 (deadlock). With one global order no waiting cycle can form. An explicit loop was used instead of relying on `ORDER BY`, because SQL Server does not document that locks are taken in `ORDER BY` order.
2. **Check after locking.** The status is read only after the row lock is held, so another session cannot change it between the check and the write.
3. **All or nothing.** If any seat is unavailable the procedure throws and rolls back; the customer never receives half of the seats.
4. **Real clock.** `SYSDATETIME()` returns the current time when it is called, so a session that has waited for a lock compares the hold time correctly.
5. **Short transactions and `LOCK_TIMEOUT`.** `SET LOCK_TIMEOUT 3000` stops a session waiting forever (error 1222). `SET XACT_ABORT ON` makes any error roll the transaction back.
6. **Retry only technical errors.** Deadlock (1205) and lock timeout (1222) are retried up to 3 times with back-off; business errors (seat taken, hold expired) are not retried because the answer will not change.
7. **Database as last defence.** `UNIQUE (ShowtimeId, SeatId)` and the CHECK constraint reject inconsistent rows even if application code is wrong.

## 3.6 Error handling

| Error | Meaning | Backend action |
|---|---|---|
| 50001 SEAT_CONFLICT | some seat is held or booked by someone else | show message, let the customer choose again |
| 50002 HOLD_EXPIRED | hold timed out or the token does not own the seat | ask the customer to select seats again |
| 50003 INVALID_INPUT | empty or non-numeric seat list | bad request |
| 50004 SEAT_NOT_FOUND | seat is not part of this showtime | bad request |
| 1205 / 1222 | deadlock victim / lock timeout | automatic retry (max 3) |

## 3.7 Testing and results

Tests start all threads at the same instant. **Fill the "Actual" column from your own runs.**

| Test | Scenario | Expected | Actual |
|---|---|---|---|
| A1–A9 (`03_TV2.Test.Script.sql`) | hold, conflict, wrong token, confirm, release, expiry takeover, clean-up job, bad input | every line prints PASS | |
| B (two windows) | A holds seats 1,2 with a 20 s pause; B asks for 2,3 | B waits, then SEAT_CONFLICT on seat 2; seat 3 stays AVAILABLE | |
| T1 | 50 customers hold the same seat | 1 success, 49 SEAT_CONFLICT | |
| T2 | 50 customers hold 50 different seats | 50 successes | |
| T3 | multi-seat, opposite order, 50 customers | 1 winner, 0 deadlocks, exactly 3 seats HELD | |
| T4 | hold expires, another customer takes over, old owner confirms | takeover works, old owner gets HOLD_EXPIRED | |
| T5–T6 | full flow, release, constraints | all rules enforced | |

Response time (from `results.json`): T1 avg ___ ms, p95 ___ ms; T2 avg ___ ms, p95 ___ ms.

**Proof that the problem is real** (deliberately wrong code):

| Experiment | Expected | Actual |
|---|---|---|
| SELECT then UPDATE, no lock, 50 customers, 1 seat | more than one customer told "booked" | |
| Locks in different orders (a→b and b→a) | at least one deadlock (error 1205) | |

## 3.8 Limitations

- A very popular seat is a hot row: requests for it are served one after another and queue up (bounded by `LOCK_TIMEOUT`).
- Each waiting session uses a connection, so the connection pool size limits how many customers can wait at once.
- A customer can hold seats without paying; a limit per customer and a short hold time are advisable.
- `HoldUntil` is stored with one-second precision (`DATETIME2(0)`), so very short holds expire within about a second of the stated time.
- The procedures use SQL Server features (`STRING_SPLIT`, `THROW`, `READPAST`, `UPDLOCK`); other databases need adaptation.
- Tests ran on one machine only.
