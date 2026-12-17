const { badRequest } = require('./errors');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function positiveInt(value, name) {
  if (!/^\d+$/.test(String(value))) throw badRequest(`${name} must be a positive integer.`);
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw badRequest(`${name} must be a positive integer.`);
  return n;
}

/** Validated, de-duplicated seat ids, sorted ascending (the fixed lock order). */
function seatIdList(value, max) {
  if (!Array.isArray(value) || value.length === 0) throw badRequest('seatIds must be a non-empty array.');
  if (value.length > max) throw badRequest(`At most ${max} seats can be requested at once.`);
  const ids = value.map((x, i) => positiveInt(x, `seatIds[${i}]`));
  if (new Set(ids).size !== ids.length) throw badRequest('seatIds must not contain duplicates.');
  return ids.sort((a, b) => a - b);
}

function uuid(value, name) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw badRequest(`${name} must be a valid UUID.`);
  return value.toLowerCase();
}

function customerName(value) {
  if (typeof value !== 'string') throw badRequest('customerName is required.');
  const v = value.trim();
  if (v.length < 1 || v.length > 100) throw badRequest('customerName must be 1-100 characters.');
  return v;
}

const PAYMENT_METHODS = ['SIMULATED', 'CARD', 'CASH'];
function payment(value) {
  if (value === undefined || value === null) return { method: 'SIMULATED', simulateDecline: false };
  if (typeof value !== 'object' || Array.isArray(value)) throw badRequest('payment must be an object.');
  const method = (value.method || 'SIMULATED').toString().toUpperCase();
  if (!PAYMENT_METHODS.includes(method)) throw badRequest(`payment.method must be one of ${PAYMENT_METHODS.join(', ')}.`);
  return { method, simulateDecline: value.simulateDecline === true };
}

module.exports = { positiveInt, seatIdList, uuid, customerName, payment };
