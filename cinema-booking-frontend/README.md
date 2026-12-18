# Cinema Ticket Booking System — Frontend (TV5)

A responsive browser-based frontend built with HTML, CSS and vanilla JavaScript. It consumes the REST API documented in `../cinema-booking-backend/docs/API_CONTRACT.md`.

## Features
- Movie catalogue and movie details
- Upcoming showtime selection
- Seat map with AVAILABLE, HELD and BOOKED states
- Seat selection (maximum 8) and temporary hold request
- Hold countdown, release/cancel action and booking confirmation
- Clear conflict handling (HTTP 409) and seat-map refresh
- Booking history lookup by customer name

## Run
1. Start the backend by following `../cinema-booking-backend/README.md`.
2. Confirm `http://localhost:3000/api/health` reports the database as `up`.
3. Open this folder in VS Code and run `index.html` with the Live Server extension, or serve the folder with any static HTTP server.
4. The frontend calls `http://localhost:3000/api` by default. To change the API base URL, run this in the browser console before refreshing:
   ```js
   localStorage.setItem('cinebookApiBase', 'http://localhost:3000/api');
   ```

## API integration
The UI follows the agreed API contract. It does not implement authentication or real payment. Payment is simulated by the backend. Dates are displayed as returned by the API because the contract defines cinema wall-clock timestamps without timezone conversion.

## Notes
- A seat becomes reserved only after the backend successfully creates a hold.
- A 409 `SEAT_UNAVAILABLE` response displays a conflict message and reloads seat availability.
- The countdown starts from the backend's `holdSecondsRemaining` value.
