// Our own inbox naming: letters and numbers only, no special characters.

const NAME_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Generate a random letters+numbers-only name, e.g. "kript0n9x". */
export function generateName(length = 8) {
  const size = Math.max(4, Math.min(30, Number(length) || 8));
  const chars = [];
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(size);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < size; i += 1) chars.push(NAME_ALPHABET[bytes[i] % NAME_ALPHABET.length]);
  } else {
    for (let i = 0; i < size; i += 1) chars.push(NAME_ALPHABET[Math.floor(Math.random() * NAME_ALPHABET.length)]);
  }
  return chars.join('');
}

/** Keep only letters and numbers; return '' when nothing valid remains. */
export function cleanName(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30);
}

/** Build a Gmail-style address from a letters+numbers name, e.g. buildAddress('kript0n9x'). */
export function buildAddress(name, domain = 'gmail.com') {
  const clean = cleanName(name) || generateName();
  return `${clean}@${String(domain || 'gmail.com').toLowerCase()}`;
}

/**
 * Generate a COMPLETE, unique Gmail plus-address with our own naming:
 * a fresh letters+numbers base AND a fresh letters+numbers tag on both sides
 * of the required Gmail "+". Every call returns a brand-new full address
 * (e.g. "t2ihm90k9+hqmnj@gmail.com"), so "Generate new" replaces the whole
 * address — not just the part after the "+".
 */
export function generateFullAddress(domain = 'gmail.com') {
  const base = generateName(9);
  const tag = generateName(5);
  const cleanBase = cleanName(base) || generateName(9);
  const cleanTag = cleanName(tag) || generateName(5);
  return {
    base: cleanBase,
    tag: cleanTag,
    email: `${cleanBase}+${cleanTag}@${String(domain || 'gmail.com').toLowerCase()}`
  };
}
