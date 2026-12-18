import { randomUUID } from 'node:crypto';
import { signCarrierWebhookHmac } from '../carrier/webhook-hmac.js';
import { CARRIER_WEBHOOK_TOKEN_MIN_LEN } from '../carrier/config.js';
import type { FetchLike } from '../carrier/shippo-carrier.js';

export const SEND_EVENT_STATUSES = ['TRANSIT', 'DELIVERED', 'RETURNED', 'FAILURE'] as const;
export type SendEventStatus = (typeof SEND_EVENT_STATUSES)[number];

export interface SendEventArgs {
  labelId: string;
  status: SendEventStatus;
  apiBaseUrl: string;
}

export function parseSendEventArgs(argv: readonly string[]): SendEventArgs | null {
  let labelId = '';
  let status = '';
  let apiBaseUrl = 'http://localhost:4000';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1] ?? '';
    if (arg === '--label' && next) {
      labelId = next.trim();
      i += 1;
    } else if (arg === '--status' && next) {
      status = next.trim().toUpperCase();
      i += 1;
    } else if (arg === '--api' && next) {
      apiBaseUrl = next.trim().replace(/\/+$/, '');
      i += 1;
    }
  }
  if (!labelId) return null;
  if (!(SEND_EVENT_STATUSES as readonly string[]).includes(status)) return null;
  return {
    labelId,
    status: status as SendEventStatus,
    apiBaseUrl,
  };
}

export function buildCarrierWebhookPayload(params: {
  carrier: string;
  trackingNo: string;
  status: SendEventStatus;
  eventRef?: string;
  occurredAt?: string;
}): string {
  const eventRef = params.eventRef ?? `test_evt_${randomUUID().replace(/-/g, '')}`;
  const statusDate = params.occurredAt ?? new Date().toISOString();
  const payload = {
    event: 'track_updated',
    test: true,
    data: {
      carrier: params.carrier.toLowerCase(),
      tracking_number: params.trackingNo,
      test: true,
      tracking_status: {
        object_id: eventRef,
        status: params.status,
        substatus: null,
        status_date: statusDate,
        location: {
          city: 'San Francisco',
          state: 'CA',
          country: 'US',
        },
      },
      tracking_history: [
        {
          object_id: eventRef,
          status: params.status,
          substatus: null,
          status_date: statusDate,
          location: {
            city: 'San Francisco',
            state: 'CA',
            country: 'US',
          },
        },
      ],
    },
  };
  return JSON.stringify(payload);
}

export interface RunSendEventDeps {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  prisma: {
    shippingLabel: {
      findUnique(args: {
        where: { id: string };
        select: { id: true; carrier: true; trackingNo: true; status: true };
      }): Promise<{
        id: string;
        carrier: string;
        trackingNo: string | null;
        status: string;
      } | null>;
    };
  };
  fetch?: FetchLike;
  write(line: string): void;
}

/**
 * Test-mode tracking event sender (plan/50 SH-T69).
 * Refuses `NODE_ENV=production` or live Shippo keys (`shippo_live_`).
 * Sends a signed `track_updated` payload to `POST /shipping/v1/carrier/webhook/:token`.
 * Prints only ids and statuses.
 */
export async function runCarrierSendEvent(deps: RunSendEventDeps): Promise<number> {
  const { write } = deps;
  if (deps.env['NODE_ENV'] === 'production') {
    write('Refusing carrier:send-event in production (NODE_ENV=production).');
    return 1;
  }
  const shippoKey = (deps.env['SHIPPO_API_KEY'] ?? '').trim();
  if (shippoKey.startsWith('shippo_live_')) {
    write('Refusing carrier:send-event with a live Shippo key (shippo_live_).');
    return 1;
  }
  const args = parseSendEventArgs(deps.argv);
  if (!args) {
    write(
      'Usage: carrier:send-event -- --label <labelId> --status TRANSIT|DELIVERED|RETURNED|FAILURE [--api <url>]',
    );
    return 1;
  }
  const token = (deps.env['CARRIER_WEBHOOK_TOKEN'] ?? '').trim();
  if (token.length < CARRIER_WEBHOOK_TOKEN_MIN_LEN) {
    write(`CARRIER_WEBHOOK_TOKEN must be at least ${CARRIER_WEBHOOK_TOKEN_MIN_LEN} characters.`);
    return 1;
  }

  const label = await deps.prisma.shippingLabel.findUnique({
    where: { id: args.labelId },
    select: { id: true, carrier: true, trackingNo: true, status: true },
  });
  if (!label) {
    write(`Label ${args.labelId} not found.`);
    return 1;
  }
  if (!label.trackingNo) {
    write(`Label ${label.id} has no tracking number (status=${label.status}).`);
    return 1;
  }

  const eventRef = `test_evt_${randomUUID().replace(/-/g, '')}`;
  const rawBody = buildCarrierWebhookPayload({
    carrier: label.carrier,
    trackingNo: label.trackingNo,
    status: args.status,
    eventRef,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const hmacSecret = (deps.env['CARRIER_WEBHOOK_HMAC_SECRET'] ?? '').trim();
  if (hmacSecret.length > 0) {
    headers['Shippo-Signature'] = signCarrierWebhookHmac(rawBody, hmacSecret);
  }

  const fetchFn = deps.fetch ?? fetch;
  const res = await fetchFn(`${args.apiBaseUrl}/shipping/v1/carrier/webhook/${token}`, {
    method: 'POST',
    headers,
    body: rawBody,
    signal: AbortSignal.timeout(10_000),
  });

  write(`Sent eventRef=${eventRef} labelId=${label.id} status=${args.status} http=${res.status}`);
  return res.ok ? 0 : 1;
}
