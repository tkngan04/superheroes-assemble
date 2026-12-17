TV2 PACKAGE - PESSIMISTIC LOCKING AND SEAT HOLD (SQL Server)

FILES
01_TV2.Schema.Patch.sql          Adds ShowtimeSeat.HoldToken + updates the CHECK constraint. TV1 must approve.
02_TV2.Pessimistic.Booking.sql   usp_HoldSeats, usp_ConfirmBooking, usp_ReleaseHold, usp_ReleaseExpiredHolds.
03_TV2.Test.Script.sql           Part A: single-session tests. Part B: two-session concurrency demo (SSMS).
04_TV2.Test.Concurrency.py       50-thread test (pyodbc) + proof with deliberately wrong code.
05_Flowchart.Hold.png            Flowchart of usp_HoldSeats.
06_Flowchart.Confirm.png         Flowchart of usp_ConfirmBooking.
07_Seat.States.png               AVAILABLE / HELD / BOOKED state diagram.
08_Chapter3.Draft.md             English draft of report Chapter 3 (fill the result tables with REAL runs).

RUN ORDER
1. Run TV1's 01_Create.Database.sql (fresh database).
2. Run 01_TV2.Schema.Patch.sql, then 02_TV2.Pessimistic.Booking.sql.
3. Run 03_TV2.Test.Script.sql Part A; every line must print PASS. Then do Part B with two SSMS windows
   and take screenshots.
4. pip install pyodbc ; install "ODBC Driver 18 for SQL Server" ; python 04_TV2.Test.Concurrency.py
   (set CINEMA_ODBC if your server name differs; python 04_TV2.Test.Concurrency.py --cleanup removes its test data).
5. Copy the real numbers from results.json into Chapter 3.

STATUS
Written against TV1's schema but NOT yet executed on SQL Server by the author (no SQL Server was available
when writing). Run steps 3-4 first; if anything fails, send the exact error message.

FOR TV4 (backend) - call the procedures OUTSIDE a transaction (autocommit connection)
  hold:     EXEC dbo.usp_HoldSeats @ShowtimeId, @SeatIds = N'1,2,3', @HoldSeconds = 300,
                                   @HoldToken OUTPUT, @HoldUntil OUTPUT      -> keep HoldToken, show countdown to HoldUntil
  confirm:  EXEC dbo.usp_ConfirmBooking @ShowtimeId, @SeatIds, @HoldToken, @CustomerName, @BookingId OUTPUT
  cancel:   EXEC dbo.usp_ReleaseHold @ShowtimeId, @SeatIds, @HoldToken, @Released OUTPUT
Errors (THROW): 50001 SEAT_CONFLICT (show "seat taken"), 50002 HOLD_EXPIRED ("time is up"),
50003 INVALID_INPUT, 50004 SEAT_NOT_FOUND. Error 1205 (deadlock) and 1222 (lock timeout): retry up to 3 times.
04_TV2.Test.Concurrency.py contains a ready-made Python wrapper (PessimisticBookingService) that does this.

FOR TV3 (optimistic locking): keep the same three operations (hold / confirm / release) so TV4 can switch strategy.
