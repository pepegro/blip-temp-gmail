import assert from 'node:assert/strict';
import { BlipService, TEMP_TTL_MS, errorToResponse, HttpError } from '../lib/server/core.js';
import { createHandler } from '../lib/server/http.js';

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('PASS', name); }
  catch (e) { fail++; console.log('FAIL', name, '-', e.message); }
}

class MemoryKV {
  constructor() { this.map = new Map(); }
  async get(key) { const e = this.map.get(key); if (!e) return null; if (e.expiration && e.expiration * 1000 <= Date.now()) { this.map.delete(key); return null; } return e.value; }
  async put(key, value, opts = {}) { const expiration = opts.expiration || (opts.expirationTtl ? Math.floor(Date.now() / 1000) + opts.expirationTtl : null); this.map.set(key, { value: String(value), expiration }); }
  async delete(key) { this.map.delete(key); }
  async list({ prefix = '' } = {}) { return { keys: [...this.map.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
  dump() { return Object.fromEntries([...this.map.entries()].map(([k, v]) => [k, v.value])); }
}

const realFetch = globalThis.fetch;
let mode = 'ok';
let gmailQueue = [];
let gmailList = [];
let gmailDetail = null;
let privateMessages = [];
let privateCreateCount = 0;
let fetchLog = [];

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  fetchLog.push({ url: u, method: init.method || 'GET' });
  if (u.includes('/api/generate-email')) {
    if (mode === 'ratelimit') return new Response(JSON.stringify({ message: 'Too many requests. Please try again shortly.' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
    const email = gmailQueue.shift() || 'fallbackbase+f9a8b@gmail.com';
    return new Response(JSON.stringify({ status: 'success', email }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.includes('/api/message-list')) {
    if (mode === 'messagelistfail') return new Response(JSON.stringify({ status: 'error', message: 'This request is temporarily unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    if (mode === 'ratelimit') return new Response(JSON.stringify({ message: 'Too many requests. Please try again shortly.' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
    const body = JSON.parse(init.body || '{}');
    const list = typeof gmailList === 'function' ? gmailList(body.email) : gmailList;
    return new Response(JSON.stringify({ status: 'success', messages: list, message_count: list.length, message_limit: 20 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.includes('/api/message/')) {
    if (mode === 'detailfail') return new Response(JSON.stringify({ message: 'gone' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify(gmailDetail || { id: 'remote-detail', from: 'Security <sec@example.test>', subject: 'Your code', date: 1700000000, content: '<p>Your verification code is <b>482913</b>.</p>', has_attachments: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.includes('/api/v3/email/new')) {
    privateCreateCount += 1;
    return new Response(JSON.stringify({ email: `perm${privateCreateCount}abcdef@ruutukf.com`, token: 'tok_' + privateCreateCount }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.includes('/api/v3/email/') && u.endsWith('/messages')) {
    return new Response(JSON.stringify(privateMessages), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
};

const H = (uid) => ({ 'Content-Type': 'application/json', 'X-Blip-User': uid });
const UID = 'user-test-0001';

await test('bootstrap creates a temp Gmail for a new user, alphanumeric plus-address, 24h expiry', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['newbase1+ab12c@gmail.com'];
  gmailList = [];
  const res = await svc.bootstrap(new Request('http://x/api/bootstrap', { headers: H(UID) }), new URL('http://x/api/bootstrap'));
  assert.equal(res.uid, UID);
  // Our own API issues the complete address: letters+numbers on both sides of the required Gmail "+".
  assert.match(res.temp.email, /^[a-z0-9]+\+[a-z0-9]+@gmail\.com$/);
  assert.match(res.temp.base, /^[a-z0-9]+$/);
  assert.match(res.temp.tag, /^[a-z0-9]+$/);
  assert.ok(res.temp.expiresAt > Date.now() + TEMP_TTL_MS - 10000 && res.temp.expiresAt <= Date.now() + TEMP_TTL_MS + 1000);
  assert.equal(res.temp.messages.length, 0);
  assert.equal(res.tempError, null);
  assert.equal(res.permanent, null);
});

await test('generate new temp replaces the complete address and deletes the old inbox', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['firstbase+aa111@gmail.com', 'secondbase+bb222@gmail.com'];
  gmailList = [];
  const user = await svc.resolveUser(new Request('http://x', { headers: H(UID) }));
  const first = await svc.createTempInbox(user);
  const second = await svc.createTempInbox(user);
  // Each "Generate new" is a COMPLETE new address from our own API — a fresh base AND a fresh tag.
  assert.match(first.email, /^[a-z0-9]+\+[a-z0-9]+@gmail\.com$/);
  assert.match(second.email, /^[a-z0-9]+\+[a-z0-9]+@gmail\.com$/);
  assert.notEqual(second.email, first.email, 'complete address changes');
  assert.notEqual(second.base, first.base, 'the base changes too, not only the part after the "+"');
  assert.equal((await svc.getInbox(first.id)), null, 'old inbox deleted');
  const stored = await svc.getTempInboxForUser(user);
  assert.equal(stored.email, second.email);
});

await test('poll brings in a new Gmail message with OTP extracted and unread; second poll is stable', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['mailbase+cc333@gmail.com'];
  gmailList = [];
  const user = await svc.resolveUser(new Request('http://x', { headers: H(UID) }));
  await svc.createTempInbox(user);
  await svc.pollTemp(user);
  const nowSec = Math.floor(Date.now() / 1000);
  gmailList = [{ id: 'rotating-1', from: 'Security <sec@example.test>', subject: 'Your verification code is 482913', timestamp: nowSec, time_ago: 'Just now' }];
  gmailDetail = { id: 'detail-1', from: 'Security <sec@example.test>', subject: 'Your verification code is 482913', date: nowSec, content: '<p>Your verification code is <b>482913</b>.</p>' };
  let inbox = await svc.pollTemp(user);
  assert.equal(inbox.messages.length, 1);
  assert.equal(inbox.messages[0].otp, '482913');
  assert.equal(inbox.messages[0].read, false);
  assert.equal(inbox.messages[0].detailLoaded, true);
  // Same message comes back with a rotated remote id and a different detail token: must not duplicate.
  gmailList = [{ id: 'rotating-2', from: 'Security <sec@example.test>', subject: 'Your verification code is 482913', timestamp: nowSec, time_ago: 'Just now' }];
  inbox = await svc.pollTemp(user);
  assert.equal(inbox.messages.length, 1);
  assert.equal(inbox.messages[0].id, inbox.messages[0].id);
  assert.equal(inbox.messages[0].remoteId, 'rotating-2');
  await svc.markTempRead(user, inbox.messages[0].id);
  inbox = await svc.getTempInboxForUser(user);
  assert.equal(inbox.messages[0].read, true);
});

await test('temp messages older than 24h are deleted automatically', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['ttlbase+dd444@gmail.com'];
  gmailList = [];
  const user = await svc.resolveUser(new Request('http://x', { headers: H(UID) }));
  const inbox = await svc.createTempInbox(user);
  const now = Date.now();
  inbox.messages.push(
    { id: 'old', from: 'Old', subject: 'Old code 111111', timestamp: now - TEMP_TTL_MS - 5000, receivedAt: now - TEMP_TTL_MS - 5000, read: false, otp: '111111', detailLoaded: true },
    { id: 'fresh', from: 'Fresh', subject: 'Fresh code 222222', timestamp: now - 1000, receivedAt: now - 1000, read: false, otp: '222222', detailLoaded: true }
  );
  await svc.saveInbox(inbox);
  const polled = await svc.pollTemp(user);
  assert.deepEqual(polled.messages.map((m) => m.id), ['fresh']);
  const view = svc.toView(polled);
  assert.equal(view.messages.length, 1);
  assert.equal(view.messages[0].otp, '222222');
});

await test('expired temp inbox is marked expired and all messages are purged', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['expbase+ee555@gmail.com'];
  gmailList = [];
  const user = await svc.resolveUser(new Request('http://x', { headers: H(UID) }));
  const inbox = await svc.createTempInbox(user);
  inbox.messages.push({ id: 'm1', from: 'A', subject: 'Code 999999', timestamp: Date.now() - 1000, receivedAt: Date.now() - 1000, read: false, otp: '999999', detailLoaded: true });
  inbox.expiresAt = Date.now() - 1000;
  await svc.saveInbox(inbox);
  const before = fetchLog.length;
  const polled = await svc.pollTemp(user);
  assert.equal(polled.expired, true);
  assert.equal(polled.messages.length, 0);
  assert.equal(fetchLog.length, before, 'no provider call once expired');
  const view = svc.toView(polled);
  assert.equal(view.expired, true);
  assert.equal(view.messages.length, 0);
});

await test('provider rate limit is mapped to HTTP 429 with a readable error', async () => {
  const kv = new MemoryKV();
  const worker = createHandler(kv);
  mode = 'ratelimit';
  let res;
  try {
    res = await worker(new Request('http://x/api/temp/generate', { method: 'POST', headers: H(UID) }));
  } finally {
    mode = 'ok';
  }
  assert.equal(res.status, 429);
  const data = await res.json();
  assert.equal(data.error.code, 'rate_limit');
  assert.match(data.error.message, /rate-limiting/);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
});

await test('self-generated address is verified; on provider failure it falls back cleanly and replaces the old inbox', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['goodbase+ff666@gmail.com'];
  gmailList = [];
  const user = await svc.resolveUser(new Request('http://x', { headers: H(UID) }));
  // First generation uses our own self-generated address (the mail service can read it).
  const first = await svc.createTempInbox(user);
  assert.match(first.email, /^[a-z0-9]+\+[a-z0-9]+@gmail\.com$/);
  // Make the mail service fail so self-generated addresses cannot be verified -> falls back to the provider generator.
  mode = 'messagelistfail';
  let second;
  try {
    second = await svc.createTempInbox(user);
  } finally {
    mode = 'ok';
  }
  // The fallback used the Gmail provider's generator (the queued address), a complete valid address.
  assert.equal(second.email, 'goodbase+ff666@gmail.com');
  assert.match(second.base, /^[a-z0-9]+$/);
  // Old inbox is replaced cleanly; nothing dangles.
  assert.equal((await svc.getInbox(first.id)), null, 'old inbox deleted');
  const stored = await svc.getTempInboxForUser(user);
  assert.equal(stored.email, 'goodbase+ff666@gmail.com');
});

await test('permanent email: generate, lookup by address, individual inbox, messages kept beyond 24h', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  privateMessages = [];
  gmailQueue = ['permmail+perm1@gmail.com'];
  gmailList = [];
  gmailDetail = null;
  const user = await svc.resolveUser(new Request('http://x', { headers: H(UID) }));
  const inbox = await svc.createPermanent(user);
  assert.equal(inbox.kind, 'permanent');
  assert.equal(inbox.email, 'permmail+perm1@gmail.com');
  assert.equal(inbox.expiresAt, null);
  assert.equal(inbox.priceUsd, 1);
  assert.match(inbox.name, /^[a-z0-9]+$/);
  assert.equal(inbox.messages.length, 0);
  // Another visitor (different user id) searches by the permanent address.
  const otherUser = await svc.resolveUser(new Request('http://x', { headers: H('other-user-9999') }));
  const nowSec = Math.floor(Date.now() / 1000);
  gmailList = [{ id: 'gm_1', from: 'Security Team <sec@example.test>', subject: 'Your verification code is 775522', timestamp: nowSec, time_ago: 'Just now' }];
  gmailDetail = { id: 'detail_1', from: 'Security Team <sec@example.test>', subject: 'Your verification code is 775522', date: nowSec, content: '<p>Your verification code is <b>775522</b>.</p>' };
  const found = await svc.syncPermanentByEmail('PERMMAIL+PERM1@GMAIL.COM');
  assert.equal(found.id, inbox.id);
  assert.equal(found.messages.length, 1);
  assert.equal(found.messages[0].otp, '775522');
  assert.equal(found.messages[0].read, false);
  // Move the message timestamp 3 days back, poll with empty provider response -> still kept (no 24h deletion for permanent).
  gmailList = [];
  const stored = await svc.getInbox(inbox.id);
  stored.messages[0].receivedAt = Date.now() - 3 * TEMP_TTL_MS;
  stored.messages[0].timestamp = Date.now() - 3 * TEMP_TTL_MS;
  await svc.saveInbox(stored);
  const polled = await svc.syncPermanentByEmail(inbox.email);
  assert.equal(polled.messages.length, 1);
  assert.equal(polled.messages[0].otp, '775522');
  const saved = await svc.savedPermanentsFor(user);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].email, inbox.email);
  // The other user's saved list does not include someone else's generated inbox.
  const otherSaved = await svc.savedPermanentsFor(otherUser);
  assert.equal(otherSaved.length, 0);
});

await test('permanent search unknown address returns HTTP 404 with helpful message', async () => {
  const kv = new MemoryKV();
  const worker = createHandler(kv);
  const res = await worker(new Request('http://x/api/permanent?email=nobody%40example.com', { headers: H(UID) }));
  assert.equal(res.status, 404);
  const data = await res.json();
  assert.match(data.error.message, /No permanent inbox/);
  const bad = await worker(new Request('http://x/api/permanent?email=not-an-email', { headers: H(UID) }));
  assert.equal(bad.status, 400);
});

await test('temp inboxes are per-user: another uid cannot read or overwrite someone else\'s temp inbox', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['userone+aa111@gmail.com', 'usertwo+bb222@gmail.com'];
  gmailList = [];
  const userA = await svc.resolveUser(new Request('http://x', { headers: H('user-aaaa-1111') }));
  const userB = await svc.resolveUser(new Request('http://x', { headers: H('user-bbbb-2222') }));
  const inboxA = await svc.createTempInbox(userA);
  const inboxB = await svc.createTempInbox(userB);
  assert.notEqual(inboxA.id, inboxB.id);
  // Each visitor gets their own complete, unique self-generated address.
  assert.match(inboxA.email, /^[a-z0-9]+\+[a-z0-9]+@gmail\.com$/);
  assert.match(inboxB.email, /^[a-z0-9]+\+[a-z0-9]+@gmail\.com$/);
  assert.notEqual(inboxA.email, inboxB.email);
  // B generating new mail must not remove A's inbox.
  const aId = inboxA.id;
  gmailQueue = ['usertwo+cc333@gmail.com'];
  await svc.createTempInbox(userB);
  assert.equal((await svc.getTempInboxForUser(userA)).id, aId);
});

await test('gmail detail failure keeps the message with a helpful error and retry works', async () => {
  const kv = new MemoryKV();
  const svc = new BlipService(kv);
  gmailQueue = ['detailbase+gg777@gmail.com'];
  gmailList = [];
  const user = await svc.resolveUser(new Request('http://x', { headers: H(UID) }));
  await svc.createTempInbox(user);
  await svc.pollTemp(user);
  const nowSec = Math.floor(Date.now() / 1000);
  gmailList = [{ id: 'r1', from: 'Bank <bank@example.test>', subject: 'Your code', timestamp: nowSec }];
  gmailDetail = null; // use the default detail content (code 482913) for this test
  mode = 'detailfail';
  let inbox = await svc.pollTemp(user);
  mode = 'ok';
  assert.equal(inbox.messages.length, 1);
  assert.equal(inbox.messages[0].detailLoaded, false);
  assert.match(inbox.messages[0].detailError, /gone|older than 24 hours|no longer available/i);
  // Opening the message loads the detail and extracts the code.
  inbox = await svc.loadTempDetail(user, inbox.messages[0].id);
  assert.equal(inbox.messages[0].detailLoaded, true);
  assert.equal(inbox.messages[0].otp, '482913');
});

await test('CORS preflight and health work', async () => {
  const kv = new MemoryKV();
  const worker = createHandler(kv);
  const pre = await worker(new Request('http://x/api/temp/generate', { method: 'OPTIONS' }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Headers'), 'Content-Type, X-Blip-User');
  const health = await worker(new Request('http://x/health'));
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
});

await test('missing storage binding yields a clear 500 config error', async () => {
  const res = errorToResponse(new HttpError(500, 'Inbox storage is not configured.', 'config'));
  assert.equal(res.status, 500);
  const data = await res.json();
  assert.equal(data.error.code, 'config');
});

globalThis.fetch = realFetch;
console.log(`RESULT pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
