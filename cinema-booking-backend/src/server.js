const config = require('./config');
const { createApp } = require('./app');
const { buildDeps } = require('./container');
const { closePool, getPool } = require('./db');

async function main() {
  const app = createApp(buildDeps());
  try { await getPool(); console.log(`Connected to SQL Server database "${config.db.database}".`); }
  catch (err) { console.error(`WARNING: cannot connect to the database yet (${err.message}). /api/health will report "degraded".`); }

  const server = app.listen(config.port, () => {
    console.log(`Cinema booking API listening on http://localhost:${config.port}/api  (strategy: ${config.strategy})`);
  });
  const shutdown = async () => { server.close(); await closePool(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
