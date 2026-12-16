/*
PROJECT: Cinema Ticket Booking System
ROLE: TV1 - Database Designer and Test
PLATFORM: Microsoft SQL Server Express + SSMS

IMPORTANT:
- This setup script is intended for a fresh local SQL Server instance.
- If the database already exists, do not rerun blindly; use a fresh database or remove it only if you understand the consequences.
- Database-level UNIQUE(ShowtimeId, SeatId) is the final safeguard against duplicate seat records per showtime.
*/
IF DB_ID(N'CinemaTicketBooking') IS NULL
    CREATE DATABASE CinemaTicketBooking;
GO

USE CinemaTicketBooking;
GO

CREATE TABLE dbo.Movie (
    MovieId INT IDENTITY(1,1) CONSTRAINT PK_Movie PRIMARY KEY,
    Title NVARCHAR(200) NOT NULL,
    DurationMinutes INT NOT NULL CONSTRAINT CK_Movie_Duration CHECK (DurationMinutes > 0),
    Genre NVARCHAR(100) NULL,
    Description NVARCHAR(1000) NULL
);
GO

CREATE TABLE dbo.CinemaRoom (
    RoomId INT IDENTITY(1,1) CONSTRAINT PK_CinemaRoom PRIMARY KEY,
    RoomName NVARCHAR(50) NOT NULL CONSTRAINT UQ_CinemaRoom_RoomName UNIQUE
);
GO

CREATE TABLE dbo.Seat (
    SeatId INT IDENTITY(1,1) CONSTRAINT PK_Seat PRIMARY KEY,
    RoomId INT NOT NULL,
    SeatRow CHAR(1) NOT NULL,
    SeatNumber INT NOT NULL CONSTRAINT CK_Seat_Number CHECK (SeatNumber > 0),
    SeatType NVARCHAR(20) NOT NULL CONSTRAINT DF_Seat_SeatType DEFAULT N'STANDARD',
    CONSTRAINT FK_Seat_CinemaRoom FOREIGN KEY (RoomId) REFERENCES dbo.CinemaRoom(RoomId),
    CONSTRAINT UQ_Seat_Room_Position UNIQUE (RoomId, SeatRow, SeatNumber),
    CONSTRAINT CK_Seat_Type CHECK (SeatType IN (N'STANDARD', N'VIP'))
);
GO

CREATE TABLE dbo.Showtime (
    ShowtimeId INT IDENTITY(1,1) CONSTRAINT PK_Showtime PRIMARY KEY,
    MovieId INT NOT NULL,
    RoomId INT NOT NULL,
    StartTime DATETIME2(0) NOT NULL,
    CONSTRAINT FK_Showtime_Movie FOREIGN KEY (MovieId) REFERENCES dbo.Movie(MovieId),
    CONSTRAINT FK_Showtime_CinemaRoom FOREIGN KEY (RoomId) REFERENCES dbo.CinemaRoom(RoomId),
    CONSTRAINT UQ_Showtime_Room_Start UNIQUE (RoomId, StartTime)
);
GO

CREATE TABLE dbo.Booking (
    BookingId INT IDENTITY(1,1) CONSTRAINT PK_Booking PRIMARY KEY,
    CustomerName NVARCHAR(100) NOT NULL,
    BookingTime DATETIME2(0) NOT NULL CONSTRAINT DF_Booking_BookingTime DEFAULT SYSDATETIME(),
    Status NVARCHAR(20) NOT NULL CONSTRAINT DF_Booking_Status DEFAULT N'PENDING',
    CONSTRAINT CK_Booking_Status CHECK (Status IN (N'PENDING', N'CONFIRMED', N'CANCELLED'))
);
GO

CREATE TABLE dbo.ShowtimeSeat (
    ShowtimeSeatId INT IDENTITY(1,1) CONSTRAINT PK_ShowtimeSeat PRIMARY KEY,
    ShowtimeId INT NOT NULL,
    SeatId INT NOT NULL,
    Status NVARCHAR(20) NOT NULL CONSTRAINT DF_ShowtimeSeat_Status DEFAULT N'AVAILABLE',
    HoldUntil DATETIME2(0) NULL,
    BookingId INT NULL,
    Version ROWVERSION,
    CONSTRAINT FK_ShowtimeSeat_Showtime FOREIGN KEY (ShowtimeId) REFERENCES dbo.Showtime(ShowtimeId),
    CONSTRAINT FK_ShowtimeSeat_Seat FOREIGN KEY (SeatId) REFERENCES dbo.Seat(SeatId),
    CONSTRAINT FK_ShowtimeSeat_Booking FOREIGN KEY (BookingId) REFERENCES dbo.Booking(BookingId),
    CONSTRAINT UQ_ShowtimeSeat_Showtime_Seat UNIQUE (ShowtimeId, SeatId),
    CONSTRAINT CK_ShowtimeSeat_Status CHECK (
        (Status = N'AVAILABLE' AND HoldUntil IS NULL AND BookingId IS NULL)
        OR (Status = N'HELD' AND HoldUntil IS NOT NULL AND BookingId IS NULL)
        OR (Status = N'BOOKED' AND HoldUntil IS NULL AND BookingId IS NOT NULL)
    )
);
GO

/* Seed data for a fresh database */
INSERT INTO dbo.Movie (Title, DurationMinutes, Genre, Description)
VALUES
(N'The Sample Adventure', 120, N'Adventure', N'Sample movie for database testing'),
(N'The Sample Mystery', 105, N'Mystery', N'Second sample movie');

INSERT INTO dbo.CinemaRoom (RoomName)
VALUES (N'Room 1'), (N'Room 2');

INSERT INTO dbo.Seat (RoomId, SeatRow, SeatNumber, SeatType)
VALUES
(1, 'A', 1, N'STANDARD'),
(1, 'A', 2, N'STANDARD'),
(1, 'A', 3, N'VIP'),
(1, 'A', 4, N'STANDARD'),
(1, 'B', 1, N'STANDARD'),
(1, 'B', 2, N'STANDARD');

INSERT INTO dbo.Showtime (MovieId, RoomId, StartTime)
VALUES (1, 1, '2027-01-15T19:00:00');

INSERT INTO dbo.ShowtimeSeat (ShowtimeId, SeatId, Status)
SELECT 1, SeatId, N'AVAILABLE'
FROM dbo.Seat
WHERE RoomId = 1;
GO

/* Query 1: Seat availability. An expired hold is displayed as available,
   but the booking/hold operation must atomically release and recheck it before updating. */
CREATE OR ALTER VIEW dbo.vw_ShowtimeSeatStatus
AS
SELECT
    ss.ShowtimeSeatId, ss.ShowtimeId, ss.SeatId,
    s.SeatRow, s.SeatNumber, s.SeatType,
    CASE WHEN ss.Status = N'HELD' AND ss.HoldUntil <= SYSDATETIME()
         THEN N'AVAILABLE'
         ELSE ss.Status END AS EffectiveStatus,
    ss.HoldUntil
FROM dbo.ShowtimeSeat AS ss
JOIN dbo.Seat AS s ON s.SeatId = ss.SeatId;
GO

/* Query 2: Booking history */
CREATE OR ALTER VIEW dbo.vw_BookingHistory
AS
SELECT
    b.BookingId, b.CustomerName, b.BookingTime, b.Status AS BookingStatus,
    m.Title AS MovieTitle, sh.StartTime,
    s.SeatRow, s.SeatNumber, ss.Status AS SeatStatus
FROM dbo.Booking AS b
JOIN dbo.ShowtimeSeat AS ss ON ss.BookingId = b.BookingId
JOIN dbo.Showtime AS sh ON sh.ShowtimeId = ss.ShowtimeId
JOIN dbo.Movie AS m ON m.MovieId = sh.MovieId
JOIN dbo.Seat AS s ON s.SeatId = ss.SeatId;
GO

/* Check setup */
SELECT N'Movie' AS TableName, COUNT(*) AS TotalRows FROM dbo.Movie
UNION ALL SELECT N'CinemaRoom', COUNT(*) FROM dbo.CinemaRoom
UNION ALL SELECT N'Seat', COUNT(*) FROM dbo.Seat
UNION ALL SELECT N'Showtime', COUNT(*) FROM dbo.Showtime
UNION ALL SELECT N'Booking', COUNT(*) FROM dbo.Booking
UNION ALL SELECT N'ShowtimeSeat', COUNT(*) FROM dbo.ShowtimeSeat;
GO
