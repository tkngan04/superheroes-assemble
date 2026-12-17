/*
TV2 - MANUAL DEMOS FOR THE REPORT (SSMS, two query windows)
Run after 01_Create_Database.sql and 02_patch_hold_token.sql. Uses ShowtimeId = 1, SeatId 1..6.
Take screenshots; write down what you REALLY see (do not copy the "expected" text into the report).

DEMO 1  pessimistic locking: the second customer WAITS, then is refused        (what the strategy does)
DEMO 2  NO lock (naive code): both customers think they got the seat           (proof the problem is real)
DEMO 3  locks in different order: DEADLOCK (error 1205)                        (why the order is fixed)
DEMO 3b same order: no deadlock, the second window just waits

Before every demo run the RESET block at the bottom.
*/
USE CinemaTicketBooking;
GO

/* ====================================================================================
   DEMO 1 - pessimistic locking (UPDLOCK)
   ==================================================================================== */
-- ---- WINDOW A: run first ---------------------------------------------------------
BEGIN TRANSACTION;
SELECT SYSDATETIME() AS A_started;
SELECT SeatId, Status FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 1;
WAITFOR DELAY '00:00:20';                      -- A keeps the lock for 20 s
UPDATE dbo.ShowtimeSeat
SET Status = N'HELD', HoldUntil = DATEADD(SECOND, 300, SYSDATETIME()), HoldToken = NEWID(), BookingId = NULL
WHERE ShowtimeId = 1 AND SeatId = 1;
COMMIT TRANSACTION;
SELECT SYSDATETIME() AS A_committed;

-- ---- WINDOW B: start within 20 s of window A --------------------------------------
BEGIN TRANSACTION;
SELECT SYSDATETIME() AS B_started;
SELECT SeatId, Status FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 1;  -- WAITS here
SELECT SYSDATETIME() AS B_got_the_lock;
ROLLBACK TRANSACTION;
-- EXPECTED: B hangs ("Executing...") until A commits, then shows Status = HELD -> B must refuse.
-- Screenshot 1: B while waiting. Screenshot 2: B after A_committed (B_got_the_lock >= A_committed).
-- Third window (while B waits) shows who blocks whom:
--   SELECT session_id, blocking_session_id, wait_type, wait_time FROM sys.dm_exec_requests WHERE blocking_session_id <> 0;

/* ====================================================================================
   DEMO 2 - NO LOCK (deliberately wrong)
   ==================================================================================== */
-- ---- WINDOW A: run first ---------------------------------------------------------
SELECT Status AS A_sees FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 AND SeatId = 2;      -- plain read, no lock
WAITFOR DELAY '00:00:20';
UPDATE dbo.ShowtimeSeat                                                                  -- no status condition
SET Status = N'HELD', HoldUntil = DATEADD(SECOND, 300, SYSDATETIME()), HoldToken = NEWID(), BookingId = NULL
WHERE ShowtimeId = 1 AND SeatId = 2;
SELECT N'A believes it holds seat 2' AS A_result;

-- ---- WINDOW B: start within 20 s of window A (same statements) -------------------
SELECT Status AS B_sees FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 AND SeatId = 2;
WAITFOR DELAY '00:00:05';
UPDATE dbo.ShowtimeSeat
SET Status = N'HELD', HoldUntil = DATEADD(SECOND, 300, SYSDATETIME()), HoldToken = NEWID(), BookingId = NULL
WHERE ShowtimeId = 1 AND SeatId = 2;
SELECT N'B believes it holds seat 2' AS B_result;
-- EXPECTED: both windows print "believes it holds seat 2", but only ONE HoldToken survives:
SELECT SeatId, Status, HoldToken FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 AND SeatId = 2;
-- The customer whose token was overwritten has silently lost the seat = double booking.

/* ====================================================================================
   DEMO 3 - different lock order -> deadlock
   ==================================================================================== */
-- ---- WINDOW A: seat 3 then seat 4 ------------------------------------------------
BEGIN TRANSACTION;
SELECT SeatId FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 3;
WAITFOR DELAY '00:00:10';
SELECT SeatId FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 4;
COMMIT TRANSACTION;

-- ---- WINDOW B: seat 4 then seat 3 (start within 10 s of window A) ----------------
BEGIN TRANSACTION;
SELECT SeatId FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 4;
WAITFOR DELAY '00:00:10';
SELECT SeatId FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 3;
COMMIT TRANSACTION;
-- EXPECTED: SQL Server detects the circular wait and kills one window with error 1205
-- ("Transaction was deadlocked ... chosen as the deadlock victim"). It can take a few seconds.
-- Screenshot the error message. If the victim window is still open run: ROLLBACK TRANSACTION;

/* ====================================================================================
   DEMO 3b - same order (what pessimisticStrategy.js does): no deadlock
   ==================================================================================== */
-- WINDOW A: as in DEMO 3 (seat 3 then seat 4).
-- WINDOW B: seat 3 FIRST, then seat 4:
BEGIN TRANSACTION;
SELECT SeatId FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 3;   -- waits for A
SELECT SeatId FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK) WHERE ShowtimeId = 1 AND SeatId = 4;
COMMIT TRANSACTION;
-- EXPECTED: B simply waits until A commits, then both finish; no error 1205.

/* ====================================================================================
   RESET (run before each demo; also if a window was left with an open transaction: ROLLBACK first)
   ==================================================================================== */
UPDATE dbo.ShowtimeSeat
SET Status = N'AVAILABLE', HoldUntil = NULL, HoldToken = NULL, BookingId = NULL
WHERE ShowtimeId = 1 AND Status <> N'BOOKED';
SELECT SeatId, Status, HoldToken FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 ORDER BY SeatId;
