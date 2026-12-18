# Chapter 5 — System Implementation: Frontend (TV5)

## 5.X Frontend Implementation

The frontend of the Cinema Ticket Booking System is implemented using HTML5, CSS3 and vanilla JavaScript. The interface is designed as a responsive browser-based application and communicates with the Node.js/Express backend through JSON REST API requests. The frontend uses the API contract provided by TV4 and does not directly access the database.

### 5.X.1 Movie Browsing and Showtime Selection

The home screen retrieves the movie catalogue through `GET /api/movies`. Each movie is displayed with its title, genre, duration and description. When a user selects a movie, the application retrieves its details and upcoming showtimes through `GET /api/movies/:movieId` and `GET /api/movies/:movieId/showtimes?upcoming=true`. The user can then select a showtime and proceed to the seat map.

### 5.X.2 Seat Map and Seat States

The seat map is generated from `GET /api/showtimes/:showtimeId/seats`. The interface distinguishes the three backend states: `AVAILABLE`, `HELD` and `BOOKED`. Users can select available seats, with a maximum of eight seats per hold request. A selected seat is only temporarily reserved after the backend confirms the hold operation; local selection alone does not reserve a seat.

### 5.X.3 Temporary Seat Hold and Countdown

After seat selection, the frontend sends `POST /api/showtimes/:showtimeId/holds` with the selected `seatIds` and a requested hold duration. When the request succeeds, the UI stores the returned `holdToken` and starts a countdown using `holdSecondsRemaining` from the server response. The user can cancel the hold through `DELETE /api/holds/:holdToken`. If the countdown expires, the UI clears the selection and reloads the seat map.

### 5.X.4 Booking Confirmation and Conflict Handling

The user enters a customer name and chooses a simulated payment method. The frontend sends the `holdToken`, customer name and payment selection to `POST /api/bookings`. A successful response is displayed as a booking confirmation. If the backend returns HTTP 409 with `SEAT_UNAVAILABLE`, the frontend informs the user that a seat is no longer available and refreshes the seat map. Other API errors are displayed as readable messages. The frontend relies on backend concurrency control and database constraints as the final authority; it does not attempt to guarantee booking correctness in the browser.

### 5.X.5 Booking History

The booking-history screen accepts the customer name and retrieves matching records through `GET /api/bookings?customerName=...`. It displays the movie, showtime, seats, booking identifier and status returned by the backend.

### 5.X.6 Frontend Scope and Limitations

The frontend provides a simple guest-name flow and does not implement real user authentication. Payment is simulated by the backend; no real payment provider is connected. The interface uses ordinary HTTP requests and refreshes seat availability after a conflict rather than implementing WebSocket-based real-time updates. The application depends on the backend API and SQL Server being available for live movie, seat and booking data.

## Evidence to capture during the demonstration

1. Home screen showing the movie list.
2. Movie details and upcoming showtime selection.
3. Seat map with available, held and booked states.
4. Successful hold with the countdown visible.
5. Successful booking confirmation.
6. Conflict message after a conflicting booking attempt, if demonstrated with the team's test setup.
7. Booking history search result.

Only include screenshots and test outcomes that were actually produced during the demonstration. Do not claim a live integration test passed until it has been run against the team's backend and database.
