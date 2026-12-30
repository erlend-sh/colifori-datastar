import { serve } from '@hono/node-server';
import { app } from './app.ts';
import { PORT } from './lib/env.ts';
import { startWarming } from './warm.ts';

serve({ fetch: app.fetch, port: PORT }, () => console.info(`colifori-datastar on http://localhost:${PORT}`));
startWarming();

// Open pages hold a stream, so waiting for connections to end would never finish. They reconnect by themselves.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0));
