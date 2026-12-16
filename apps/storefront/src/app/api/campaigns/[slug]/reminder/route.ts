import type { NextRequest } from 'next/server';
import { proxyCampaignReminderRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/49 CM-T35: buyer "Remind me" state for a scheduled campaign. */
export async function GET(req: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  return proxyCampaignReminderRequest(slug, req, { method: 'GET' });
}

export async function PUT(req: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  return proxyCampaignReminderRequest(slug, req, { method: 'PUT', body: {} });
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  return proxyCampaignReminderRequest(slug, req, { method: 'DELETE' });
}
