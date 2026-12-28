// HTTP routing for the Blip API (Next.js route handler / serverless friendly).

import { BlipService, HttpError, errorToResponse } from './core.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Blip-User',
  'Access-Control-Max-Age': '86400'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function withCors(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return {};
  try {
    const data = await request.json();
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

async function route(service, request, url) {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  if (method === 'GET' && (path === '/health' || path === '/api/health')) {
    return json({ ok: true, service: 'blip-api', time: Date.now() });
  }

  if (method === 'GET' && path === '/api/bootstrap') {
    return json(await service.bootstrap(request, url));
  }

  // ---------- temporary Gmail inbox (Emailnator) ----------
  if (method === 'POST' && path === '/api/temp/generate') {
    const user = await service.resolveUser(request);
    const inbox = await service.createTempInbox(user);
    const polled = await service.pollTemp(user);
    return json({ uid: user.id, inbox: service.toView(polled || inbox) });
  }

  if (method === 'GET' && path === '/api/temp') {
    const user = await service.resolveUser(request);
    const inbox = await service.pollTemp(user);
    return json({ uid: user.id, inbox: service.toView(inbox) });
  }

  if (method === 'POST' && path === '/api/temp/poll') {
    const user = await service.resolveUser(request);
    const inbox = await service.pollTemp(user);
    return json({ uid: user.id, inbox: service.toView(inbox) });
  }

  if (method === 'POST' && path === '/api/temp/message') {
    const user = await service.resolveUser(request);
    const body = await readBody(request);
    const inbox = await service.loadTempDetail(user, String(body.messageId || ''));
    return json({ uid: user.id, inbox: service.toView(inbox) });
  }

  if (method === 'POST' && path === '/api/temp/read') {
    const user = await service.resolveUser(request);
    const body = await readBody(request);
    const inbox = await service.markTempRead(user, String(body.messageId || ''));
    return json({ uid: user.id, inbox: service.toView(inbox) });
  }

  // ---------- permanent inbox (kept in our storage, never auto-deleted) ----------
  if (method === 'POST' && path === '/api/permanent/generate') {
    const user = await service.resolveUser(request);
    const inbox = await service.createPermanent(user);
    let payment = null;
    try {
      payment = await service.createPayment(user, { email: inbox.email });
    } catch {
      // Payment is best-effort; the inbox still exists.
    }
    return json({
      uid: user.id,
      inbox: service.toView(inbox),
      payment,
      savedPermanents: await service.savedPermanentsFor(user)
    });
  }

  if (method === 'GET' && path === '/api/permanent') {
    const email = url.searchParams.get('email') || '';
    const inbox = await service.syncPermanentByEmail(email);
    return json({ inbox: service.toView(inbox) });
  }

  if (method === 'POST' && path === '/api/permanent/poll') {
    const body = await readBody(request);
    const inbox = await service.syncPermanentByEmail(String(body.email || ''));
    return json({ inbox: service.toView(inbox) });
  }

  if (method === 'POST' && path === '/api/permanent/read') {
    const body = await readBody(request);
    const inbox = await service.markPermanentRead(String(body.email || ''), String(body.messageId || ''));
    return json({ inbox: service.toView(inbox) });
  }

  // ---------- payments ($1 permanent email, UPI QR + manual approval) ----------
  if (method === 'POST' && path === '/api/payments/create') {
    const user = await service.resolveUser(request);
    const body = await readBody(request);
    const payment = await service.createPayment(user, { email: String(body.email || '') });
    return json({ payment });
  }

  if (method === 'GET' && path === '/api/payments') {
    const user = await service.resolveUser(request);
    const payments = await service.listPayments(user, url.searchParams.get('email') || '');
    return json({ payments });
  }

  if (method === 'POST' && path === '/api/admin/payments/approve') {
    const body = await readBody(request);
    const token = request.headers.get('X-Blip-Admin') || String(body.adminToken || '');
    const payment = await service.approvePayment(String(body.id || ''), token);
    return json({ payment });
  }

  throw new HttpError(404, 'Not found.', 'not_found');
}

export function createHandler(kv) {
  return async function handle(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    try {
      const service = new BlipService(kv);
      const response = await route(service, request, new URL(request.url));
      return withCors(response);
    } catch (error) {
      return withCors(errorToResponse(error));
    }
  };
}
