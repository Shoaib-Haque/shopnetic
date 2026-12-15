import { REALTIME_GATEWAY_CHANNEL, realtimeGatewayEventSchema } from '@shopnetic/contracts';

export interface AdminBellPublisher {
  publish(channel: string, message: string): Promise<number>;
}

/**
 * Publishes an admin bell alert onto `REALTIME_GATEWAY_CHANNEL` (`shopnetic:realtime-events`)
 * targeting `/admin` `queue:disputes` (`system.alert`).
 */
export async function emitAdminBell(
  pubRedis: AdminBellPublisher | undefined,
  data: Record<string, unknown>,
  /**
   * `queue:payouts` for payout alerts (plan/45 P3), `queue:wallet` for wallet cash-out requests
   * (plan/47 RT4), `queue:campaigns` for campaign applications (plan/49); payment alerts stay in `queue:disputes`.
   */
  room: 'queue:disputes' | 'queue:payouts' | 'queue:wallet' | 'queue:campaigns' = 'queue:disputes',
): Promise<void> {
  if (!pubRedis) return;
  const parsed = realtimeGatewayEventSchema.safeParse({
    namespace: '/admin',
    room,
    event: 'system.alert',
    data,
  });
  if (!parsed.success) return;
  await pubRedis.publish(REALTIME_GATEWAY_CHANNEL, JSON.stringify(parsed.data)).catch(() => {});
}
