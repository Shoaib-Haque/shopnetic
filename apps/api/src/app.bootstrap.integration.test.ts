import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

describe('AppModule Bootstrap', () => {
  it('instantiates the full Nest application module tree with swc-node emitDecoratorMetadata without DI errors', () => {
    // Run real runtime bootstrap via node + @swc-node/register (same runtime as `pnpm dev` and production)
    const script = `
      import 'reflect-metadata';
      import { NestFactory } from '@nestjs/core';
      import { AppModule } from './src/app.module.js';

      const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
      await app.close();
      process.exit(0);
    `;
    const output = execSync(
      `node --env-file-if-exists=.env --import @swc-node/register/esm-register --input-type=module -e "${script.replace(/\n/g, ' ')}"`,
      { cwd: process.cwd(), encoding: 'utf-8' },
    );
    expect(output).toBeDefined();
  });

  it('resolves SessionService via Nest DI, rotates session, and issues a cryptographically valid JWT access token (K1 guard)', () => {
    const script = `
      import 'reflect-metadata';
      import { NestFactory } from '@nestjs/core';
      import { AppModule } from './src/app.module.js';
      import { IdentityService } from './src/identity/identity.service.js';
      import { JwksService } from './src/crypto/jwks.service.js';

      const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
      try {
        const identity = app.get(IdentityService);
        const jwks = app.get(JwksService);

        const loginRes = await identity.login(
          { email: 'buyer@shopnetic.test', password: '12345678' },
          { ip: '127.0.0.1' },
        );
        if (!loginRes.session) throw new Error('Login failed: no session issued');

        const refreshRes = await identity.refresh(loginRes.session.refreshToken, { ip: '127.0.0.1' });
        const accessToken = refreshRes.tokens.accessToken;

        if (!accessToken || accessToken === 'fallback-access-token') {
          throw new Error('K1 regression: accessToken is fallback-access-token or empty');
        }

        const claims = await jwks.verifyAccessToken(accessToken, 'storefront');
        if (!claims || !claims.accountId || !claims.sessionId) {
          throw new Error('Access token failed cryptographic verification');
        }

        console.log('NEST_WIRED_REFRESH_SUCCESS');
      } finally {
        await app.close();
      }
      process.exit(0);
    `;
    const output = execSync(
      `node --env-file-if-exists=.env --import @swc-node/register/esm-register --input-type=module -e "${script.replace(/\n/g, ' ')}"`,
      { cwd: process.cwd(), encoding: 'utf-8' },
    );
    expect(output).toContain('NEST_WIRED_REFRESH_SUCCESS');
  });
});
