TV1 PACKAGE — CINEMA TICKET BOOKING SYSTEM

FILES
01_Create_Database.sql  Schema, constraints, views, sample data.
02_Queries.sql          Seat availability, booking history, schema checks.
03_Test_Script.sql      Basic tests and two-session concurrency procedure.
04_ERD_Mermaid.txt      Editable ERD source (Mermaid).
05_ERD.png              ERD image.
06_TV1_Report_Draft.docx English Chapter 1 and Chapter 2 draft.

RUN ORDER
1. Install SQL Server Express and SSMS.
2. Open SSMS and connect to your local SQL Server instance.
3. Open 01_Create_Database.sql and execute it once.
4. Open 02_Queries.sql and execute it.
5. Open 03_Test_Script.sql and execute it.
6. Follow the two-session instructions in 03_Test_Script.sql for concurrency tests.
7. Save screenshots and record actual outcomes; do not report unrun tests as passed.

IMPORTANT DESIGN NOTES
- This is a TV1 database package, not the full integrated application.
- The UNIQUE (ShowtimeId, SeatId) constraint is required by the assignment.
- The rowversion column is provided for TV3's optimistic locking work.
- TV2/TV3/TV4 must agree with the team on the final schema before integration.
- The sample data uses a future illustrative showtime and is not real cinema data.
- If CREATE OR ALTER VIEW is unsupported by an older SQL Server version, use a compatible CREATE VIEW script after confirming the view does not already exist.
