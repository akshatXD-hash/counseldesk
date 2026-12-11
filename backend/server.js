import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { httpConfig } from './config/http.js';
import { databaseConfig } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { checkInitialized } from './config/check-initialized.js';
import { startupDiagnostic } from './config/startup-error.js';

export async function startServer({ env = process.env, logger = console } = {}) {
  let stage = 'configuration';
  let connection;
  try {
    const config = httpConfig(env);
    databaseConfig(env);
    stage = 'database_connection';
    connection = await connectDB(env);
    stage = 'database_initialization';
    await checkInitialized();
    stage = 'http_listener';
    let draining = false;
    const app = createApp({ config, logger, readiness: () => !draining && connection.readyState === 1 });
    const server = createServer({ requestTimeout: 30000, headersTimeout: 15000, keepAliveTimeout: 5000 }, app);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.port, '0.0.0.0', resolve); });
    logger.info(JSON.stringify({ event: 'server_listening', port: config.port }));
    let closing;
    function close() {
      closing ??= (async () => {
        draining = true;
        const timer = setTimeout(() => { server.closeAllConnections(); }, 20000);
        try { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
        finally { clearTimeout(timer); await disconnectDB(); }
      })();
      return closing;
    }
    return { app, server, close };
  } catch (error) {
    logger.error(JSON.stringify(startupDiagnostic(error, stage)));
    if (connection) await disconnectDB();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const runtime = await startServer();
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => {
      const hardStop = setTimeout(() => process.exit(1), 25000);
      hardStop.unref();
      try { await runtime.close(); clearTimeout(hardStop); process.exitCode = 0; }
      catch { console.error('Shutdown failed'); process.exitCode = 1; }
    });
  } catch {
    process.exitCode = 1;
  }
}
