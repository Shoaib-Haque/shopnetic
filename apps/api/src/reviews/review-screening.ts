import { screenUserText, type TextScreeningReason } from '../common/text-screening.js';

export interface ReviewScreeningResult {
  flagged: boolean;
  reason: FlagReason | null;
}

export type FlagReason = 'external_url' | 'contact_info' | 'prohibited_language';

export function flagReasonOf(reason: TextScreeningReason | null): FlagReason | null {
  if (reason === null) return null;
  if (reason === 'url') return 'external_url';
  if (reason === 'prohibited_word') return 'prohibited_language';
  return 'contact_info';
}

/**
 * Automated content screening for reviews (plan/35 section 2.3):
 * delegates to the shared `screenUserText` module (plan/48 MS-P8).
 */
export function screenReviewText(title: string, body: string): ReviewScreeningResult {
  const res = screenUserText(`${title}\n${body}`, { context: 'review' });
  return {
    flagged: res.flagged,
    reason: flagReasonOf(res.reason),
  };
}
