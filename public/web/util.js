// Small shared helpers. Safe to import from both the service worker and extension pages.

const TAG_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function uid(prefix = 'id') {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${raw}`;
}

export function randomTag(length = 5) {
  let out = '';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < length; i += 1) out += TAG_ALPHABET[bytes[i] % TAG_ALPHABET.length];
  return out;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Turn whatever the user typed or pasted into a safe Gmail +tag made of letters and numbers only.
 * Accepts "vicky", "+vicky", "base+vicky", "base+vicky@gmail.com" or "vicky@gmail.com".
 * Dots, dashes, underscores and other special characters are stripped.
 */
export function sanitizeTag(input, base = '') {
  let raw = String(input ?? '').trim().toLowerCase();
  if (!raw) return '';

  const at = raw.indexOf('@');
  if (at !== -1) raw = raw.slice(0, at);

  const lowerBase = String(base || '').toLowerCase();
  if (lowerBase) {
    if (raw.startsWith(`${lowerBase}+`)) raw = raw.slice(lowerBase.length + 1);
    else if (raw === lowerBase) return '';
    else if (raw.startsWith(lowerBase) && raw.length > lowerBase.length) {
      raw = raw.slice(lowerBase.length).replace(/^\.+/, '');
    }
  }

  // Users often paste a different plus-address; keep the tag portion.
  const plus = raw.lastIndexOf('+');
  if (plus !== -1) raw = raw.slice(plus + 1);

  raw = raw.replace(/[^a-z0-9]/g, '');
  return raw.slice(0, 30);
}

export function splitAddress(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0) return { local: value, domain: '', full: value };
  return { local: value.slice(0, at), domain: value.slice(at + 1), full: value };
}

export function gmailParts(session) {
  const { local, domain, full } = splitAddress(session?.email || '');
  const base = session?.base || local.split('+')[0];
  let tag = local;
  if (local.toLowerCase().startsWith(`${base.toLowerCase()}+`)) {
    tag = local.slice(base.length + 1);
  }
  return { local, domain, full, base, tag: tag || '' };
}

/** Parse a From header such as `"Name" <a@b.com>` into display parts. */
export function parseFrom(from) {
  const raw = String(from || '').trim();
  let name = '';
  let email = '';
  const angle = raw.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  if (angle) {
    name = angle[1].replace(/^["']|["']$/g, '').trim();
    email = angle[2].trim();
  } else if (raw.includes('@')) {
    email = raw;
  } else {
    name = raw;
  }

  const local = email.split('@')[0] || '';
  if (!name) {
    name = local
      ? local.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim()
      : 'Unknown sender';
  }
  return { name: name || 'Unknown sender', email, raw };
}

export function senderInitial(from) {
  const { name, email } = parseFrom(from);
  const source = (name || email || '?').replace(/[^\p{L}\p{N}]/gu, '');
  return (source[0] || '?').toUpperCase();
}

const AVATAR_TONES = ['sage', 'clay', 'sky', 'plum', 'gold', 'teal'];

export function avatarTone(from) {
  const { email, name } = parseFrom(from);
  const source = (email || name).toLowerCase();
  let hash = 0;
  for (let i = 0; i < source.length; i += 1) hash = (hash * 31 + source.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatShortDate(ts, now = Date.now()) {
  const date = new Date(Number(ts) || 0);
  if (Number.isNaN(date.getTime())) return '';
  const diff = Math.max(0, now - date.getTime());
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 2) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

export function formatFullDate(ts) {
  const date = new Date(Number(ts) || 0);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()} at ${hh}:${mm}`;
}

export function formatCountdown(remainingMs) {
  if (remainingMs <= 0) return 'Expired';
  const totalMin = Math.floor(remainingMs / 60000);
  if (totalMin < 1) return 'under 1m';
  if (totalMin < 60) return `${totalMin}m`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs >= 24) return `${Math.floor(hrs / 24)}d ${hrs % 24}h`;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function normalizeTimestamp(value) {
  if (value == null) return Date.now();
  if (typeof value === 'number') {
    // Gmail message lists use seconds; JS uses milliseconds.
    return value < 100000000000 ? value * 1000 : value;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export function truncate(value, max = 100) {
  const text = String(value ?? '').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function toMinutes(ms) {
  return Math.floor(Math.max(0, ms) / 60000);
}
