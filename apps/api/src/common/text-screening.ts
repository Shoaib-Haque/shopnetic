export type TextScreeningContext = 'review' | 'qa' | 'message' | 'policy';

export type TextScreeningReason = 'url' | 'email' | 'phone' | 'handle' | 'prohibited_word';

export interface TextScreeningResult {
  flagged: boolean;
  reason: TextScreeningReason | null;
}

const URL_PATTERN =
  /(https?:\/\/|www\.|\b(?:wa\.me|t\.me|instagram\.com|fb\.me|bit\.ly|tinyurl\.com)(?:\/[^\s]*)?|\b[a-z0-9-]+\.(?:com|net|org|io|co|xyz|me|ly|gg|pk|in|uk)\b)/i;

const EMAIL_PATTERN = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

const OBFUSCATED_EMAIL_PATTERN =
  /(?:[a-z0-9._%+-]+\s*)?(?:\(at\)|\[at\]|\bat\b)\s*[a-z0-9.-]+\s*(?:\(dot\)|\[dot\]|\bdot\b)\s*(?:com|net|org|io|co|uk|pk|in|de|fr|ca|au|me|xyz|info|biz)\b/i;

const HANDLE_PATTERN =
  /(?:\bwhatsapp\s+me\b|\b(?:insta|instagram|ig|telegram|tg|snapchat)\s*(?::|@|\s+@)\s*[a-z0-9_.]{2,}|@[a-z0-9_]{3,}\b)/i;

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
] as const;

const DIGIT_WORDS = new Set([
  'zero',
  'oh',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
]);

/**
 * Strip safe structured tokens (order/return numbers, ISO & slash dates, currency prices)
 * before running phone / digit-run detection so normal order/return references don't false-positive.
 */
function maskSafeTokens(text: string): string {
  return text
    .replace(/\b(?:SN|RT)-\d{6}-[A-Z0-9]{6}\b/gi, ' ')
    .replace(/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/g, ' ')
    .replace(/[$£€¥]\s*\d[\d,]*(?:\.\d{1,2})?/g, ' ');
}

/**
 * A list of sizes ("28 30 32 34", "S 36, 38, 40, 42") is not a phone number: at least three
 * two-digit numbers, each larger than the one before.
 */
function maskSizeLists(text: string): string {
  return text.replace(
    /(?<!\d[\s,/.()-]*|\+)\d{2}(?:(?:\s*[,/]\s*|\s+)\d{2}){2,}(?!\d)/g,
    (list) => {
      const sizes = list.split(/\D+/).map(Number);
      return sizes.every((n, i) => i === 0 || n > (sizes[i - 1] ?? 0)) ? ' ' : list;
    },
  );
}

/** "Is it available.In blue too?" misses a space after the full stop; it is not a link. */
function splitSentences(text: string): string {
  return text.replace(/([a-z])\.(In|Me|Is)(?=\s+[a-z])/g, '$1. $2');
}

function hasPhoneOrSpelledDigits(rawText: string): boolean {
  const cleaned = maskSizeLists(maskSafeTokens(rawText));

  // Standard formatted phone number with 8+ digits
  const phoneMatches = cleaned.match(/\+?\d[\d\s\-().]{6,}\d/g);
  if (phoneMatches) {
    for (const m of phoneMatches) {
      const digitsOnly = m.replace(/\D/g, '');
      if (digitsOnly.length >= 8) {
        return true;
      }
    }
  }

  // Contiguous run of digit words and/or digits totalling 8+ digits
  const tokens = cleaned.toLowerCase().split(/[\s.,\-()/]+/);
  let runDigits = 0;
  for (const tok of tokens) {
    if (!tok) continue;
    if (DIGIT_WORDS.has(tok)) {
      runDigits += 1;
    } else if (/^\d+$/.test(tok)) {
      runDigits += tok.length;
    } else {
      runDigits = 0;
    }
    if (runDigits >= 8) {
      return true;
    }
  }

  return false;
}

/**
 * Shared automated content screening for user-authored text (reviews, Q&A, messaging; plan/48 MS-P8).
 * Detects emails (including obfuscated), phone numbers (including spelled-out digits),
 * external URLs, social/chat handles, and prohibited words.
 */
export function screenUserText(
  text: string,
  _options: { context: TextScreeningContext },
): TextScreeningResult {
  if (EMAIL_PATTERN.test(text) || OBFUSCATED_EMAIL_PATTERN.test(text)) {
    return { flagged: true, reason: 'email' };
  }

  if (URL_PATTERN.test(splitSentences(text))) {
    return { flagged: true, reason: 'url' };
  }

  if (hasPhoneOrSpelledDigits(text)) {
    return { flagged: true, reason: 'phone' };
  }

  if (HANDLE_PATTERN.test(text)) {
    return { flagged: true, reason: 'handle' };
  }

  const lower = text.toLowerCase();
  for (const word of PROHIBITED_WORDS) {
    if (lower.includes(word)) {
      return { flagged: true, reason: 'prohibited_word' };
    }
  }

  return { flagged: false, reason: null };
}
