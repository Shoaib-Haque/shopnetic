import type { JobSchedulerTemplateOptions, RepeatOptions } from 'bullmq';
import type { Logger } from '@shopnetic/observability';

interface ScheduledQueue {
  name: string;
  getJobScheduler(id: string): Promise<unknown>;
  upsertJobScheduler(
    id: string,
    repeat: Omit<RepeatOptions, 'key'>,
    template?: { name?: string; data?: unknown; opts?: JobSchedulerTemplateOptions },
  ): Promise<unknown>;
}

interface KeptSchedule {
  id: string;
  queue: ScheduledQueue;
  register: () => Promise<unknown>;
}

export const SCHEDULE_CHECK_MS = 60_000;

/**
 * Schedules live only in Redis. When it loses its data (a restart without persistence), escrow
 * release, payouts, sweepers and all other recurring jobs stop without a word (RV-11, RV-145). This
 * registers each schedule at start and puts back the missing ones every minute. A schedule that is
 * there is left alone, so its next run does not move.
 */
export class ScheduleKeeper {
  private readonly kept: KeptSchedule[] = [];
  private timer: NodeJS.Timeout | null = null;
  private isChecking = false;

  constructor(private readonly log: Pick<Logger, 'info' | 'warn' | 'error'>) {}

  keep(queue: ScheduledQueue, id: string, ...rest: ScheduleArgs): void {
    const schedule = { id, queue, register: () => queue.upsertJobScheduler(id, ...rest) };
    this.kept.push(schedule);
    schedule.register().catch((err: unknown) => {
      this.log.warn({ schedule: id, err: messageOf(err) }, 'schedule not registered, trying again');
    });
  }

  start(everyMs = SCHEDULE_CHECK_MS): void {
    this.log.info({ count: this.kept.length }, 'recurring jobs registered');
    this.timer = setInterval(() => void this.check(), everyMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Returns the ids that were missing and are back. */
  async check(): Promise<string[]> {
    // Redis away: calls wait for it, so do not pile up.
    if (this.isChecking) return [];
    this.isChecking = true;
    const restored: string[] = [];
    try {
      for (const s of this.kept) {
        if (await s.queue.getJobScheduler(s.id)) continue;
        await s.register();
        restored.push(s.id);
      }
    } catch (err) {
      this.log.warn({ err: messageOf(err) }, 'schedule check failed, trying again');
    } finally {
      this.isChecking = false;
    }
    if (restored.length > 0) {
      this.log.error(
        { code: 'SCHEDULES_RESTORED', schedules: restored },
        'recurring jobs were missing in Redis and are registered again; did Redis lose its data?',
      );
    }
    return restored;
  }
}

type ScheduleArgs = [
  repeat: Parameters<ScheduledQueue['upsertJobScheduler']>[1],
  template?: Parameters<ScheduledQueue['upsertJobScheduler']>[2],
];

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
