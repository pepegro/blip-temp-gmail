// Supabase KV adapter: same get/put/delete/list interface as the other adapters, backed by the
// blip_kv table via PostgREST. Uses the service_role (secret) key when available.

class SupabaseKV {
  constructor(url, key) {
    this.base = String(url).replace(/\/+$/, '') + '/rest/v1/blip_kv';
    this.key = key;
    this.headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    };
  }

  async request(pathname, init = {}) {
    const response = await fetch(`${this.base}${pathname}`, { ...init, headers: { ...this.headers, ...(init.headers || {}) }, cache: 'no-store' });
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      throw new Error(`Supabase request failed (${response.status}): ${text.slice(0, 200)}`);
    }
    return text;
  }

  async get(key) {
    const query = `?key=eq.${encodeURIComponent(key)}&select=key,value,expiration`;
    const text = await this.request(query);
    let rows = [];
    try {
      rows = JSON.parse(text || '[]');
    } catch {
      rows = [];
    }
    const row = rows[0];
    if (!row) return null;
    if (row.expiration && Number(row.expiration) * 1000 <= Date.now()) {
      await this.delete(key);
      return null;
    }
    return row.value;
  }

  async put(key, value, options = {}) {
    // options.expiration is an absolute UNIX timestamp in SECONDS (the convention used by the
    // other adapters and by saveInbox). options.expirationTtl is a lifetime in seconds.
    const expiration = options.expiration
      ? Math.floor(Number(options.expiration))
      : options.expirationTtl
        ? Math.floor(Date.now() / 1000) + Number(options.expirationTtl)
        : null;
    await this.request('', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ key, value: String(value), expiration, updated_at: new Date().toISOString() }])
    });
  }

  async delete(key) {
    await this.request(`?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' });
  }

  async list({ prefix = '' } = {}) {
    const query = `?select=key&key=like.${encodeURIComponent(prefix + '*')}`;
    const text = await this.request(query);
    let rows = [];
    try {
      rows = JSON.parse(text || '[]');
    } catch {
      rows = [];
    }
    return { keys: rows.map((row) => ({ name: row.key })), list_complete: true };
  }
}

export function createSupabaseKV(url, key) {
  return new SupabaseKV(url, key);
}
