// One-time-code detection. Pure JS so it runs in the service worker as well as in pages.
// Deliberately conservative: a wrong code is worse than no code at all.

const LABELS = [
  'verification\\s+(?:code|pin|number|token)',
  'confirmation\\s+(?:code|number|pin|token)',
  'security\\s+(?:code|pin|key)',
  'authentication\\s+(?:code|pin)',
  'login\\s+(?:code|pin)',
  'log[-\\s]?in\\s+(?:code|pin)',
  'sign[-\\s]?in\\s+(?:code|pin)',
  'one[-\\s]?time\\s+(?:code|password|pin|passcode)',
  'two[-\\s]?factor\\s+(?:code|pin)',
  '2fa\\s+(?:code|pin)',
  'verification',
  'activation\\s+code',
  'reset\\s+code',
  'recovery\\s+code',
  'access\\s+code',
  'passcode',
  'password',
  'otp',
  'pin',
  'code',
  'token'
].join('|');

// Codes such as 482913, 482 913, 482-913, G-482913, A1B2C3 or 1234-5678.
const CORE = [
  '\\d{4}[ -]\\d{2,4}',
  '\\d{3}[ -]\\d{3}',
  '\\d{2}[ -]\\d{2}[ -]\\d{2}',
  '[A-Za-z]{1,4}-\\d{3,8}',
  '[A-Za-z0-9]{4,8}'
].join('|');

const GAP =
  '(?:\\s*(?:is|are|was|below|above|here|shown|provided|sent|your|the|this|enter)){0,3}\\s*[:：=\\-–—>»]?\\s*[\\[\\(\\{<"\'“‘]?\\s*';

const LABEL_THEN_CODE = new RegExp(
  `\\b(?:${LABELS})\\b${GAP}(${CORE})(?![A-Za-z0-9])`,
  'gi'
);

const CODE_THEN_LABEL = new RegExp(
  `(?<![A-Za-z0-9])(${CORE})(?![A-Za-z0-9])(?:\\s*(?:is|as))?\\s+(?:your\\s+|the\\s+)?(?:${LABELS})\\b`,
  'gi'
);

const VERIFY_CONTEXT =
  /\b(?:code|otp|passcode|verification|verify|confirm|confirmation|sign[-\s]?in|log[-\s]?in|one[-\s]?time|2fa|authenticate|authentication|activate|activation)\b/i;

const ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  zwnj: '',
  zwj: '',
  shy: ''
};

export function decodeEntities(value) {
  return String(value ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, body) => {
    const lower = body.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return Object.prototype.hasOwnProperty.call(ENTITY_MAP, lower) ? ENTITY_MAP[lower] : match;
  });
}

/** Convert untrusted HTML into readable plain text without a DOM. */
export function htmlToText(html) {
  let value = String(html ?? '');
  if (!value) return '';

  value = value
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head|title|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(script|style|head|title|noscript|template|svg)\b[^>]*\/?>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section|article|header|footer|blockquote|pre)\s*>/gi, '\n')
    .replace(/<(hr)\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  value = decodeEntities(value).replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n');
  return value
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeCandidate(raw) {
  let value = String(raw ?? '').trim().replace(/[)\]}>.,;:!?"'”’]+$/g, '');
  if (!value) return null;

  // Pure numeric grouping such as 482 913, 482-913, 12-34-56 or 1234-5678.
  if (/^\d{3}[ -]\d{3}$/.test(value) || /^\d{2}[ -]\d{2}[ -]\d{2}$/.test(value)) {
    value = value.replace(/[ -]/g, '');
  } else if (/^\d{4}-\d{2,4}$/.test(value)) {
    value = value.replace('-', '');
  }

  if (!/^(?:[A-Za-z]{1,4}-\d{3,8}|[A-Za-z0-9]{4,10})$/.test(value)) return null;

  const digits = (value.match(/\d/g) || []).length;
  const hasLetters = /[A-Za-z]/.test(value);
  // Numeric codes need 4-8 digits; letter+digit codes (A1B2C3, 12AB34) need at least 2 digits.
  if (digits > 8) return null;
  if (hasLetters ? digits < 2 : digits < 4) return null;
  if (!hasLetters && !/^\d{4,8}$/.test(value)) return null;

  // A hyphen is only kept for a letter prefix + digits (G-482913).
  if (value.includes('-') && !/^[A-Za-z]{1,4}-\d{3,8}$/.test(value)) return null;

  return value.toUpperCase();
}

function scan(text, regex, { skipYear = false } = {}) {
  if (!text) return [];
  const found = [];
  regex.lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[1];
    const code = normalizeCandidate(raw);
    if (!code) continue;
    if (skipYear && /^(?:19|20)\d{2}$/.test(code)) continue;
    found.push({ code, index: match.index, raw: raw.trim() });
    if (match.index === regex.lastIndex) regex.lastIndex += 1;
    if (found.length >= 12) break;
  }
  return found;
}

function pickFirst(list) {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a.index - b.index);
  return sorted[0].code;
}

function genericSixDigit(text) {
  if (!text || !VERIFY_CONTEXT.test(text)) return null;
  const digits = text.match(/\d{6}/g) || [];

  // Collect standalone six-digit runs, ignoring phone numbers, money, and URLs.
  const candidates = [];
  const regex = /(?<![A-Za-z0-9])(\d{6})(?![A-Za-z0-9])/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const index = match.index;
    const before = text.slice(Math.max(0, index - 1), index);
    const after = text.slice(index + 6, index + 8);
    const lineStart = Math.max(text.lastIndexOf('\n', index - 1), text.lastIndexOf(' ', index - 1)) + 1;
    const prefix = text.slice(lineStart, index).toLowerCase();

    if (before === '$' || before === '€' || before === '£' || before === '#') continue;
    if (/^\s*%/.test(after) || /^\s*\.\d/.test(after) || /^,\d/.test(after)) continue;
    if (/(?:https?:\/\/|www\.|=|\/)\S*$/.test(prefix)) continue;
    if (/(?:\+|\()\s*$/.test(prefix)) continue; // phone formatting
    candidates.push(match[1]);
  }

  const unique = [...new Set(candidates)];
  return unique.length === 1 ? unique[0] : null;
}

/**
 * Find the most likely verification code in an email.
 * @returns {{code: string, source: 'subject'|'body'} | null}
 */
export function extractOtp({ subject = '', text = '', html = '' } = {}) {
  const cleanSubject = decodeEntities(String(subject || '')).replace(/[\u00a0\u2007\u202f]/g, ' ').trim();
  const bodyText = String(text || '') || (html ? htmlToText(html) : '');
  const cleanBody = decodeEntities(bodyText).replace(/\r\n?/g, '\n');
  const normalizedSubject = cleanSubject.replace(/[\u2010-\u2015]/g, '-');
  const normalizedBody = cleanBody.replace(/[\u2010-\u2015]/g, '-');

  // 1. An explicit label right next to the code, in the subject first.
  const subjectLabeled = scan(normalizedSubject, LABEL_THEN_CODE);
  if (subjectLabeled.length) return { code: pickFirst(subjectLabeled), source: 'subject' };

  // 2. "482913 is your verification code" style, again subject first.
  const subjectTrailing = scan(normalizedSubject, CODE_THEN_LABEL);
  if (subjectTrailing.length) return { code: pickFirst(subjectTrailing), source: 'subject' };

  // 3. Labeled codes in the body.
  const bodyLabeled = scan(normalizedBody, LABEL_THEN_CODE);
  if (bodyLabeled.length) return { code: pickFirst(bodyLabeled), source: 'body' };

  const bodyTrailing = scan(normalizedBody, CODE_THEN_LABEL);
  if (bodyTrailing.length) return { code: pickFirst(bodyTrailing), source: 'body' };

  // 4. A lone 6-digit number in a message that talks about verification.
  const fromSubject = genericSixDigit(normalizedSubject);
  if (fromSubject) return { code: fromSubject, source: 'subject' };

  const fromBody = genericSixDigit(normalizedBody);
  if (fromBody) return { code: fromBody, source: 'body' };

  return null;
}

export function makeSnippet(text, max = 140) {
  const compact = String(text || '').replace(/\s+/g, ' ').trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1).trimEnd()}…`;
}

export function extractLinks(html, limit = 4) {
  const links = [];
  const regex = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = regex.exec(String(html || ''))) !== null && links.length < limit) {
    let href = decodeEntities(match[1]).trim();
    if (!/^https?:\/\//i.test(href)) continue;
    const label = makeSnippet(htmlToText(match[2]), 70) || 'Open link';
    if (!links.some((l) => l.href === href)) links.push({ href, label });
  }
  return links;
}
