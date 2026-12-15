import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,199}$/);

/**
 * Many open pages ask at the same moment. Each one waits 2 s after the live event, so data that
 * was expired less than a second ago is already newer than the change and is kept.
 */
const KEEP_MS = 1000;
const MAX_TRACKED = 500;
const expiredAt = new Map<string, number>();

/** Drops one product's cached data, so a page refreshed by a live event reads the new price. */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  const slug = slugSchema.safeParse((await params).slug);
  if (!slug.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', status: 422 } }, { status: 422 });
  }
  const now = Date.now();
  if (now - (expiredAt.get(slug.data) ?? 0) >= KEEP_MS) {
    if (expiredAt.size >= MAX_TRACKED) expiredAt.clear();
    expiredAt.set(slug.data, now);
    revalidateTag(`product:${slug.data}`, { expire: 0 });
  }
  return new NextResponse(null, { status: 204 });
}
