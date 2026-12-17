/*
PATCH (proposed by TV4, needs team agreement - see docs/INTEGRATION_NOTES.md)
Run AFTER 01_Create_Database.sql.

Why: the agreed CHECK constraint says a HELD seat has BookingId = NULL, so nothing in the current schema
records WHO holds the seat. Without an owner, any client could confirm someone else's hold.
HoldToken is a random GUID returned to the client when it holds seats; confirming a booking and
releasing a hold both require that token. Additive and nullable: existing TV1 scripts keep working.
*/
USE CinemaTicketBooking;
GO

IF COL_LENGTH('dbo.ShowtimeSeat', 'HoldToken') IS NULL
    ALTER TABLE dbo.ShowtimeSeat ADD HoldToken UNIQUEIDENTIFIER NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ShowtimeSeat_HoldToken' AND object_id = OBJECT_ID(N'dbo.ShowtimeSeat'))
    CREATE INDEX IX_ShowtimeSeat_HoldToken ON dbo.ShowtimeSeat (HoldToken) WHERE HoldToken IS NOT NULL;
GO

SELECT COL_LENGTH('dbo.ShowtimeSeat', 'HoldToken') AS HoldTokenColumnExists;
GO
