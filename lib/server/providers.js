// Network clients for the two inbox providers.
//
// Gmail addresses come from Emailnator's public web API. The extension's
// declarativeNetRequest rules attach the Origin/Referer that endpoint expects.
// Private inboxes come from temp-mail.io and are protected by a per-inbox token.

import { normalizeTimestamp } from './util.js';

const EMAILNATOR_BASE = 'https://www.emailnator.com';
const TEMPMAIL_BASE = 'https://api.internal.temp-mail.io/api';
// Public header used by temp-mail.io's own web client.
const TEMPMAIL_CORS_HEADER = 'iaWg3pchvFx48fY';
const REQUEST_TIMEOUT_MS = 20000;

export class ProviderError extends Error {
  constructor(message, code = 'error', status = 0) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = status;
  }
}

async function fetchJson(url, { method = 'GET', headers = {}, body, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit'
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new ProviderError('The mail service took too long to respond. Please try again.', 'timeout');
    }
    throw new ProviderError('Could not reach the mail service. Check your connection and try again.', 'network');
  } finally {
    clearTimeout(timer);
  }

  const raw = await response.text();
  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  return { response, data, raw };
}

function emailnatorError(response, data) {
  const status = response.status;
  const serverMessage = String(data?.message || '');
  const lower = serverMessage.toLowerCase();

  if (status === 429 || lower.includes('too many')) {
    return new ProviderError(
      'Emailnator is rate-limiting new Gmail addresses. Wait a minute, then try again.',
      'rate_limit',
      status
    );
  }
  if (status === 503 || lower.includes('temporarily unavailable')) {
    return new ProviderError(
      'This Gmail inbox is temporarily unavailable at Emailnator. Try a new address or retry in a moment.',
      'unavailable',
      status
    );
  }
  if (status === 403 || lower.includes('forbidden')) {
    return new ProviderError(
      'Emailnator rejected the request. Reload the extension on chrome://extensions and try again.',
      'forbidden',
      status
    );
  }
  return new ProviderError(
    serverMessage ? `Emailnator couldn't complete that request (${serverMessage}).` : 'Emailnator is not responding right now. Please try again.',
    'provider',
    status
  );
}

async function emailnator(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const { response, data } = await fetchJson(`${EMAILNATOR_BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  if (!response.ok || (data && data.status === 'error')) {
    throw emailnatorError(response, data);
  }
  return data || {};
}

/** Ask Emailnator for a fresh, real @gmail.com plus-address. */
export async function generateGmailAddress() {
  const data = await emailnator('/api/generate-email', { method: 'POST', body: { ids: [2] } });
  const rawEmail = String(data.email || '').trim().toLowerCase();
  if (!rawEmail || !rawEmail.endsWith('@gmail.com')) {
    throw new ProviderError('The Gmail provider returned an unexpected address. Please try again.', 'provider');
  }

  const local = rawEmail.slice(0, -'@gmail.com'.length);
  const [base, ...rest] = local.split('+');
  if (!/^[a-z0-9][a-z0-9.]{2,}$/.test(base)) {
    throw new ProviderError('The Gmail provider returned an unexpected address. Please try again.', 'provider');
  }

  const issuedAt = Date.now();
  return {
    base,
    tag: rest.join('+') || '',
    email: rawEmail,
    issuedAt,
    expiresAt: issuedAt + 24 * 60 * 60 * 1000
  };
}

/** List messages for a Gmail plus-alias. */
export async function listGmailMessages(email) {
  const data = await emailnator('/api/message-list', { method: 'POST', body: { email, limit: 20 } });
  if (data.status !== 'success') {
    throw new ProviderError('Emailnator could not load this Gmail inbox. Please try again.', 'provider');
  }
  const messages = Array.isArray(data.messages) ? data.messages : [];
  return messages
    .map((item) => ({
      id: String(item.id ?? item.messageID ?? ''),
      from: String(item.from ?? 'Unknown sender'),
      subject: String(item.subject || '(No subject)'),
      timestamp: normalizeTimestamp(item.timestamp ?? item.date),
      timeAgo: String(item.time_ago ?? '')
    }))
    .filter((item) => item.id)
    .sort((a, b) => b.timestamp - a.timestamp);
}

/** Fetch one Gmail message including its HTML body. */
export async function getGmailMessage(id) {
  const data = await emailnator(`/api/message/${encodeURIComponent(id)}`);
  const content = String(data.content ?? '');
  const subject = String(data.subject ?? '');
  if (!content && !subject) {
    throw new ProviderError('This message is no longer available to read. It may be older than 24 hours.', 'unavailable');
  }
  return {
    id: String(data.id ?? id),
    from: String(data.from ?? 'Unknown sender'),
    subject: subject || '(No subject)',
    timestamp: normalizeTimestamp(data.date ?? Date.now()),
    content,
    hasAttachments: Boolean(data.has_attachments)
  };
}

/** Create a token-protected inbox on temp-mail.io. */
export async function createPrivateInbox() {
  const { response, data } = await fetchJson(`${TEMPMAIL_BASE}/v3/email/new`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CORS-Header': TEMPMAIL_CORS_HEADER },
    body: JSON.stringify({ min_name_length: 10, max_name_length: 10 })
  });

  if (!response.ok || !data?.email || !data?.token) {
    throw new ProviderError('The private mail provider is not available right now. Please try again.', 'provider', response.status);
  }
  const email = String(data.email).trim().toLowerCase();
  return {
    email,
    token: String(data.token),
    domain: email.split('@')[1] || ''
  };
}

/** List and normalize messages for a private inbox. */
export async function listPrivateMessages(email) {
  // temp-mail.io expects a literal "@" in this path (percent-encoding it returns "Email not found").
  const url = `${TEMPMAIL_BASE}/v3/email/${email}/messages`;
  const { response, data } = await fetchJson(url, {
    headers: { Accept: 'application/json', 'X-CORS-Header': TEMPMAIL_CORS_HEADER }
  });

  if (!response.ok) {
    const message = String(data?.message || '').toLowerCase();
    if (data?.code === 101 || message.includes('email not found')) {
      throw new ProviderError('This private inbox has expired at the provider. Create a new address to keep going.', 'expired', response.status);
    }
    throw new ProviderError('The private mail provider could not load this inbox. Please try again.', 'provider', response.status);
  }

  const messages = Array.isArray(data) ? data : [];
  return messages
    .map((item) => ({
      id: String(item.id ?? ''),
      from: String(item.from ?? 'Unknown sender'),
      subject: String(item.subject || '(No subject)'),
      timestamp: normalizeTimestamp(item.created_at),
      bodyHtml: String(item.body_html ?? ''),
      bodyText: String(item.body_text ?? ''),
      attachments: Array.isArray(item.attachments) ? item.attachments.length : 0
    }))
    .filter((item) => item.id)
    .sort((a, b) => b.timestamp - a.timestamp);
}
