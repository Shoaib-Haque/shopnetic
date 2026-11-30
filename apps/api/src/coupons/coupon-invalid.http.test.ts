import { Controller, Get, Post } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../common/app-error.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';

@Controller('test-coupon-errors')
class TestCouponErrorsController {
  @Post('invalid')
  throwInvalid(): never {
    throw new AppError('COUPON_INVALID', 409, {
      detail: 'Coupon APEX5 invalid at placement: COUPON_PAUSED',
      extra: {
        couponCode: 'APEX5',
        reason: 'COUPON_PAUSED',
        session: { id: 'sess-1', grandTotalMinor: 2704 },
      },
    });
  }

  @Get('hijack')
  throwHijack(): never {
    throw new AppError('COUPON_INVALID', 409, {
      detail: 'raw internal detail',
      extra: {
        code: 'HIJACKED',
        status: 200,
        type: 'https://evil.test/',
        title: 'OK',
        requestId: 'evil-req',
        correlationId: 'evil-cor',
        couponCode: 'APEX5',
      },
    });
  }

  @Post('promotion-changed')
  throwPromotionChanged(): never {
    throw new AppError('PROMOTION_CHANGED', 409, {
      detail: 'Spend tier promotion changed or budget exhausted',
    });
  }
}

describe('AllExceptionsFilter & COUPON_INVALID 409 envelope (H1)', () => {
  let app: HttpApp;

  beforeAll(async () => {
    app = await startHttpApp([{ controller: TestCouponErrorsController, deps: [] }]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns 409 with error.code === COUPON_INVALID, couponCode, reason, and session', async () => {
    const res = await app.request('POST', '/test-coupon-errors/invalid');
    expect(res.status).toBe(409);
    const body = res.body as {
      error: {
        code: string;
        status: number;
        couponCode: string;
        reason: string;
        session: { id: string; grandTotalMinor: number };
      };
    };
    expect(body.error.code).toBe('COUPON_INVALID');
    expect(body.error.status).toBe(409);
    expect(body.error.couponCode).toBe('APEX5');
    expect(body.error.reason).toBe('COUPON_PAUSED');
    expect(body.error.session).toEqual({ id: 'sess-1', grandTotalMinor: 2704 });
  });

  it('prevents extra from overwriting reserved envelope fields', async () => {
    const res = await app.request('GET', '/test-coupon-errors/hijack');
    expect(res.status).toBe(409);
    const body = res.body as { error: Record<string, unknown> };
    expect(body.error.code).toBe('COUPON_INVALID');
    expect(body.error.status).toBe(409);
    expect(body.error.type).toBe('https://errors.shopnetic.com/coupon_invalid');
    expect(body.error.title).toBe('Conflict');
    expect(body.error.requestId).not.toBe('evil-req');
    expect(String(body.error.requestId)).toMatch(/^req_/);
    expect(body.error.correlationId).not.toBe('evil-cor');
    expect(body.error.couponCode).toBe('APEX5');
  });

  it('returns 409 PROMOTION_CHANGED through AllExceptionsFilter (C3 ST8)', async () => {
    const res = await app.request('POST', '/test-coupon-errors/promotion-changed');
    expect(res.status).toBe(409);
    const body = res.body as { error: { code: string; status: number } };
    expect(body.error.code).toBe('PROMOTION_CHANGED');
    expect(body.error.status).toBe(409);
  });
});
