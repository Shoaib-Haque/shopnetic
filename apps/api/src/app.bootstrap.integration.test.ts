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
});
