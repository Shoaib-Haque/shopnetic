import type { Job, JobsOptions } from 'bullmq';
import { SEND_RETRY } from '@shopnetic/events';

/** For every queue object that adds `mail` or `notification-dispatch` jobs. */
export const SEND_JOB_DEFAULTS: JobsOptions = {
  ...SEND_RETRY,
  removeOnFail: { age: 30 * 24 * 3600 },
};

/** The parts of an SMTP error that may be logged; its message can hold the address. */
function smtpParts(err: unknown): { code?: string; responseCode?: number; command?: string } {
  if (typeof err !== 'object' || err === null) return {};
  const code = 'code' in err && typeof err.code === 'string' ? err.code : undefined;
  const responseCode =
    'responseCode' in err && typeof err.responseCode === 'number' ? err.responseCode : undefined;
  const command = 'command' in err && typeof err.command === 'string' ? err.command : undefined;
  return {
    ...(code ? { code } : {}),
    ...(responseCode ? { responseCode } : {}),
    ...(command ? { command } : {}),
  };
}

/**
 * The mail server refused this address or this message for good (5xx), so another try cannot help.
 * Not a refused sign-in or sender (our own settings, fixed by us), and not a used-up sending limit
 * (5.4.5), which some servers also answer with 550.
 */
export function isPermanentRefusal(err: unknown): boolean {
  const { responseCode = 0, command } = smtpParts(err);
  if (responseCode < 500 || responseCode > 599) return false;
  if (command !== 'RCPT TO' && command !== 'DATA') return false;
  const response =
    typeof err === 'object' && err !== null && 'response' in err ? String(err.response) : '';
  return !/\b5\.4\.5\b/.test(response);
}

/** What a log line or `last_error` may say about a failed send: never the address or the text. */
export function sendErrorText(err: unknown): string {
  const { code, responseCode, command } = smtpParts(err);
  const parts = [code, responseCode, command].filter((p) => p !== undefined);
  return parts.length > 0 ? parts.join(' ') : err instanceof Error ? err.name : 'unknown error';
}

interface SendLogger {
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/**
 * For the `failed` event of the two sending queues. The error line of the last try is the hook for
 * an alert: the message is lost unless someone runs the job again from the failed list.
 */
export function logSendFailure(
  log: SendLogger,
  queue: string,
  job: Pick<Job, 'id' | 'data' | 'attemptsMade' | 'opts' | 'finishedOn'> | undefined,
  err: unknown,
): void {
  const data: unknown = job?.data;
  const text = (key: string): string | undefined => {
    const value: unknown =
      typeof data === 'object' && data !== null ? Reflect.get(data, key) : undefined;
    return typeof value === 'string' ? value : undefined;
  };
  const line = {
    queue,
    jobId: job?.id,
    type: text('eventKey') ?? text('key'),
    eventId: text('eventId'),
    tries: job?.attemptsMade,
    reason: sendErrorText(err),
  };
  // `finishedOn` is set only when BullMQ will not try again.
  if (job?.finishedOn !== undefined) log.error(line, 'message not sent, no more tries');
  else log.warn(line, 'message not sent, will be tried again');
}
