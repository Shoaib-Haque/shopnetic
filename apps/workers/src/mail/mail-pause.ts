/** Codes that say "the mail server does not answer", not "it refused this one message". */
const NO_ANSWER = new Set(['ETIMEDOUT', 'ECONNECTION', 'ECONNREFUSED', 'ESOCKET', 'EDNS']);

export const MAIL_PAUSE_MS = 30_000;

/** Thrown instead of trying the server; the job is tried again like after any failed send. */
export class MailPausedError extends Error {
  readonly code = 'MAIL_PAUSED';
  constructor() {
    super('the mail server does not answer, this email waits for its next try');
    this.name = 'MailPausedError';
  }
}

/**
 * Notices send their email in the same job as the bell, and only a few jobs run at once. When the
 * mail server hangs, every job would wait for its time limit and the bells behind it come late. So
 * after one send without an answer the next emails fail at once for a short while.
 */
export function createMailPause(pauseMs = MAIL_PAUSE_MS, now: () => number = Date.now) {
  let until = 0;
  return async function sendUnlessPaused<T>(send: () => Promise<T>): Promise<T> {
    if (now() < until) throw new MailPausedError();
    try {
      const result = await send();
      until = 0;
      return result;
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined;
      if (typeof code === 'string' && NO_ANSWER.has(code)) until = now() + pauseMs;
      throw err;
    }
  };
}
