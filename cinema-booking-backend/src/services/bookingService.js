// Booking flow:  1) hold seats (concurrency strategy)  2) simulated payment  3) confirm booking.
const crypto = require('crypto');
const v = require('../validation');
const { AppError, notFound, badRequest } = require('../errors');

function createBookingService({ getStrategy, catalog, holds, bookings, payments, config }) {
  return {
    async holdSeats({ showtimeId, body, strategyName }) {
      const id = v.positiveInt(showtimeId, 'showtimeId');
      const seatIds = v.seatIdList(body && body.seatIds, config.maxSeatsPerRequest);
      let holdSeconds = config.holdSeconds;
      if (body && body.holdSeconds !== undefined) {
        holdSeconds = v.positiveInt(body.holdSeconds, 'holdSeconds');
        if (holdSeconds > 900) throw badRequest('holdSeconds must be at most 900.');
      }
      const strategy = getStrategy(strategyName); // 400 for unknown strategy

      const showtime = await catalog.getShowtime(id);
      if (!showtime) throw notFound('SHOWTIME_NOT_FOUND', 'Showtime not found.');
      if (showtime.hasStarted) throw new AppError(409, 'SHOWTIME_STARTED', 'This showtime has already started.');

      const holdToken = crypto.randomUUID();
      const hold = await strategy.holdSeats({ showtimeId: id, seatIds, holdSeconds, holdToken });
      return hold;
    },

    async releaseHold(holdToken) {
      const token = v.uuid(holdToken, 'holdToken');
      const released = await holds.releaseHold(token);
      if (!released) throw notFound('HOLD_NOT_FOUND', 'No active hold with this token.');
      return { released };
    },

    async createBooking(body) {
      const holdToken = v.uuid(body && body.holdToken, 'holdToken');
      const customerName = v.customerName(body && body.customerName);
      const paymentInput = v.payment(body && body.payment);

      // Fail fast (before charging) if the hold is already gone.
      const active = await holds.getHoldSummary(null, holdToken);
      if (!active) throw new AppError(404, 'HOLD_NOT_FOUND', 'This hold does not exist or was released.');
      if (active.holdSecondsRemaining <= 0) throw new AppError(410, 'HOLD_EXPIRED', 'The hold has expired. Please select seats again.');

      const pay = await payments.charge(paymentInput);
      if (!pay.approved) {
        throw new AppError(402, 'PAYMENT_DECLINED', pay.reason, { seatsStillHeldUntil: active.holdUntil });
      }

      let bookingId;
      try {
        bookingId = await bookings.confirmHold({ holdToken, customerName });
      } catch (err) {
        if (err instanceof AppError) {
          err.details = { ...(err.details || {}), paymentReference: pay.reference, paymentRefunded: true }; // simulated refund
        }
        throw err;
      }
      const booking = await bookings.getBooking(bookingId);
      return { ...booking, payment: { method: pay.method, reference: pay.reference, status: 'APPROVED' } };
    },

    getBooking: (id) => bookings.getBooking(v.positiveInt(id, 'bookingId')),
    listBookings: ({ customerName, limit }) => bookings.listBookings({
      customerName: customerName === undefined ? undefined : v.customerName(customerName),
      limit: limit === undefined ? 50 : Math.min(v.positiveInt(limit, 'limit'), 200),
    }),
  };
}

module.exports = { createBookingService };
