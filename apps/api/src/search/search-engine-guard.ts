import { MeilisearchRequestTimeOutError } from 'meilisearch';
import { createLogger } from '@shopnetic/observability';
import { AppError } from '../common/app-error.js';

const log = createLogger({ service: 'search-service' });

/** A good answer takes well under a second. Without a limit a hanging engine held a page for 5 minutes. */
export const SEARCH_TIMEOUT_MS = 3_000;
/** After this many timeouts in a row nobody waits for the engine for a moment. */
const TIMEOUTS_TO_PAUSE = 3;
const PAUSE_MS = 5_000;

const unavailable = (detail: string, cause?: unknown) =>
  new AppError('SEARCH_UNAVAILABLE', 503, { detail, cause });

/**
 * Every call to the search engine goes through here: it ends in an answer or in one clear 503 (RV-53,
 * RV-147). While the engine hangs, most callers get that 503 at once and not after the full wait.
 */
export class SearchEngineGuard {
  private timeoutsInRow = 0;
  private pausedUntil = 0;

  async ask<T>(what: string, call: () => Promise<T>): Promise<T> {
    if (Date.now() < this.pausedUntil) throw unavailable('search engine does not answer');
    try {
      const answer = await call();
      this.timeoutsInRow = 0;
      return answer;
    } catch (err) {
      if (!isTimeout(err)) this.timeoutsInRow = 0;
      else if (++this.timeoutsInRow >= TIMEOUTS_TO_PAUSE) this.pausedUntil = Date.now() + PAUSE_MS;
      log.error({ err, what }, 'search engine call failed');
      // A failed search is not "zero results": clients show an error state (CODING-RULES section E5).
      throw unavailable(`search engine unavailable: ${what}`, err);
    }
  }
}

/** The client wraps the timeout of a request in its own request error. */
function isTimeout(err: unknown): boolean {
  if (err instanceof MeilisearchRequestTimeOutError) return true;
  return err instanceof Error && err.cause instanceof MeilisearchRequestTimeOutError;
}
