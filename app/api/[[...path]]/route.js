import { getKV } from '../../../lib/server/kv.js';
import { createHandler } from '../../../lib/server/http.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function handle(request) {
  return createHandler(getKV())(request);
}

export async function GET(request) {
  return handle(request);
}

export async function POST(request) {
  return handle(request);
}

export async function OPTIONS(request) {
  return handle(request);
}
