/*
TV1 TEST SCRIPT — run after 01_Create_Database.sql
This script uses transactions and rolls back its test booking so sample data remains clean.
Run on a fresh setup first. Expected behavior is described in comments.
*/
USE CinemaTicketBooking;
GO

PRINT 'TEST 1: Seed data exists';
SELECT 'Movie' AS TableName, COUNT(*) AS ActualRows, 2 AS ExpectedRows FROM dbo.Movie
UNION ALL SELECT 'CinemaRoom', COUNT(*), 2 FROM dbo.CinemaRoom
UNION ALL SELECT 'Seat', COUNT(*), 6 FROM dbo.Seat
UNION ALL SELECT 'Showtime', COUNT(*), 1 FROM dbo.Showtime
UNION ALL SELECT 'ShowtimeSeat', COUNT(*), 6 FROM dbo.ShowtimeSeat;
GO

PRINT 'TEST 2: UNIQUE (ShowtimeId, SeatId) rejects a duplicate seat-showtime pair';
BEGIN TRY
    INSERT INTO dbo.ShowtimeSeat (ShowtimeId, SeatId, Status)
    VALUES (1, 1, N'AVAILABLE');
    PRINT 'FAIL: duplicate row was unexpectedly accepted.';
END TRY
BEGIN CATCH
    PRINT 'PASS: duplicate row rejected by database constraint.';
    PRINT ERROR_MESSAGE();
END CATCH;
GO

PRINT 'TEST 3: Invalid booking status is rejected by CHECK constraint';
BEGIN TRY
    INSERT INTO dbo.Booking (CustomerName, Status)
    VALUES (N'Test Invalid Status', N'NOT_A_STATUS');
    PRINT 'FAIL: invalid status was unexpectedly accepted.';
END TRY
BEGIN CATCH
    PRINT 'PASS: invalid booking status rejected.';
    PRINT ERROR_MESSAGE();
END CATCH;
GO

PRINT 'TEST 4: A valid booking can be created and rolled back';
BEGIN TRANSACTION;
BEGIN TRY
    DECLARE @BookingId INT;
    INSERT INTO dbo.Booking (CustomerName, Status)
    VALUES (N'Test Customer', N'CONFIRMED');
    SET @BookingId = SCOPE_IDENTITY();

    UPDATE dbo.ShowtimeSeat
    SET Status = N'BOOKED', BookingId = @BookingId, HoldUntil = NULL
    WHERE ShowtimeId = 1 AND SeatId = 1 AND Status = N'AVAILABLE';

    IF @@ROWCOUNT = 1
        PRINT 'PASS: one available seat changed to BOOKED.';
    ELSE
        PRINT 'FAIL: expected exactly one row to be updated.';
END TRY
BEGIN CATCH
    PRINT 'FAIL: ' + ERROR_MESSAGE();
END CATCH;
ROLLBACK TRANSACTION;
GO

PRINT 'TEST 5: Seat availability query';
SELECT ShowtimeId, SeatRow, SeatNumber, EffectiveStatus
FROM dbo.vw_ShowtimeSeatStatus
WHERE ShowtimeId = 1
ORDER BY SeatRow, SeatNumber;
GO

/*
CONCURRENCY TEST — manual two-session procedure (requires two SSMS query windows):
A. Open Window A and Window B; connect both to CinemaTicketBooking.
B. In Window A, run:
   BEGIN TRAN;
   UPDATE dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK)
   SET Status = N'HELD', HoldUntil = DATEADD(MINUTE, 5, SYSDATETIME())
   WHERE ShowtimeId = 1 AND SeatId = 1 AND Status = N'AVAILABLE';
   SELECT @@ROWCOUNT AS RowsUpdated;
   -- Pause here without COMMIT.
C. In Window B, run the same UPDATE statement for ShowtimeId=1 and SeatId=1.
   It should wait for Window A to finish, then update 0 rows if Window A commits.
D. In Window A, run COMMIT; then check Window B's RowsUpdated.
E. After recording the result, release the test hold:
   UPDATE dbo.ShowtimeSeat SET Status=N'AVAILABLE', HoldUntil=NULL
   WHERE ShowtimeId=1 AND SeatId=1 AND Status=N'HELD';
   Do not run this against production data.

For different-seat test, use SeatId=2 in Window B while Window A updates SeatId=1.
Record actual outcomes and elapsed time. The unique constraint prevents duplicate seat-showtime
rows; application booking logic still needs transaction/locking and status checks to prevent
double booking.
*/
