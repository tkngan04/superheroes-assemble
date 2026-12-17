const sql = require('mssql');
const config = require('./config');

let poolPromise = null;

function getPool() {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool(config.db);
    poolPromise = pool.connect().catch((err) => { poolPromise = null; throw err; });
  }
  return poolPromise;
}

async function closePool() {
  if (poolPromise) {
    const pool = await poolPromise;
    poolPromise = null;
    await pool.close();
  }
}

/** Run fn(tx) inside a transaction; commit on success, roll back on any error. */
async function withTransaction(fn, isolation = sql.ISOLATION_LEVEL.READ_COMMITTED) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(isolation);
  try {
    const result = await fn(tx);
    await tx.commit();
    return result;
  } catch (err) {
    try { await tx.rollback(); } catch (_) { /* transaction may already be aborted by the server */ }
    throw err;
  }
}

/** Adds @prefix0, @prefix1 ... Int parameters and returns "@prefix0, @prefix1, ..." for an IN (...) list. */
function addIdList(request, prefix, ids) {
  return ids.map((id, i) => { request.input(`${prefix}${i}`, sql.Int, id); return `@${prefix}${i}`; }).join(', ');
}

module.exports = { sql, getPool, closePool, withTransaction, addIdList };
