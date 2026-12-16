USE CinemaTicketBooking;
GO

-- 1. Available seats for one showtime (sample ShowtimeId = 1)
DECLARE @ShowtimeId INT = 1;
SELECT ShowtimeSeatId, SeatRow, SeatNumber, SeatType, EffectiveStatus, HoldUntil
FROM dbo.vw_ShowtimeSeatStatus
WHERE ShowtimeId = @ShowtimeId
  AND EffectiveStatus = N'AVAILABLE'
ORDER BY SeatRow, SeatNumber;
GO

-- 2. Booking history
SELECT *
FROM dbo.vw_BookingHistory
ORDER BY BookingTime DESC, BookingId DESC;
GO

-- 3. Inspect constraints and tables
SELECT TABLE_NAME
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_TYPE = 'BASE TABLE'
ORDER BY TABLE_NAME;

SELECT name AS ConstraintName, type_desc
FROM sys.objects
WHERE type IN ('PK', 'F', 'UQ', 'C')
ORDER BY type_desc, name;
GO
