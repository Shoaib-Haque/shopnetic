import { clientIp } from '@shopnetic/http-client';
import { NextRequest, NextResponse } from 'next/server';
import { zipEstimateQuerySchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';

/** Visitor shipping estimate by US ZIP code (plan/54 SR-D13, SR-T19). */
export async function GET(req: NextRequest) {
  const parsed = zipEstimateQuerySchema.safeParse({
    postalCode: req.nextUrl.searchParams.get('postalCode') ?? '',
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Enter a valid US ZIP code.', status: 400 } },
      { status: 400 },
    );
  }
  // The API limits requests per address; without this every visitor would share one limit.
  const ip = clientIp(req.headers);
  try {
    const upstream = await fetch(
      `${serverEnv.API_BASE_URL}/shipping/v1/estimate-by-zip?${new URLSearchParams(parsed.data)}`,
      { cache: 'no-store', headers: ip ? { 'x-forwarded-for': ip } : {} },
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
