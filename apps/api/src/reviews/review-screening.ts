const URL_PATTERN = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|xyz)\b)/i;
const EMAIL_PATTERN = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE_PATTERN = /\b(?:\+?\d[\d\s\-().]{7,}\d)\b/;
const PROHIBITED_WORDS = [
  'whatsapp',
  'telegram',
  'buy followers',
  'click here',
  'free money',
  'scam site',
  'fuck',
  'shit',
  'bitch',
  'asshole',
];

export interface ReviewScreeningResult {
  flagged: boolean;
  reason: string | null;
}

/**
 * Automated content screening for reviews (plan/35 section 2.3):
 * detects external URLs, contact details (email/phone), and prohibited language.
 */
export function screenReviewText(title: string, body: string): ReviewScreeningResult {
  const combined = `${title}\n${body}`;
  if (EMAIL_PATTERN.test(combined) || PHONE_PATTERN.test(combined)) {
    return { flagged: true, reason: 'contact_info' };
  }
  if (URL_PATTERN.test(combined)) {
    return { flagged: true, reason: 'external_url' };
  }
  const lower = combined.toLowerCase();
  for (const word of PROHIBITED_WORDS) {
    if (lower.includes(word)) {
      return { flagged: true, reason: 'prohibited_language' };
    }
  }
  return { flagged: false, reason: null };
}
