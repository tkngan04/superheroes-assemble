"""
TV2 concurrency test for SQL Server (pessimistic locking + seat hold).

Needs:  pip install pyodbc   +   "ODBC Driver 18 for SQL Server" (or 17)
Run:    python 04_TV2.Test.Concurrency.py            -> runs all tests, writes results.json
        python 04_TV2.Test.Concurrency.py --cleanup  -> deletes the test room/showtime it created

Set the connection with the CINEMA_ODBC environment variable if the default does not fit, e.g.
  Windows login : DRIVER={ODBC Driver 18 for SQL Server};SERVER=localhost\\SQLEXPRESS;DATABASE=CinemaTicketBooking;Trusted_Connection=yes;TrustServerCertificate=yes;
  SQL login     : DRIVER={ODBC Driver 18 for SQL Server};SERVER=localhost,1433;DATABASE=CinemaTicketBooking;UID=sa;PWD=...;TrustServerCertificate=yes;

STATUS: written to match 02_TV2.Pessimistic.Booking.sql. It creates its own test room
(50 seats) so TV1's sample data is not touched. Report only what YOU actually ran.
"""
import json
import os
import queue
import random
import re
import statistics
import sys
import threading
import time
import uuid

import pyodbc

CONN_STR = os.environ.get(
    "CINEMA_ODBC",
    r"DRIVER={ODBC Driver 18 for SQL Server};SERVER=localhost\SQLEXPRESS;"
    r"DATABASE=CinemaTicketBooking;Trusted_Connection=yes;TrustServerCertificate=yes;")
MAX_RETRIES = 3


# ----------------------------------------------------------------- errors
class SeatConflict(Exception):
    def __init__(self, seats):
        super().__init__(f"Seats not available: {seats}")
        self.seats = seats


class HoldExpired(Exception): pass
class SeatNotFound(Exception): pass
class Deadlock(Exception): pass          # SQL Server error 1205 (retryable)
class LockTimeout(Exception): pass       # SQL Server error 1222 (retryable)
class SystemBusy(Exception): pass


def classify(err):
    msg = str(err)
    m = re.search(r"SEAT_CONFLICT: seats ([\d,]+)", msg)
    if m:
        return SeatConflict([int(x) for x in m.group(1).split(",") if x])
    if "HOLD_EXPIRED" in msg:
        return HoldExpired(msg)
    if "SEAT_NOT_FOUND" in msg:
        return SeatNotFound(msg)
    if "INVALID_INPUT" in msg:
        return ValueError(msg)
    if "(1205)" in msg:
        return Deadlock(msg)
    if "(1222)" in msg:
        return LockTimeout(msg)
    return None


# ----------------------------------------------------------------- service
HOLD_SQL = """SET NOCOUNT ON;
DECLARE @t UNIQUEIDENTIFIER, @u DATETIME2(0);
EXEC dbo.usp_HoldSeats @ShowtimeId=?, @SeatIds=?, @HoldSeconds=?, @HoldToken=@t OUTPUT, @HoldUntil=@u OUTPUT;
SELECT CONVERT(VARCHAR(36), @t), @u;"""
CONFIRM_SQL = """SET NOCOUNT ON;
DECLARE @b INT;
EXEC dbo.usp_ConfirmBooking @ShowtimeId=?, @SeatIds=?, @HoldToken=?, @CustomerName=?, @BookingId=@b OUTPUT;
SELECT @b;"""
RELEASE_SQL = """SET NOCOUNT ON;
DECLARE @n INT;
EXEC dbo.usp_ReleaseHold @ShowtimeId=?, @SeatIds=?, @HoldToken=?, @Released=@n OUTPUT;
SELECT @n;"""
EXPIRED_SQL = """SET NOCOUNT ON;
DECLARE @n INT;
EXEC dbo.usp_ReleaseExpiredHolds @Released=@n OUTPUT;
SELECT @n;"""


def ids(seats):
    return ",".join(str(s) for s in seats)


class PessimisticBookingService:
    """Interface for TV4:  hold_seats / confirm_booking / release_hold.
    Connections use autocommit=True because the procedures manage their own transaction."""

    def __init__(self, pool_size=60):
        self.pool = queue.Queue()
        for _ in range(pool_size):
            self.pool.put(pyodbc.connect(CONN_STR, autocommit=True))
        self._lock = threading.Lock()
        self.stats = {"calls": 0, "retries": 0, "deadlocks": 0, "lock_timeouts": 0}

    def _bump(self, k):
        with self._lock:
            self.stats[k] += 1

    def _run(self, sql, params):
        self._bump("calls")
        for attempt in range(MAX_RETRIES + 1):
            conn = self.pool.get()
            try:
                cur = conn.cursor()
                cur.execute(sql, params)
                return cur.fetchone()
            except pyodbc.Error as e:
                ex = classify(e)
                if ex is None:
                    raise
                if isinstance(ex, (Deadlock, LockTimeout)):
                    self._bump("deadlocks" if isinstance(ex, Deadlock) else "lock_timeouts")
                    if attempt < MAX_RETRIES:
                        self._bump("retries")
                        time.sleep(0.02 * 2 ** attempt + random.random() * 0.02)
                        continue
                    raise SystemBusy("Server is busy, please try again") from None
                raise ex from None
            finally:
                self.pool.put(conn)

    def hold_seats(self, showtime_id, seat_ids, hold_seconds=300):
        token, until = self._run(HOLD_SQL, (showtime_id, ids(seat_ids), hold_seconds))
        return token, until

    def confirm_booking(self, showtime_id, seat_ids, hold_token, customer_name):
        return self._run(CONFIRM_SQL, (showtime_id, ids(seat_ids), str(hold_token), customer_name))[0]

    def release_hold(self, showtime_id, seat_ids, hold_token):
        return self._run(RELEASE_SQL, (showtime_id, ids(seat_ids), str(hold_token)))[0]

    def release_expired_holds(self):
        return self._run(EXPIRED_SQL, ())[0]

    def close(self):
        while not self.pool.empty():
            self.pool.get().close()


# ----------------------------------------------------------------- test data
ROOM = "TV2 TEST ROOM"
START = "2027-12-31T20:00:00"


def raw():
    return pyodbc.connect(CONN_STR, autocommit=True)


def setup_test_data():
    c = raw(); cur = c.cursor()
    row = cur.execute("SELECT RoomId FROM dbo.CinemaRoom WHERE RoomName = ?", ROOM).fetchone()
    if row:
        room = row[0]
    else:
        room = cur.execute("INSERT INTO dbo.CinemaRoom(RoomName) OUTPUT INSERTED.RoomId VALUES (?)", ROOM).fetchone()[0]
        for r in "ABCDE":
            for n in range(1, 11):
                cur.execute("INSERT INTO dbo.Seat(RoomId, SeatRow, SeatNumber) VALUES (?,?,?)", room, r, n)
    row = cur.execute("SELECT ShowtimeId FROM dbo.Showtime WHERE RoomId = ? AND StartTime = ?", room, START).fetchone()
    if row:
        st = row[0]
    else:
        st = cur.execute(f"INSERT INTO dbo.Showtime(MovieId, RoomId, StartTime) OUTPUT INSERTED.ShowtimeId "
                         f"SELECT MIN(MovieId), {int(room)}, '{START}' FROM dbo.Movie").fetchone()[0]
    cur.execute(f"""INSERT INTO dbo.ShowtimeSeat(ShowtimeId, SeatId, Status)
                    SELECT {int(st)}, s.SeatId, N'AVAILABLE' FROM dbo.Seat s WHERE s.RoomId = {int(room)}
                    AND NOT EXISTS (SELECT 1 FROM dbo.ShowtimeSeat x WHERE x.ShowtimeId = {int(st)} AND x.SeatId = s.SeatId)""")
    seats = [r[0] for r in cur.execute(
        f"SELECT SeatId FROM dbo.Seat WHERE RoomId = {int(room)} ORDER BY SeatRow, SeatNumber")]
    c.close()
    return room, st, seats


def cleanup_test_data():
    c = raw(); cur = c.cursor()
    row = cur.execute("SELECT RoomId FROM dbo.CinemaRoom WHERE RoomName = ?", ROOM).fetchone()
    if row:
        room = int(row[0])
        cur.execute(f"UPDATE dbo.ShowtimeSeat SET Status=N'AVAILABLE', HoldUntil=NULL, BookingId=NULL, HoldToken=NULL "
                    f"WHERE ShowtimeId IN (SELECT ShowtimeId FROM dbo.Showtime WHERE RoomId={room})")
        cur.execute("DELETE FROM dbo.Booking WHERE CustomerName LIKE N'TV2TEST%'")
        cur.execute(f"DELETE FROM dbo.ShowtimeSeat WHERE ShowtimeId IN (SELECT ShowtimeId FROM dbo.Showtime WHERE RoomId={room})")
        cur.execute(f"DELETE FROM dbo.Showtime WHERE RoomId={room}")
        cur.execute(f"DELETE FROM dbo.Seat WHERE RoomId={room}")
        cur.execute(f"DELETE FROM dbo.CinemaRoom WHERE RoomId={room}")
    c.close()
    print("test data removed")


def reset(st):
    c = raw(); cur = c.cursor()
    cur.execute(f"UPDATE dbo.ShowtimeSeat SET Status=N'AVAILABLE', HoldUntil=NULL, BookingId=NULL, HoldToken=NULL "
                f"WHERE ShowtimeId={int(st)}")
    cur.execute("DELETE FROM dbo.Booking WHERE CustomerName LIKE N'TV2TEST%'")
    c.close()


def counts(st):
    c = raw()
    d = dict((r[0], r[1]) for r in c.cursor().execute(
        f"SELECT Status, COUNT(*) FROM dbo.ShowtimeSeat WHERE ShowtimeId={int(st)} GROUP BY Status"))
    c.close()
    return d


# ----------------------------------------------------------------- harness
def run_parallel(jobs):
    barrier = threading.Barrier(len(jobs))
    out = [None] * len(jobs)

    def worker(i, job):
        barrier.wait()
        t0 = time.perf_counter()
        try:
            out[i] = (("OK", job()), time.perf_counter() - t0)
        except Exception as e:  # noqa
            out[i] = ((e.__class__.__name__, str(e)), time.perf_counter() - t0)

    ts = [threading.Thread(target=worker, args=(i, j)) for i, j in enumerate(jobs)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return out


def tally(out):
    d = {}
    for (name, _), _t in out:
        d[name] = d.get(name, 0) + 1
    return d


def lat(out):
    ms = sorted(t * 1000 for _, t in out)
    return {"avg_ms": round(statistics.mean(ms), 1),
            "p95_ms": round(ms[max(int(len(ms) * 0.95) - 1, 0)], 1),
            "max_ms": round(ms[-1], 1)}


def check(cond, msg):
    print(("  PASS  " if cond else "  FAIL  ") + msg)
    assert cond, msg


def main():
    results = {}
    room, ST, S = setup_test_data()
    svc = PessimisticBookingService()

    print("T1  50 customers hold the SAME seat at the same time")
    reset(ST)
    out = run_parallel([lambda u=u: svc.hold_seats(ST, [S[9]]) for u in range(50)])
    t = tally(out)
    check(t.get("OK", 0) == 1, f"exactly 1 success (got {t})")
    check(t.get("SeatConflict", 0) == 49, "49 customers received SeatConflict")
    results["T1_same_seat_50_users"] = {"outcome": t, **lat(out)}

    print("T2  50 customers hold 50 DIFFERENT seats")
    reset(ST)
    out = run_parallel([lambda i=i: svc.hold_seats(ST, [S[i]]) for i in range(50)])
    t = tally(out)
    check(t.get("OK", 0) == 50, f"all 50 succeed (got {t})")
    results["T2_different_seats_50_users"] = {"outcome": t, **lat(out)}

    print("T3  multi-seat: 25 ask [a,b,c], 25 ask [c,b,a] (opposite order)")
    reset(ST)
    before = svc.stats["deadlocks"]
    a, b, c3 = S[0], S[1], S[2]
    jobs = [(lambda: svc.hold_seats(ST, [a, b, c3])) if i % 2 else
            (lambda: svc.hold_seats(ST, [c3, b, a])) for i in range(50)]
    out = run_parallel(jobs)
    t = tally(out)
    check(t.get("OK", 0) == 1, f"exactly 1 winner (got {t})")
    check(svc.stats["deadlocks"] - before == 0, "0 deadlocks thanks to fixed lock order")
    check(counts(ST).get("HELD", 0) == 3, f"all or nothing: exactly 3 seats HELD (got {counts(ST)})")
    results["T3_multi_seat_opposite_order"] = {"outcome": t, "deadlocks": svc.stats["deadlocks"] - before, **lat(out)}

    print("T4  hold -> expire -> take over -> old owner cannot confirm (waits ~4 s)")
    reset(ST)
    tok1, _ = svc.hold_seats(ST, [S[20]], hold_seconds=2)
    try:
        svc.hold_seats(ST, [S[20]])
        check(False, "second customer must be blocked while hold is valid")
    except SeatConflict:
        check(True, "second customer blocked while first hold is valid")
    time.sleep(4)
    tok2, _ = svc.hold_seats(ST, [S[20]])
    check(True, "second customer takes over the EXPIRED hold")
    try:
        svc.confirm_booking(ST, [S[20]], tok1, "TV2TEST old owner")
        check(False, "old owner must not confirm")
    except HoldExpired:
        check(True, "old owner gets HoldExpired")
    check(svc.confirm_booking(ST, [S[20]], tok2, "TV2TEST new owner") is not None, "new owner confirms")
    results["T4_expiry_takeover"] = {"outcome": "pass"}

    print("T5  full flow and rules")
    reset(ST)
    try:
        svc.confirm_booking(ST, [S[5]], uuid.uuid4(), "TV2TEST nobody")
        check(False, "confirm without hold must fail")
    except HoldExpired:
        check(True, "confirm without a hold is rejected")
    tok, _ = svc.hold_seats(ST, [S[5], S[6]])
    svc.confirm_booking(ST, [S[5], S[6]], tok, "TV2TEST flow")
    check(counts(ST).get("BOOKED") == 2, "2 seats BOOKED after confirm")
    try:
        svc.hold_seats(ST, [S[6], S[7]])
        check(False, "booked seat must not be held")
    except SeatConflict as e:
        check(e.seats == [S[6]], f"BOOKED seat refused, seat {S[7]} untouched {e.seats}")
    tok, _ = svc.hold_seats(ST, [S[30]])
    check(svc.release_hold(ST, [S[30]], uuid.uuid4()) == 0, "release with wrong token does nothing")
    check(svc.release_hold(ST, [S[30]], tok) == 1, "owner releases own hold")
    svc.hold_seats(ST, [S[31]], hold_seconds=1)
    time.sleep(3)
    check(svc.release_expired_holds() >= 1, "clean-up releases expired holds")
    results["T5_flow_and_rules"] = {"outcome": "pass"}

    print("T6  database constraints still protect the data if code is bypassed")
    reset(ST)
    c = raw()
    try:
        c.cursor().execute("INSERT INTO dbo.ShowtimeSeat(ShowtimeId, SeatId, Status) VALUES (?,?,N'AVAILABLE')", ST, S[0])
        check(False, "duplicate (ShowtimeId, SeatId) must be rejected")
    except pyodbc.IntegrityError:
        check(True, "UNIQUE (ShowtimeId, SeatId) rejects a duplicate row")
    try:
        c.cursor().execute("UPDATE dbo.ShowtimeSeat SET Status=N'BOOKED' WHERE ShowtimeId=? AND SeatId=?", ST, S[0])
        check(False, "BOOKED without BookingId must be rejected")
    except pyodbc.IntegrityError:
        check(True, "CHECK constraint rejects BOOKED without BookingId")
    c.close()
    results["T6_constraints"] = {"outcome": "pass"}

    print("\nPROOF-1  NAIVE code (SELECT, then UPDATE with no lock) - expected to be WRONG")
    reset(ST)

    def naive(u):
        conn = raw(); cur = conn.cursor()
        try:
            if cur.execute("SELECT Status FROM dbo.ShowtimeSeat WHERE ShowtimeId=? AND SeatId=?", ST, S[40]).fetchone()[0] != "AVAILABLE":
                raise RuntimeError("taken")
            time.sleep(random.uniform(0.01, 0.05))           # payment / network delay
            bid = cur.execute("INSERT INTO dbo.Booking(CustomerName, Status) OUTPUT INSERTED.BookingId "
                              "VALUES (?, N'CONFIRMED')", f"TV2TEST naive {u}").fetchone()[0]
            cur.execute("UPDATE dbo.ShowtimeSeat SET Status=N'BOOKED', BookingId=?, HoldUntil=NULL "
                        "WHERE ShowtimeId=? AND SeatId=?", bid, ST, S[40])
            return bid
        finally:
            conn.close()

    out = run_parallel([lambda u=u: naive(u) for u in range(50)])
    n_ok = tally(out).get("OK", 0)
    print(f"  naive code: {n_ok} customers were told 'booked' for ONE seat  <-- double booking")
    results["PROOF1_naive_no_lock"] = {"customers_told_success": n_ok, "seats_available": 1}
    assert n_ok > 1, "naive demo did not reproduce the race (run again)"

    print("PROOF-2  lock order NOT fixed (A: a->b, B: b->a) - expected DEADLOCK (can take ~5 s per round)")

    def bad_order(first, second):
        conn = pyodbc.connect(CONN_STR, autocommit=False); cur = conn.cursor()
        try:
            sql = "SELECT 1 FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId=? AND SeatId=?"
            cur.execute(sql, ST, first).fetchall()
            time.sleep(0.2)
            cur.execute(sql, ST, second).fetchall()
            conn.commit()
            return "locked both"
        except pyodbc.Error as e:
            conn.rollback()
            raise Deadlock(str(e)) if "(1205)" in str(e) else e
        finally:
            conn.close()

    dead = 0
    for _ in range(3):
        reset(ST)
        out = run_parallel([lambda: bad_order(S[41], S[42]), lambda: bad_order(S[42], S[41])])
        dead += sum(1 for (n, _m), _t in out if n == "Deadlock")
    print(f"  unordered locking: {dead} deadlock(s) in 3 rounds (SQL Server aborts one session each time)")
    results["PROOF2_unordered_locking"] = {"deadlocks_in_3_rounds": dead}
    assert dead >= 1, "deadlock demo did not reproduce"

    reset(ST)
    print("\nSERVICE STATS:", svc.stats)
    results["service_stats"] = svc.stats
    json.dump(results, open("results.json", "w"), indent=2)
    print("\nALL TESTS PASSED  (details in results.json)")
    svc.close()


if __name__ == "__main__":
    if "--cleanup" in sys.argv:
        cleanup_test_data()
    else:
        main()
