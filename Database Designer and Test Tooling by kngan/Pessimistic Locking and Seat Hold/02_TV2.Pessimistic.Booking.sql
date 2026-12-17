/*
TV2 - PESSIMISTIC LOCKING + TEMPORARY SEAT HOLD  (SQL Server / T-SQL)
Run after 01_Create.Database.sql and 01_TV2.Schema.Patch.sql.

FLOW
  1. usp_HoldSeats          user picks seats  -> seats become HELD for N seconds, returns a HoldToken
  2. usp_ConfirmBooking     payment OK        -> HELD seats of that token become BOOKED + a Booking row
     usp_ReleaseHold        user cancels      -> HELD seats go back to AVAILABLE
     usp_ReleaseExpiredHolds (optional job)   -> tidy up expired holds

ERRORS (THROW, catch them in the backend)
  50001  SEAT_CONFLICT: seats 3,5     some seat is held / booked by someone else
  50002  HOLD_EXPIRED: seats ...      hold timed out or the token does not own the seat
  50003  INVALID_INPUT: ...           empty or non-numeric seat list
  50004  SEAT_NOT_FOUND: seats ...    seat does not exist in this showtime
  1222   lock request timeout         (retry)   1205 deadlock victim (retry)

DESIGN RULES
  - Seats are locked ONE BY ONE in ASCENDING SeatId order (explicit loop), so two
    sessions can never wait for each other in a circle -> no deadlock.
  - A seat is CHECKED only AFTER its row is locked (UPDLOCK), so check + write is atomic.
  - All or nothing: if any seat is unavailable nothing is changed.
  - SYSDATETIME() is the real current time (it is not frozen at transaction start).
  - SET LOCK_TIMEOUT 3000: never wait more than 3 s for a lock.
  - Procedures start their own transaction: call them OUTSIDE a transaction
    (autocommit connection); an outer transaction would be rolled back on error.
  - Seat list is a string such as N'1,2,3' (needs SQL Server 2016+ for STRING_SPLIT).
  - Names do not start with sp_ on purpose (SQL Server treats sp_ specially).
*/
USE CinemaTicketBooking;
GO

/* ===================== 1. HOLD ===================== */
CREATE OR ALTER PROCEDURE dbo.usp_HoldSeats
    @ShowtimeId       INT,
    @SeatIds          NVARCHAR(MAX),            -- e.g. N'3,1,2'
    @HoldSeconds      INT = 300,                -- 5 minutes
    @DemoDelaySeconds INT = 0,                  -- DEMO ONLY: pause while holding the locks
    @HoldToken        UNIQUEIDENTIFIER OUTPUT,
    @HoldUntil        DATETIME2(0)     OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET LOCK_TIMEOUT 3000;

    DECLARE @Seats TABLE (SeatId INT NOT NULL PRIMARY KEY);
    DECLARE @Msg NVARCHAR(2048), @Missing NVARCHAR(1000) = N'', @Taken NVARCHAR(1000) = N'';
    DECLARE @Id INT = 0, @Status NVARCHAR(20), @Until DATETIME2(0), @Delay VARCHAR(8);

    IF EXISTS (SELECT 1 FROM STRING_SPLIT(@SeatIds, N',')
               WHERE LTRIM(RTRIM(value)) <> N'' AND TRY_CAST(LTRIM(RTRIM(value)) AS INT) IS NULL)
    BEGIN
        SET @Msg = N'INVALID_INPUT: seat list must contain integers separated by commas';
        THROW 50003, @Msg, 1;
    END;

    INSERT INTO @Seats (SeatId)
    SELECT DISTINCT TRY_CAST(LTRIM(RTRIM(value)) AS INT)
    FROM STRING_SPLIT(@SeatIds, N',')
    WHERE TRY_CAST(LTRIM(RTRIM(value)) AS INT) IS NOT NULL;

    IF NOT EXISTS (SELECT 1 FROM @Seats)
    BEGIN
        SET @Msg = N'INVALID_INPUT: no seat given';
        THROW 50003, @Msg, 1;
    END;

    BEGIN TRY
        BEGIN TRANSACTION;

        -- (a) lock each seat row, smallest SeatId first
        WHILE 1 = 1
        BEGIN
            SELECT TOP (1) @Id = SeatId FROM @Seats WHERE SeatId > @Id ORDER BY SeatId;
            IF @@ROWCOUNT = 0 BREAK;

            SET @Status = NULL; SET @Until = NULL;
            SELECT @Status = Status, @Until = HoldUntil
            FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK)      -- other sessions WAIT here
            WHERE ShowtimeId = @ShowtimeId AND SeatId = @Id;

            -- (b) the lock is ours: now it is safe to look at the status
            IF @Status IS NULL
                SET @Missing += CONCAT(@Id, N',');
            ELSE IF NOT (@Status = N'AVAILABLE'
                         OR (@Status = N'HELD' AND @Until <= SYSDATETIME()))   -- expired hold may be taken over
                SET @Taken += CONCAT(@Id, N',');
        END;

        IF LEN(@Missing) > 0
        BEGIN
            SET @Msg = CONCAT(N'SEAT_NOT_FOUND: seats ', LEFT(@Missing, LEN(@Missing) - 1));
            THROW 50004, @Msg, 1;
        END;
        IF LEN(@Taken) > 0
        BEGIN
            SET @Msg = CONCAT(N'SEAT_CONFLICT: seats ', LEFT(@Taken, LEN(@Taken) - 1));
            THROW 50001, @Msg, 1;
        END;

        IF @DemoDelaySeconds > 0           -- demo only: lets you see the other session wait
        BEGIN
            SET @Delay = CONVERT(VARCHAR(8), DATEADD(SECOND, @DemoDelaySeconds, CAST(0 AS DATETIME)), 108);
            WAITFOR DELAY @Delay;
        END;

        -- (c) all seats are free and locked by us: write
        SET @HoldToken = NEWID();
        SET @HoldUntil = DATEADD(SECOND, @HoldSeconds, SYSDATETIME());

        UPDATE dbo.ShowtimeSeat
        SET Status = N'HELD', HoldUntil = @HoldUntil, HoldToken = @HoldToken, BookingId = NULL
        WHERE ShowtimeId = @ShowtimeId AND SeatId IN (SELECT SeatId FROM @Seats);

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;
GO

/* ===================== 2. CONFIRM ===================== */
CREATE OR ALTER PROCEDURE dbo.usp_ConfirmBooking
    @ShowtimeId   INT,
    @SeatIds      NVARCHAR(MAX),
    @HoldToken    UNIQUEIDENTIFIER,
    @CustomerName NVARCHAR(100),
    @BookingId    INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET LOCK_TIMEOUT 3000;

    DECLARE @Seats TABLE (SeatId INT NOT NULL PRIMARY KEY);
    DECLARE @Msg NVARCHAR(2048), @Missing NVARCHAR(1000) = N'', @Bad NVARCHAR(1000) = N'';
    DECLARE @Id INT = 0, @Status NVARCHAR(20), @Until DATETIME2(0), @Token UNIQUEIDENTIFIER;

    IF EXISTS (SELECT 1 FROM STRING_SPLIT(@SeatIds, N',')
               WHERE LTRIM(RTRIM(value)) <> N'' AND TRY_CAST(LTRIM(RTRIM(value)) AS INT) IS NULL)
    BEGIN
        SET @Msg = N'INVALID_INPUT: seat list must contain integers separated by commas';
        THROW 50003, @Msg, 1;
    END;

    INSERT INTO @Seats (SeatId)
    SELECT DISTINCT TRY_CAST(LTRIM(RTRIM(value)) AS INT)
    FROM STRING_SPLIT(@SeatIds, N',')
    WHERE TRY_CAST(LTRIM(RTRIM(value)) AS INT) IS NOT NULL;

    IF NOT EXISTS (SELECT 1 FROM @Seats)
    BEGIN
        SET @Msg = N'INVALID_INPUT: no seat given';
        THROW 50003, @Msg, 1;
    END;

    BEGIN TRY
        BEGIN TRANSACTION;

        WHILE 1 = 1
        BEGIN
            SELECT TOP (1) @Id = SeatId FROM @Seats WHERE SeatId > @Id ORDER BY SeatId;
            IF @@ROWCOUNT = 0 BREAK;

            SET @Status = NULL; SET @Until = NULL; SET @Token = NULL;
            SELECT @Status = Status, @Until = HoldUntil, @Token = HoldToken
            FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK)
            WHERE ShowtimeId = @ShowtimeId AND SeatId = @Id;

            IF @Status IS NULL
                SET @Missing += CONCAT(@Id, N',');
            ELSE IF NOT (@Status = N'HELD' AND @Token = @HoldToken AND @Until > SYSDATETIME())
                SET @Bad += CONCAT(@Id, N',');
        END;

        IF LEN(@Missing) > 0
        BEGIN
            SET @Msg = CONCAT(N'SEAT_NOT_FOUND: seats ', LEFT(@Missing, LEN(@Missing) - 1));
            THROW 50004, @Msg, 1;
        END;
        IF LEN(@Bad) > 0
        BEGIN
            SET @Msg = CONCAT(N'HOLD_EXPIRED: hold expired or not owned by this token, seats ', LEFT(@Bad, LEN(@Bad) - 1));
            THROW 50002, @Msg, 1;
        END;

        INSERT INTO dbo.Booking (CustomerName, Status) VALUES (@CustomerName, N'CONFIRMED');
        SET @BookingId = SCOPE_IDENTITY();

        UPDATE dbo.ShowtimeSeat
        SET Status = N'BOOKED', HoldUntil = NULL, HoldToken = NULL, BookingId = @BookingId
        WHERE ShowtimeId = @ShowtimeId AND SeatId IN (SELECT SeatId FROM @Seats);

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;
GO

/* ===================== 3. RELEASE (user cancels) ===================== */
CREATE OR ALTER PROCEDURE dbo.usp_ReleaseHold
    @ShowtimeId INT,
    @SeatIds    NVARCHAR(MAX),
    @HoldToken  UNIQUEIDENTIFIER,
    @Released   INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET LOCK_TIMEOUT 3000;

    DECLARE @Seats TABLE (SeatId INT NOT NULL PRIMARY KEY);
    DECLARE @Id INT = 0, @Dummy INT;

    INSERT INTO @Seats (SeatId)
    SELECT DISTINCT TRY_CAST(LTRIM(RTRIM(value)) AS INT)
    FROM STRING_SPLIT(@SeatIds, N',')
    WHERE TRY_CAST(LTRIM(RTRIM(value)) AS INT) IS NOT NULL;

    BEGIN TRY
        BEGIN TRANSACTION;

        WHILE 1 = 1                         -- same ascending order -> cannot deadlock with the others
        BEGIN
            SELECT TOP (1) @Id = SeatId FROM @Seats WHERE SeatId > @Id ORDER BY SeatId;
            IF @@ROWCOUNT = 0 BREAK;

            SELECT @Dummy = SeatId
            FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK)
            WHERE ShowtimeId = @ShowtimeId AND SeatId = @Id;
        END;

        UPDATE dbo.ShowtimeSeat
        SET Status = N'AVAILABLE', HoldUntil = NULL, HoldToken = NULL
        WHERE ShowtimeId = @ShowtimeId AND SeatId IN (SELECT SeatId FROM @Seats)
          AND Status = N'HELD' AND HoldToken = @HoldToken;
        SET @Released = @@ROWCOUNT;

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;
GO

/* ===================== 4. CLEAN-UP JOB (optional) ===================== */
-- Not needed for correctness (usp_HoldSeats can already take over an expired hold).
-- READPAST = skip rows that are locked right now, so this never blocks real users.
CREATE OR ALTER PROCEDURE dbo.usp_ReleaseExpiredHolds
    @Released INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET LOCK_TIMEOUT 3000;

    UPDATE ss
    SET Status = N'AVAILABLE', HoldUntil = NULL, HoldToken = NULL
    FROM dbo.ShowtimeSeat AS ss WITH (READPAST, UPDLOCK, ROWLOCK)
    WHERE ss.Status = N'HELD' AND ss.HoldUntil <= SYSDATETIME();
    SET @Released = @@ROWCOUNT;
END;
GO

SELECT name AS CreatedProcedure FROM sys.procedures WHERE name LIKE N'usp[_]%' ORDER BY name;
GO
