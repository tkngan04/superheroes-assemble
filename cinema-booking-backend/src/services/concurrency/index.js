const config = require('../../config');
const { badRequest } = require('../../errors');

const strategies = {
  pessimistic: require('./pessimisticStrategy'),
  optimistic: require('./optimisticStrategy'),
};

/** Returns the strategy object; throws a 400 for unknown names. */
function getStrategy(name = config.strategy) {
  const s = strategies[String(name).toLowerCase()];
  if (!s) throw badRequest(`Unknown concurrency strategy "${name}". Use: ${Object.keys(strategies).join(', ')}.`);
  return s;
}

module.exports = { getStrategy, strategyNames: Object.keys(strategies) };
