/*
TV2 SCHEMA PATCH - run ONCE, after TV1's 01_Create.Database.sql.

WHY: TV1's ShowtimeSeat has no column that says WHO is holding a seat, so any
customer could confirm a seat held by someone else. This patch adds a single
column, HoldToken (a GUID created by each hold), and updates the CHECK
constraint so the three columns stay consistent with Status.

TEAM: TV1 must approve this change (it edits TV1's table). Nothing else in
TV1's tables/views is touched; vw_ShowtimeSeatStatus and vw_BookingHistory
keep working unchanged.
*/
USE CinemaTicketBooking;
GO

IF COL_LENGTH(N'dbo.ShowtimeSeat', N'HoldToken') IS NULL
    ALTER TABLE dbo.ShowtimeSeat ADD HoldToken UNIQUEIDENTIFIER NULL;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_ShowtimeSeat_Status')
    ALTER TABLE dbo.ShowtimeSeat DROP CONSTRAINT CK_ShowtimeSeat_Status;
GO

ALTER TABLE dbo.ShowtimeSeat ADD CONSTRAINT CK_ShowtimeSeat_Status CHECK (
       (Status = N'AVAILABLE' AND HoldUntil IS NULL     AND BookingId IS NULL     AND HoldToken IS NULL)
    OR (Status = N'HELD'      AND HoldUntil IS NOT NULL AND BookingId IS NULL     AND HoldToken IS NOT NULL)
    OR (Status = N'BOOKED'    AND HoldUntil IS NULL     AND BookingId IS NOT NULL AND HoldToken IS NULL)
);
GO

-- check
SELECT name AS ConstraintName, definition
FROM sys.check_constraints
WHERE parent_object_id = OBJECT_ID(N'dbo.ShowtimeSeat');
GO
