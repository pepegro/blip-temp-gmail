// Blip API core: owns inboxes, messages, 24h retention, permanent lookup and provider calls.
// Pure JS (Web APIs only) so the same code runs in a Cloudflare Worker and the local Node dev server.

import {
  ProviderError,
  generateGmailAddress,
  listGmailMessages,
  getGmailMessage,
  createPrivateInbox,
  listPrivateMessages
} from './providers.js';
import { extractOtp, htmlToText, makeSnippet } from './otp.js';
import { uid } from './util.js';
import { generateName, generateFullAddress } from '../generate.js';
import QRCode from 'qrcode';

export const TEMP_TTL_MS = 24 * 60 * 60 * 1000;
const TEMP_KV_GRACE_MS = 2 * 60 * 60 * 1000;
const MAX_MESSAGES = 50;
const MAX_PERMANENT_MESSAGES = 200;
const MAX_PERMANENT_PER_USER = 30;

// Permanent-email pricing: $1, charged through UPI (INR). Amount and UPI details are env-driven.
export const PAYMENT = {
  priceUsd: 1,
  priceInr: Number(process.env.BLIP_PERMANENT_PRICE_INR || 90),
  currency: 'INR',
  vpa: process.env.UPI_VPA || 'blip@upi',
  payerName: process.env.UPI_PAYER_NAME || 'Blip'
};

function paymentKey(id) {
  return `payment:${id}`;
}

const KEY = {
  user: (id) => `user:${id}`,
  inbox: (id) => `inbox:${id}`,
  permEmail: (email) => `perm:${email}`
};

export class HttpError extends Error {
  constructor(status, message, code = 'error') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export function errorToResponse(error) {
  if (error instanceof HttpError) {
    return json({ error: { message: error.message, code: error.code } }, error.status);
  }
  if (error instanceof ProviderError) {
    const status =
      error.code === 'rate_limit' ? 429 :
      error.code === 'timeout' ? 504 :
      error.code === 'network' ? 502 :
      error.code === 'unavailable' ? 503 :
      error.code === 'not_found' ? 404 :
      error.code === 'expired' ? 410 :
      error.code === 'forbidden' ? 502 :
      502;
    return json({ error: { message: error.message, code: error.code } }, status);
  }
  return json({ error: { message: 'Something went wrong. Please try again.', code: 'error' } }, 500);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function cleanUid(value) {
  const raw = String(value || '').trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(raw) ? raw : '';
}

function cleanEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isEmail(value) {
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(value);
}

// ---------------------------------------------------------------------------
// Message normalization (ported from the Blip extension service worker)
// ---------------------------------------------------------------------------

function baseItem(remote, firstSync, meta = {}) {
  return {
    id: meta.id || remote.id,
    remoteId: meta.remoteId || remote.id || '',
    sig: meta.sig || '',
    from: remote.from || 'Unknown sender',
    subject: remote.subject || '(No subject)',
    timestamp: Number(remote.timestamp) || Date.now(),
    timeAgo: remote.timeAgo || '',
    bodyHtml: '',
    bodyText: '',
    snippet: '',
    otp: null,
    otpSource: null,
    detailLoaded: false,
    detailError: null,
    read: firstSync,
    attachments: 0,
    receivedAt: Date.now()
  };
}

// Emailnator message-list ids are opaque tokens that rotate between requests.
// Gmail identity is derived from the stable envelope fields plus an occurrence index.
function gmailSignature(message) {
  return `${String(message.from || '').trim()}|${String(message.subject || '').trim()}|${Number(message.timestamp) || 0}`;
}

function stableHash(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, '0');
}

function applyGmailDetail(item, detail) {
  const plain = htmlToText(detail.content);
  const info = extractOtp({ subject: detail.subject, html: detail.content, text: plain });
  return {
    ...item,
    remoteId: detail.id || item.remoteId || item.id,
    from: detail.from || item.from,
    subject: detail.subject || item.subject,
    timestamp: Number(detail.timestamp) || item.timestamp,
    bodyHtml: String(detail.content || '').slice(0, 160000),
    bodyText: plain.slice(0, 30000),
    snippet: makeSnippet(plain, 150),
    otp: info?.code || null,
    otpSource: info?.source || null,
    detailLoaded: true,
    detailError: null,
    attachments: detail.hasAttachments ? 1 : 0
  };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class BlipService {
  constructor(kv) {
    if (!kv || typeof kv.get !== 'function' || typeof kv.put !== 'function') {
      throw new HttpError(500, 'Inbox storage is not configured.', 'config');
    }
    this.kv = kv;
  }

  async getJson(key) {
    const raw = await this.kv.get(key);
    if (raw == null) return null;
    if (typeof raw === 'object') return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async putJson(key, value, options) {
    const payload = JSON.stringify(value);
    if (options) await this.kv.put(key, payload, options);
    else await this.kv.put(key, payload);
  }

  async deleteKey(key) {
    try {
      await this.kv.delete(key);
    } catch {
      // Deleting a missing key is harmless.
    }
  }

  // ---------- users ----------

  async resolveUser(request, { create = true } = {}) {
    let id = cleanUid(request.headers.get('X-Blip-User'));
    if (!id) {
      if (!create) throw new HttpError(401, 'Missing user id. Reload the page and try again.', 'bad_user');
      id = uid('u');
    }
    let user = await this.getJson(KEY.user(id));
    if (!user) {
      user = {
        id,
        createdAt: Date.now(),
        tempInboxId: null,
        permanentIds: []
      };
      await this.putJson(KEY.user(id), user);
    }
    if (!Array.isArray(user.permanentIds)) user.permanentIds = [];
    return user;
  }

  async saveUser(user) {
    await this.putJson(KEY.user(user.id), user);
  }

  async getInbox(id) {
    return id ? this.getJson(KEY.inbox(id)) : null;
  }

  async saveInbox(inbox) {
    const options = {};
    if (inbox.kind === 'temp' && inbox.expiresAt) {
      // The whole temp inbox record disappears automatically a couple of hours after expiry.
      const expirySeconds = Math.floor((Number(inbox.expiresAt) + TEMP_KV_GRACE_MS) / 1000);
      if (expirySeconds > Math.floor(Date.now() / 1000) + 60) options.expiration = expirySeconds;
    }
    await this.putJson(KEY.inbox(inbox.id), inbox, Object.keys(options).length ? options : undefined);
  }

  // ---------- views ----------

  toView(inbox, now = Date.now()) {
    if (!inbox) return null;
    const expired = inbox.kind === 'temp' && Boolean(inbox.expired || (inbox.expiresAt && now >= Number(inbox.expiresAt)));
    const { token, owner, ...safe } = inbox;
    return {
      ...safe,
      expired,
      priceUsd: inbox.kind === 'permanent' ? 1 : 0,
      messages: (inbox.messages || []).map((m) => ({ ...m }))
    };
  }

  // ---------- 24-hour retention for temp inboxes ----------

  applyTempRetention(inbox, now = Date.now()) {
    if (!inbox || inbox.kind !== 'temp') return false;
    let changed = false;
    if (!inbox.expired && inbox.expiresAt && now >= Number(inbox.expiresAt)) {
      inbox.expired = true;
      changed = true;
    }
    const cutoff = now - TEMP_TTL_MS;
    const list = Array.isArray(inbox.messages) ? inbox.messages : [];
    const kept = list.filter((m) => Number(m.receivedAt || m.timestamp || 0) > cutoff);
    if (kept.length !== list.length) {
      inbox.messages = kept;
      changed = true;
    }
    if (inbox.expired && inbox.messages.length) {
      inbox.messages = [];
      changed = true;
    }
    return changed;
  }

  // ---------- Gmail (Emailnator) sync ----------

  async syncGmail(inbox) {
    const firstSync = !inbox.initialized;
    const now = Date.now();
    try {
      const remote = await listGmailMessages(inbox.email);
      const existing = Array.isArray(inbox.messages) ? inbox.messages : [];
      const previousBySig = new Map();
      for (const old of existing) {
        const sig = old.sig || gmailSignature(old);
        if (!previousBySig.has(sig)) previousBySig.set(sig, []);
        previousBySig.get(sig).push(old);
      }

      const remoteSigCounts = new Map();
      const remoteSigs = new Set();
      const matchedIds = new Set();
      const merged = [];

      for (const r of remote) {
        const sig = gmailSignature(r);
        remoteSigs.add(sig);
        const occurrence = remoteSigCounts.get(sig) || 0;
        remoteSigCounts.set(sig, occurrence + 1);

        const candidates = previousBySig.get(sig) || [];
        const old = candidates[occurrence];
        if (old) {
          matchedIds.add(old.id);
          merged.push({
            ...old,
            sig,
            remoteId: r.id,
            from: r.from || old.from,
            subject: r.subject || old.subject,
            timestamp: Number(r.timestamp) || old.timestamp
          });
          continue;
        }

        const stableId = `gm_${stableHash(sig)}_${occurrence}`;
        let item = baseItem(r, firstSync, { id: stableId, sig, remoteId: r.id });
        try {
          const detail = await getGmailMessage(r.id);
          item = applyGmailDetail(item, detail);
          item.receivedAt = now;
        } catch (error) {
          const subjectOnly = extractOtp({ subject: r.subject });
          item.otp = subjectOnly?.code || null;
          item.otpSource = subjectOnly?.source || null;
          item.snippet = 'Open this message to load its contents.';
          item.detailError = error instanceof ProviderError ? error.message : 'Could not load this message right now.';
        }
        merged.push(item);
      }

      // Keep previously loaded messages after the provider's list window rolls over.
      for (const old of existing) {
        if (matchedIds.has(old.id)) continue;
        const sig = old.sig || gmailSignature(old);
        if (remoteSigs.has(sig)) continue;
        merged.push(old);
      }

      merged.sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
      inbox.messages = merged.slice(0, MAX_MESSAGES);
      inbox.initialized = true;
      inbox.lastSync = Date.now();
      inbox.error = null;
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('Could not refresh this inbox. Please try again.', 'error');
      inbox.error = { code: pe.code, message: pe.message };
    }
  }

  // ---------- Private (temp-mail.io) sync ----------

  async syncPrivate(inbox) {
    const firstSync = !inbox.initialized;
    try {
      const remote = await listPrivateMessages(inbox.email);
      const existing = Array.isArray(inbox.messages) ? inbox.messages : [];
      const previous = new Map(existing.map((m) => [m.id, m]));
      const seen = new Set();
      const merged = [];
      const now = Date.now();

      for (const r of remote) {
        seen.add(r.id);
        const old = previous.get(r.id);
        if (old) {
          merged.push({
            ...old,
            from: r.from || old.from,
            subject: r.subject || old.subject,
            timestamp: Number(r.timestamp) || old.timestamp
          });
          continue;
        }

        const plain = r.bodyText || htmlToText(r.bodyHtml);
        const info = extractOtp({ subject: r.subject, text: plain, html: r.bodyHtml });
        const item = {
          ...baseItem(r, firstSync),
          bodyHtml: String(r.bodyHtml || '').slice(0, 160000),
          bodyText: plain.slice(0, 30000),
          snippet: makeSnippet(plain, 150),
          otp: info?.code || null,
          otpSource: info?.source || null,
          detailLoaded: true,
          attachments: r.attachments || 0,
          receivedAt: now
        };
        merged.push(item);
      }

      for (const old of existing) if (!seen.has(old.id)) merged.push(old);

      merged.sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
      inbox.messages = merged.slice(0, MAX_PERMANENT_MESSAGES);
      inbox.initialized = true;
      inbox.lastSync = Date.now();
      inbox.error = null;
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('Could not refresh this inbox. Please try again.', 'error');
      inbox.error = { code: pe.code, message: pe.message };
    }
  }

  // ---------- Temp Gmail ----------

  async createTempInbox(user) {
    let lastError = null;

    // Primary path: OUR OWN API issues the complete address — a fresh letters+numbers base
    // AND a fresh letters+numbers tag, so every "Generate new" replaces the whole address.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const generated = generateFullAddress();
      const candidate = {
        email: generated.email,
        base: generated.base,
        tag: generated.tag,
        issuedAt: Date.now(),
        expiresAt: Date.now() + TEMP_TTL_MS
      };

      // Keep the complete address letters+numbers on both sides of the required Gmail "+".
      if (!/^[a-z0-9]+$/.test(candidate.base) || !/^[a-z0-9]+$/.test(candidate.tag) || !candidate.email.endsWith('@gmail.com')) {
        lastError = new HttpError(502, 'Our address generator returned an unsupported format. Please try again.', 'provider');
        continue;
      }

      // Best-effort: confirm the mail service can read this inbox before we hand it to the user.
      // A transient 503 (rate limit) should not discard an otherwise-valid self-generated address.
      try {
        await listGmailMessages(candidate.email);
        return await this.saveTempInbox(user, candidate);
      } catch (error) {
        lastError = error;
        if (error instanceof ProviderError && ['rate_limit', 'forbidden', 'timeout', 'network'].includes(error.code)) {
          throw error;
        }
        // Otherwise loop and try another self-generated address.
      }
    }

    // Fallback: the Gmail provider's own generator (proven delivery) if our addresses keep
    // failing verification. This keeps "Generate new" reliable even when our naming is rejected.
    const generated = await generateGmailAddress();
    const email = String(generated.email || '').trim().toLowerCase();
    const local = email.split('@')[0] || '';
    const [base, ...rest] = local.split('+');
    const candidate = {
      email,
      base: generated.base || base,
      tag: generated.tag || rest.join('+') || '',
      issuedAt: Number(generated.issuedAt) || Date.now(),
      expiresAt: Number(generated.expiresAt) || Date.now() + TEMP_TTL_MS
    };
    if (!/^[a-z0-9]+$/.test(candidate.base) || (candidate.tag && !/^[a-z0-9]+$/.test(candidate.tag)) || !candidate.email.endsWith('@gmail.com')) {
      throw lastError || new ProviderError('The Gmail provider returned an unsupported address format. Please try again.', 'provider');
    }
    return await this.saveTempInbox(user, candidate);
  }

  async saveTempInbox(user, candidate) {
    const now = Date.now();
    const inbox = {
      id: uid('inbox'),
      owner: user.id,
      kind: 'temp',
      provider: 'gmail',
      name: generateName(8),
      email: candidate.email,
      base: candidate.base,
      tag: candidate.tag,
      createdAt: now,
      issuedAt: candidate.issuedAt || now,
      expiresAt: candidate.expiresAt || now + TEMP_TTL_MS,
      priceUsd: 0,
      initialized: false,
      lastSync: 0,
      error: null,
      expired: false,
      messages: []
    };

    const oldId = user.tempInboxId;
    user.tempInboxId = inbox.id;
    await this.saveUser(user);
    await this.saveInbox(inbox);
    if (oldId && oldId !== inbox.id) await this.deleteKey(KEY.inbox(oldId));
    return inbox;
  }

  async getTempInboxForUser(user) {
    if (!user.tempInboxId) return null;
    return this.getInbox(user.tempInboxId);
  }

  async pollTemp(user) {
    const inbox = await this.getTempInboxForUser(user);
    if (!inbox) return null;
    const now = Date.now();
    const changed = this.applyTempRetention(inbox, now);
    if (!inbox.expired) {
      await this.syncGmail(inbox);
    }
    await this.saveInbox(inbox);
    return inbox;
  }

  async loadTempDetail(user, messageId) {
    const inbox = await this.getTempInboxForUser(user);
    if (!inbox) throw new HttpError(404, 'That Gmail inbox is no longer available. Generate a new address to continue.', 'not_found');
    this.applyTempRetention(inbox);
    if (inbox.expired) {
      await this.saveInbox(inbox);
      throw new HttpError(410, 'This Gmail inbox has expired. Generate a new address to continue.', 'expired');
    }
    const item = (inbox.messages || []).find((m) => m.id === messageId);
    if (!item) throw new HttpError(404, 'That message is no longer in this inbox.', 'not_found');
    if (item.detailLoaded) {
      await this.saveInbox(inbox);
      return inbox;
    }
    try {
      const detail = await getGmailMessage(item.remoteId || item.id);
      const updated = applyGmailDetail(item, detail);
      inbox.messages = inbox.messages.map((m) => (m.id === messageId ? updated : m));
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('Could not load this message right now.', 'error');
      inbox.messages = inbox.messages.map((m) => (m.id === messageId ? { ...m, detailError: pe.message } : m));
    }
    await this.saveInbox(inbox);
    return inbox;
  }

  async markTempRead(user, messageId) {
    const inbox = await this.getTempInboxForUser(user);
    if (!inbox) return null;
    this.applyTempRetention(inbox);
    let changed = false;
    inbox.messages = (inbox.messages || []).map((m) => {
      if (m.id !== messageId || m.read) return m;
      changed = true;
      return { ...m, read: true };
    });
    if (changed || inbox.kind === 'temp') await this.saveInbox(inbox);
    return inbox;
  }

  // ---------- Permanent (private domain, no auto-delete) ----------

  async getPermanentByEmail(emailRaw) {
    const email = cleanEmail(emailRaw);
    if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address to search.', 'invalid_email');
    const id = await this.kv.get(KEY.permEmail(email));
    if (!id) return null;
    const inbox = await this.getInbox(typeof id === 'string' ? id : String(id));
    return inbox && inbox.kind === 'permanent' ? inbox : null;
  }

  async createPermanent(user) {
    const generated = await generateGmailAddress();
    const email = String(generated.email || '').trim().toLowerCase();
    if (!email.endsWith('@gmail.com')) {
      throw new HttpError(502, 'The Gmail provider returned an unsupported address format. Please try again.', 'provider');
    }
    const now = Date.now();
    const inbox = {
      id: uid('inbox'),
      owner: user.id,
      kind: 'permanent',
      provider: 'gmail',
      name: generateName(8),
      email,
      base: generated.base || email.split('@')[0],
      tag: generated.tag || '',
      createdAt: now,
      issuedAt: Number(generated.issuedAt) || now,
      expiresAt: null,
      priceUsd: 1,
      initialized: false,
      lastSync: 0,
      error: null,
      expired: false,
      messages: []
    };
    await this.saveInbox(inbox);
    await this.kv.put(KEY.permEmail(inbox.email), inbox.id);
    user.permanentIds = [inbox.id, ...user.permanentIds.filter((x) => x !== inbox.id)].slice(0, MAX_PERMANENT_PER_USER);
    await this.saveUser(user);
    await this.syncGmail(inbox);
    await this.saveInbox(inbox);
    return inbox;
  }

  async syncPermanentByEmail(emailRaw) {
    const inbox = await this.getPermanentByEmail(emailRaw);
    if (!inbox) throw new HttpError(404, 'No permanent inbox was found for that email address.', 'not_found');
    if (inbox.provider === 'gmail') await this.syncGmail(inbox);
    else await this.syncPrivate(inbox);
    await this.saveInbox(inbox);
    return inbox;
  }

  async markPermanentRead(emailRaw, messageId) {
    const inbox = await this.getPermanentByEmail(emailRaw);
    if (!inbox) throw new HttpError(404, 'No permanent inbox was found for that email address.', 'not_found');
    inbox.messages = (inbox.messages || []).map((m) => (m.id === messageId && !m.read ? { ...m, read: true } : m));
    await this.saveInbox(inbox);
    return inbox;
  }

  async savedPermanentsFor(user) {
    const out = [];
    for (const id of user.permanentIds) {
      const inbox = await this.getInbox(id);
      if (!inbox || inbox.kind !== 'permanent') continue;
      const unread = (inbox.messages || []).reduce((count, m) => count + (m.read ? 0 : 1), 0);
      out.push({
        id: inbox.id,
        email: inbox.email,
        createdAt: inbox.createdAt,
        lastSync: inbox.lastSync,
        messageCount: (inbox.messages || []).length,
        unread
      });
    }
    return out;
  }

  // ---------- Payments ($1 permanent email, UPI) ----------

  async createPayment(user, { email } = {}) {
    const inbox = email
      ? await this.getPermanentByEmail(email)
      : null;
    if (!inbox) throw new HttpError(404, 'No permanent inbox was found for that email address.', 'not_found');

    const id = uid('pay');
    const note = `Blip permanent ${inbox.email}`;
    const upiUri = `upi://pay?pa=${encodeURIComponent(PAYMENT.vpa)}&pn=${encodeURIComponent(PAYMENT.payerName)}&am=${PAYMENT.priceInr}&cu=${PAYMENT.currency}&tn=${encodeURIComponent(note.slice(0, 80))}`;
    const qrDataUrl = await QRCode.toDataURL(upiUri, { width: 220, margin: 1, color: { dark: '#173C33', light: '#FFFDF9' } });

    const payment = {
      id,
      owner: user.id,
      inboxId: inbox.id,
      email: inbox.email,
      amountUsd: PAYMENT.priceUsd,
      amountInr: PAYMENT.priceInr,
      currency: PAYMENT.currency,
      method: 'upi',
      status: 'pending',
      vpa: PAYMENT.vpa,
      payerName: PAYMENT.payerName,
      upiUri,
      qrDataUrl,
      note,
      createdAt: Date.now(),
      paidAt: null,
      approvedBy: null
    };
    await this.putJson(paymentKey(id), payment);
    return payment;
  }

  async getPayment(id) {
    return this.getJson(paymentKey(String(id || '')));
  }

  async listPayments(user, email = '') {
    const wanted = cleanEmail(email);
    const all = await this.kv.list({ prefix: 'payment:' });
    const out = [];
    for (const { name } of all.keys) {
      const payment = await this.getJson(name);
      if (!payment) continue;
      if (wanted && cleanEmail(payment.email) !== wanted) continue;
      if (!wanted && payment.owner && payment.owner !== user.id) continue;
      const { qrDataUrl, upiUri, ...summary } = payment;
      out.push(summary);
    }
    return out.sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
  }

  async approvePayment(id, adminToken = '') {
    const expected = process.env.BLIP_ADMIN_TOKEN || 'blip-admin';
    if (!adminToken || adminToken !== expected) {
      throw new HttpError(401, 'Admin approval requires the correct admin token.', 'unauthorized');
    }
    const payment = await this.getPayment(id);
    if (!payment) throw new HttpError(404, 'That payment was not found.', 'not_found');
    if (payment.status === 'paid') return payment;
    const updated = { ...payment, status: 'paid', paidAt: Date.now(), approvedBy: 'admin' };
    await this.putJson(paymentKey(payment.id), updated);
    return updated;
  }

  // ---------- Bootstrap ----------

  async bootstrap(request, url) {
    const user = await this.resolveUser(request, { create: true });
    const result = { uid: user.id, temp: null, tempError: null, permanent: null, permanentError: null, savedPermanents: [] };

    let tempInbox = await this.getTempInboxForUser(user);
    if (!tempInbox) {
      try {
        const created = await this.createTempInbox(user);
        const polled = await this.pollTemp(user);
        tempInbox = polled || created;
      } catch (error) {
        const pe = error instanceof ProviderError ? error : error instanceof HttpError ? error : null;
        result.tempError = {
          message: pe?.message || 'Could not create a Gmail inbox right now. Please try again.',
          code: pe?.code || 'error'
        };
        tempInbox = null;
      }
    } else {
      const now = Date.now();
      this.applyTempRetention(tempInbox, now);
      if (!tempInbox.expired) await this.syncGmail(tempInbox);
      await this.saveInbox(tempInbox);
    }
    result.temp = this.toView(tempInbox);

    const wanted = cleanEmail(url.searchParams.get('permanent') || '');
    if (wanted) {
      try {
        const inbox = await this.syncPermanentByEmail(wanted);
        result.permanent = this.toView(inbox);
      } catch (error) {
        result.permanentError = { message: error?.message || 'Could not open that permanent inbox.', code: error?.code || 'error' };
      }
    }

    result.savedPermanents = await this.savedPermanentsFor(user);
    return result;
  }
}

export { KEY as STORAGE_KEYS };
