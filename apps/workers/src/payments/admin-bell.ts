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
): Promise<void> {
  if (!pubRedis) return;
  const parsed = realtimeGatewayEventSchema.safeParse({
    namespace: '/admin',
    room: 'queue:disputes',
    event: 'system.alert',
    data,
  });
  if (!parsed.success) return;
  await pubRedis.publish(REALTIME_GATEWAY_CHANNEL, JSON.stringify(parsed.data)).catch(() => {});
}
