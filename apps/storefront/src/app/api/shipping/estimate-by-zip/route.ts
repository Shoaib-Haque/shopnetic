import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { serverEnv } from '@/config/server-env';

const zipSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9 -]{3,12}$/);

/** Public visitor shipping estimate by ZIP code (plan/54 SR-D13, SR-T19). */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('postalCode') ?? '';
  const parsed = zipSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Enter a valid ZIP code.', status: 400 } },
      { status: 400 },
    );
  }
  try {
    const upstream = await fetch(
      `${serverEnv.API_BASE_URL}/shipping/v1/estimate-by-zip?postalCode=${encodeURIComponent(parsed.data)}`,
      { cache: 'no-store' },
    );
    const body: unknown = await upstream.json().catch(() => null);
    return NextResponse.json(body ?? { error: { code: 'UPSTREAM', status: upstream.status } }, {
      status: upstream.status,
    });
  } catch {
    return NextResponse.json(
      { error: { code: 'UNAVAILABLE', message: 'Shipping estimate unavailable.', status: 503 } },
      { status: 503 },
    );
  }
}
