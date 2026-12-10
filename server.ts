import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app.js';
import { loadConfig } from './server/config.js';

dotenv.config();

async function startServer() {
  const config = loadConfig();
  for (const warning of config.configWarnings) {
    console.warn(`[TRACE AI config] ${warning}`);
  }
  const app = createApp({ config });

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(
      `TRACE AI server listening on http://0.0.0.0:${config.port} (db=${config.dbDriver}, storage=${config.storageDriver}, demoMode=${config.demoMode})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}; shutting down TRACE AI server gracefully...`);
    server.close(async () => {
      try {
        const closeRepo = app.locals.closeRepository as (() => Promise<void>) | undefined;
        await closeRepo?.();
      } catch (err) {
        console.error('Error closing database pool during shutdown:', err);
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start TRACE AI server:', err);
  process.exit(1);
});
