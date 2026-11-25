import { describe, expect, it } from 'vitest';
import type { ApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DeliveryCodeService, generateDeliveryCode } from './delivery-code.service.js';

const box = (fill: number) =>
  new SecretBoxService({
    NODE_ENV: 'test',
    TOTP_ENC_KEY: Buffer.alloc(32, fill).toString('base64'),
  } as ApiEnv);
const service = new DeliveryCodeService({} as PrismaService, box(1));

describe('DeliveryCodeService.matches', () => {
  it('only the same code, leading zeros count', () => {
    const sealed = box(1).encrypt('012345');
    expect(service.matches('s', sealed, '012345')).toBe(true);
    expect(service.matches('s', sealed, '012346')).toBe(false);
    expect(service.matches('s', sealed, '12345')).toBe(false);
  });

  it('never right: no code yet, another key, broken text', () => {
    expect(service.matches('s', null, '012345')).toBe(false);
    expect(service.matches('s', box(2).encrypt('012345'), '012345')).toBe(false);
    expect(service.matches('s', 'broken', '012345')).toBe(false);
  });

  it('always six digits', () => {
    for (let i = 0; i < 200; i++) expect(generateDeliveryCode()).toMatch(/^\d{6}$/);
  });
});
