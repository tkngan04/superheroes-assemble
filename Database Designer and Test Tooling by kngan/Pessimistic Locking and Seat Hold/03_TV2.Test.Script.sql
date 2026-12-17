/*
TV2 TEST SCRIPT - run after 01_TV2.Schema.Patch.sql and 02_TV2.Pessimistic.Booking.sql.

PART A  single-session functional tests (run the whole part with F5; takes ~8 seconds)
PART B  two-session concurrency demo (needs two SSMS query windows; screenshot it for the report)

Uses ShowtimeId = 1 and SeatId 1..6 from TV1's sample data and puts them back to AVAILABLE
at the end. Record ACTUAL outcomes; do not report a test as passed unless you ran it.
*/
USE CinemaTicketBooking;
GO

/* ===================== PART A ===================== */
SET NOCOUNT ON;
DECLARE @t1 UNIQUEIDENTIFIER, @t2 UNIQUEIDENTIFIER, @t3 UNIQUEIDENTIFIER,
        @u DATETIME2(0), @b INT, @n INT;

-- reset sample seats + earlier test bookings
UPDATE dbo.ShowtimeSeat SET Status = N'AVAILABLE', HoldUntil = NULL, BookingId = NULL, HoldToken = NULL WHERE ShowtimeId = 1;
DELETE FROM dbo.Booking WHERE CustomerName = N'TV2 Test Customer';

PRINT 'TEST A1: hold seats 2,1 (given in reverse order) -> both HELD with one token';
EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'2,1', @HoldToken = @t1 OUTPUT, @HoldUntil = @u OUTPUT;
SELECT @n = COUNT(*) FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 AND SeatId IN (1, 2) AND Status = N'HELD' AND HoldToken = @t1;
PRINT CASE WHEN @n = 2 THEN 'PASS' ELSE 'FAIL' END;

PRINT 'TEST A2: another customer asks for seats 2,3 -> SEAT_CONFLICT, seat 3 must stay AVAILABLE (all or nothing)';
BEGIN TRY
    EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'2,3', @HoldToken = @t2 OUTPUT, @HoldUntil = @u OUTPUT;
    PRINT 'FAIL: hold was unexpectedly accepted';
END TRY
BEGIN CATCH
    SELECT @n = COUNT(*) FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 AND SeatId = 3 AND Status = N'AVAILABLE';
    PRINT CASE WHEN ERROR_NUMBER() = 50001 AND @n = 1 THEN 'PASS: ' ELSE 'FAIL: ' END + ERROR_MESSAGE();
END CATCH;

PRINT 'TEST A3: confirm with a WRONG token -> HOLD_EXPIRED';
BEGIN TRY
    EXEC dbo.usp_ConfirmBooking @ShowtimeId = 1, @SeatIds = N'1,2', @HoldToken = '00000000-0000-0000-0000-000000000001',
                                @CustomerName = N'TV2 Test Customer', @BookingId = @b OUTPUT;
    PRINT 'FAIL: confirm with wrong token was accepted';
END TRY
BEGIN CATCH
    PRINT CASE WHEN ERROR_NUMBER() = 50002 THEN 'PASS: ' ELSE 'FAIL: ' END + ERROR_MESSAGE();
END CATCH;

PRINT 'TEST A4: confirm with the right token -> seats BOOKED, one Booking row';
EXEC dbo.usp_ConfirmBooking @ShowtimeId = 1, @SeatIds = N'1,2', @HoldToken = @t1,
                            @CustomerName = N'TV2 Test Customer', @BookingId = @b OUTPUT;
SELECT @n = COUNT(*) FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 AND SeatId IN (1, 2) AND Status = N'BOOKED' AND BookingId = @b;
PRINT CASE WHEN @n = 2 THEN 'PASS' ELSE 'FAIL' END;

PRINT 'TEST A5: hold a BOOKED seat -> SEAT_CONFLICT';
BEGIN TRY
    EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'2', @HoldToken = @t2 OUTPUT, @HoldUntil = @u OUTPUT;
    PRINT 'FAIL: booked seat was held';
END TRY
BEGIN CATCH
    PRINT CASE WHEN ERROR_NUMBER() = 50001 THEN 'PASS: ' ELSE 'FAIL: ' END + ERROR_MESSAGE();
END CATCH;

PRINT 'TEST A6: release with a wrong token does nothing, with the right token frees the seat';
EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'4', @HoldToken = @t3 OUTPUT, @HoldUntil = @u OUTPUT;
EXEC dbo.usp_ReleaseHold @ShowtimeId = 1, @SeatIds = N'4', @HoldToken = '00000000-0000-0000-0000-000000000001', @Released = @n OUTPUT;
PRINT CASE WHEN @n = 0 THEN 'PASS (wrong token released 0)' ELSE 'FAIL (wrong token released a seat)' END;
EXEC dbo.usp_ReleaseHold @ShowtimeId = 1, @SeatIds = N'4', @HoldToken = @t3, @Released = @n OUTPUT;
PRINT CASE WHEN @n = 1 THEN 'PASS (owner released 1)' ELSE 'FAIL' END;

PRINT 'TEST A7: expired hold is taken over by another customer; the old owner cannot confirm (waits 3 s)';
EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'5', @HoldSeconds = 1, @HoldToken = @t1 OUTPUT, @HoldUntil = @u OUTPUT;
WAITFOR DELAY '00:00:03';
EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'5', @HoldToken = @t2 OUTPUT, @HoldUntil = @u OUTPUT;
PRINT 'PASS: second customer took over the expired hold';
BEGIN TRY
    EXEC dbo.usp_ConfirmBooking @ShowtimeId = 1, @SeatIds = N'5', @HoldToken = @t1,
                                @CustomerName = N'TV2 Test Customer', @BookingId = @b OUTPUT;
    PRINT 'FAIL: old owner confirmed an expired hold';
END TRY
BEGIN CATCH
    PRINT CASE WHEN ERROR_NUMBER() = 50002 THEN 'PASS: ' ELSE 'FAIL: ' END + ERROR_MESSAGE();
END CATCH;

PRINT 'TEST A8: clean-up job releases expired holds (waits 3 s)';
EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'6', @HoldSeconds = 1, @HoldToken = @t3 OUTPUT, @HoldUntil = @u OUTPUT;
WAITFOR DELAY '00:00:03';
EXEC dbo.usp_ReleaseExpiredHolds @Released = @n OUTPUT;
PRINT CASE WHEN @n >= 1 THEN 'PASS: released ' + CAST(@n AS VARCHAR(10)) ELSE 'FAIL' END;

PRINT 'TEST A9: bad input is rejected';
BEGIN TRY
    EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'abc', @HoldToken = @t2 OUTPUT, @HoldUntil = @u OUTPUT;
    PRINT 'FAIL';
END TRY
BEGIN CATCH
    PRINT CASE WHEN ERROR_NUMBER() = 50003 THEN 'PASS: ' ELSE 'FAIL: ' END + ERROR_MESSAGE();
END CATCH;

-- put sample data back
UPDATE dbo.ShowtimeSeat SET Status = N'AVAILABLE', HoldUntil = NULL, BookingId = NULL, HoldToken = NULL WHERE ShowtimeId = 1;
DELETE FROM dbo.Booking WHERE CustomerName = N'TV2 Test Customer';
PRINT 'PART A finished, sample data restored.';
GO

/* ===================== PART B: two-session concurrency demo =====================
Goal: two customers choose the same seat at the same moment; exactly one wins.

STEP 1 - Window A (run first):
    DECLARE @t UNIQUEIDENTIFIER, @u DATETIME2(0);
    SELECT SYSDATETIME() AS A_Start;
    EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'1,2', @DemoDelaySeconds = 20,
                           @HoldToken = @t OUTPUT, @HoldUntil = @u OUTPUT;
    SELECT SYSDATETIME() AS A_End, @t AS TokenA, @u AS HoldUntil;
    -- A takes the locks on seats 1 and 2 and pauses 20 s before writing.

STEP 2 - Window B (within 20 s of step 1):
    DECLARE @t UNIQUEIDENTIFIER, @u DATETIME2(0);
    SELECT SYSDATETIME() AS B_Start;
    EXEC dbo.usp_HoldSeats @ShowtimeId = 1, @SeatIds = N'2,3',
                           @HoldToken = @t OUTPUT, @HoldUntil = @u OUTPUT;
    -- EXPECTED: B hangs ("Executing...") until A finishes, then fails with
    --           SEAT_CONFLICT: seats 2    (message 50001). Seat 3 is NOT held (all or nothing).
    -- Take a screenshot while B is waiting and another one after the error.

STEP 3 - verify (any window):
    SELECT SeatId, Status, HoldUntil, HoldToken FROM dbo.ShowtimeSeat WHERE ShowtimeId = 1 ORDER BY SeatId;
    -- seats 1,2 = HELD (token A), seat 3 = AVAILABLE.

STEP 4 - different seats do not block each other:
    Window A: EXEC usp_HoldSeats ... @SeatIds = N'4', @DemoDelaySeconds = 15 ...
    Window B: EXEC usp_HoldSeats ... @SeatIds = N'5' ...   -> returns immediately.

STEP 5 - see the waiting while it happens (third window):
    SELECT session_id, blocking_session_id, wait_type, wait_time, command
    FROM sys.dm_exec_requests WHERE blocking_session_id <> 0;

STEP 6 - restore sample data:
    UPDATE dbo.ShowtimeSeat SET Status = N'AVAILABLE', HoldUntil = NULL, BookingId = NULL, HoldToken = NULL WHERE ShowtimeId = 1;

Do not run any of this against real data.
*/
