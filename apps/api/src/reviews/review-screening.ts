import { screenUserText, type TextScreeningReason } from '../common/text-screening.js';

export interface ReviewScreeningResult {
  flagged: boolean;
  reason: string | null;
}

function mapReasonForReview(reason: TextScreeningReason | null): string | null {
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
    reason: mapReasonForReview(res.reason),
  };
}
