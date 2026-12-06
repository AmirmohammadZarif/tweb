// Phone numbers as the CRM's PBX sees them. Mirrors PbxNumberFormatter and
// the PhoneNumber cast on the CRM side, so tweb offers a number only when the
// CRM would accept it and the PBX could dial it.

/** Fewer digits than this is an extension or a feature code, never a subscriber. */
const MIN_DIGITS = 8;

const DIGIT_MAP: {[char: string]: string} = {};
'۰۱۲۳۴۵۶۷۸۹'.split('').forEach((char, i) => DIGIT_MAP[char] = '' + i);
'٠١٢٣٤٥٦٧٨٩'.split('').forEach((char, i) => DIGIT_MAP[char] = '' + i);

/** Persian and Arabic-Indic digits, as customers type them, to ASCII. */
export function toAsciiDigits(text: string) {
  return text.replace(/[۰-۹٠-٩]/g, (char) => DIGIT_MAP[char]);
}

/** The CRM's stored form (0098…), or undefined when this is not a subscriber number. */
export function toStoredNumber(raw: string): string | undefined {
  const text = toAsciiDigits(('' + (raw ?? '')).trim());
  if(!text) return;

  let digits = text.replace(/\D+/g, '');
  if(digits.length < MIN_DIGITS) return;

  if(text.startsWith('+')) {
    digits = '00' + digits;
  } else if(digits.length === 12 && digits.startsWith('98')) {
    // 98 + 10 national digits, as Telegram and some trunks show it.
    digits = '00' + digits;
  } else if(digits.startsWith('0') && !digits.startsWith('00') && digits.length === 11) {
    digits = '0098' + digits.slice(1);
  } else if(digits.startsWith('9') && digits.length === 10) {
    digits = '0098' + digits;
  }

  return digits.startsWith('00') && digits.length > 12 && digits.length < 16 ? digits : undefined;
}

/** What the PBX dials: national 0… for Iran, 00 + country code otherwise. */
export function toDialableNumber(raw: string): string | undefined {
  const stored = toStoredNumber(raw);
  if(!stored) return;
  return stored.startsWith('0098') ? '0' + stored.slice(4) : stored;
}

export type PhoneCandidate = {
  /** The text as it appeared, for the agent to recognise it. */
  raw: string,
  dialable: string
};

/**
 * Every dialable number in a piece of text (a selection, a message), first
 * occurrence first, without duplicates. Separators people type inside a
 * number (spaces, dashes, dots, brackets) are allowed; a card number or a
 * national id does not normalise to a subscriber number and is skipped.
 */
export function extractPhoneNumbers(text: string): PhoneCandidate[] {
  if(!text) return [];
  const ascii = toAsciiDigits(text);
  const found: PhoneCandidate[] = [];
  const seen = new Set<string>();
  const re = /\+?\d[\d \-(). ]{6,22}\d/g;
  let match: RegExpExecArray;
  while((match = re.exec(ascii))) {
    // Keep the original characters (Persian digits) for display.
    const raw = text.slice(match.index, match.index + match[0].length).trim();
    const dialable = toDialableNumber(match[0]);
    if(dialable && !seen.has(dialable)) {
      seen.add(dialable);
      found.push({raw, dialable});
    }
  }
  return found;
}
