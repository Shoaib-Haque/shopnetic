import { createLogger } from '@shopnetic/observability';
import { createRealtimeGateway, loadRealtimeEnv } from './server.js';

const log = createLogger({ service: 'realtime' });

function main(): void {
  const env = loadRealtimeEnv();
  const gateway = createRealtimeGateway(env);

  gateway.httpServer.listen(env.PORT, () => {
    log.info({ port: env.PORT, apiBaseUrl: env.API_BASE_URL }, 'realtime gateway listening');
  });

  const shutdown = async () => {
    log.info('shutting down realtime gateway...');
    await gateway.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown();
  });
  process.on('SIGINT', () => {
    void shutdown();
  });
}

main();
