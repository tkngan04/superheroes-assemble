// Simulated payment/confirmation step. No real payment provider is involved.
const crypto = require('crypto');
const config = require('../config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function charge({ method = 'SIMULATED', simulateDecline = false } = {}) {
  if (config.paymentDelayMs > 0) await sleep(config.paymentDelayMs);
  if (simulateDecline) return { approved: false, method, reference: null, reason: 'Simulated payment decline.' };
  return { approved: true, method, reference: `PAY-${crypto.randomUUID().slice(0, 8).toUpperCase()}` };
}

module.exports = { charge };
