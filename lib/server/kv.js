// Storage adapter for the Blip API.
// Priority:
//   1. Upstash Redis / Vercel KV REST env vars (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN,
//      or KV_REST_API_URL + KV_REST_API_TOKEN).
//   2. GitHub-backed JSON store (GITHUB_DATA_TOKEN + GITHUB_DATA_REPO) for a durable free store on
//      serverless hosts such as Vercel.
//   3. Local JSON file (.data/kv.json in development, /tmp on Vercel as a last resort).

import fs from 'node:fs';
import path from 'node:path';
import { createSupabaseKV } from './supabase-kv.js';

const LOCAL_FILE = process.env.BLIP_DATA_FILE || path.join(process.cwd(), '.data', 'kv.json');

class FileKV {
  constructor(file) {
    this.file = file;
  }

  readAll() {
    try {
      if (!fs.existsSync(this.file)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  writeAll(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  async get(key) {
    const data = this.readAll();
    const entry = data[key];
    if (!entry) return null;
    if (entry.expiration && entry.expiration * 1000 <= Date.now()) {
      delete data[key];
      this.writeAll(data);
      return null;
    }
    return entry.value;
  }

  async put(key, value, options = {}) {
    const data = this.readAll();
    const expiration = options.expiration || (options.expirationTtl ? Math.floor(Date.now() / 1000) + Number(options.expirationTtl) : null);
    data[key] = { value: String(value), expiration };
    this.writeAll(data);
  }

  async delete(key) {
    const data = this.readAll();
    if (!(key in data)) return;
    delete data[key];
    this.writeAll(data);
  }

  async list({ prefix = '' } = {}) {
    const data = this.readAll();
    return {
      keys: Object.keys(data).filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true
    };
  }
}

class RestKV {
  constructor(url, token) {
    this.url = String(url).replace(/\/+$/, '');
    this.token = token;
  }

  async command(args) {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store'
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok || (data && data.error)) {
      throw new Error(`Inbox storage request failed (${response.status}).`);
    }
    return data ? data.result : null;
  }

  async get(key) {
    const result = await this.command(['GET', key]);
    return result == null ? null : String(result);
  }

  async put(key, value, options = {}) {
    const args = ['SET', key, String(value)];
    if (options.expiration) {
      const seconds = Math.floor(Number(options.expiration) - Date.now() / 1000);
      if (seconds > 0) args.push('EX', String(seconds));
    } else if (options.expirationTtl) {
      args.push('EX', String(Math.max(1, Math.floor(Number(options.expirationTtl)))));
    }
    await this.command(args);
  }

  async delete(key) {
    await this.command(['DEL', key]);
  }

  async list({ prefix = '' } = {}) {
    const result = await this.command(['KEYS', `${prefix}*`]);
    return {
      keys: (Array.isArray(result) ? result : []).map((name) => ({ name })),
      list_complete: true
    };
  }
}

// A tiny KV layer persisted as one JSON file in a private GitHub repository using the Contents API.
// This keeps Vercel's serverless functions durable without any extra service; writes are serialized
// per warm instance and retried on sha conflicts.
class GithubKV {
  constructor(token, repo, file = 'kv.json') {
    this.token = token;
    this.repo = repo;
    this.file = file;
    this.base = `https://api.github.com/repos/${repo}/contents/${encodeURIComponent(file)}`;
    this.headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'blip-web'
    };
    this.chain = Promise.resolve();
  }

  async readDoc() {
    const response = await fetch(`${this.base}?t=${Date.now()}`, { headers: this.headers, cache: 'no-store' });
    if (response.status === 404) return { data: {}, sha: null };
    if (!response.ok) throw new Error(`Inbox storage read failed (${response.status}).`);
    const payload = await response.json();
    const text = Buffer.from(String(payload.content || '').replace(/\n/g, ''), 'base64').toString('utf8');
    let data = {};
    try {
      const parsed = JSON.parse(text || '{}');
      if (parsed && typeof parsed === 'object') data = parsed;
    } catch {
      data = {};
    }
    return { data, sha: payload.sha };
  }

  async writeDoc(data, sha, message) {
    const body = {
      message,
      content: Buffer.from(JSON.stringify(data), 'utf8').toString('base64')
    };
    if (sha) body.sha = sha;
    const response = await fetch(this.base, {
      method: 'PUT',
      headers: { ...this.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (response.ok) return;
    const text = await response.text().catch(() => '');
    const error = new Error(`Inbox storage write failed (${response.status}).`);
    error.status = response.status;
    error.body = text;
    throw error;
  }

  // Serialize read-modify-write cycles and retry when another instance wrote in between.
  mutate(task, message = 'blip: update inbox data') {
    const run = async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const { data, sha } = await this.readDoc();
        const outcome = task(data);
        if (outcome === false) return;
        try {
          await this.writeDoc(data, sha, message);
          return;
        } catch (error) {
          if (error.status === 409 || error.status === 422 || error.status === 404) continue;
          throw error;
        }
      }
      throw new Error('Inbox storage is busy. Please try again.');
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return next;
  }

  async get(key) {
    const { data } = await this.readDoc();
    const entry = data[key];
    if (!entry) return null;
    if (entry.expiration && entry.expiration * 1000 <= Date.now()) {
      await this.delete(key);
      return null;
    }
    return entry.value;
  }

  async put(key, value, options = {}) {
    const expiration = options.expiration || (options.expirationTtl ? Math.floor(Date.now() / 1000) + Number(options.expirationTtl) : null);
    await this.mutate((data) => {
      data[key] = { value: String(value), expiration };
    }, `blip: write ${key}`);
  }

  async delete(key) {
    await this.mutate((data) => {
      if (!(key in data)) return false;
      delete data[key];
      return true;
    }, `blip: delete ${key}`);
  }

  async list({ prefix = '' } = {}) {
    const { data } = await this.readDoc();
    return {
      keys: Object.keys(data).filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true
    };
  }
}

let cached = null;
let cachedKey = '';

export function getStorageMode() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  if (url && token) return 'upstash';
  if (supabaseConfig()) return 'supabase';
  if (process.env.GITHUB_DATA_TOKEN && process.env.GITHUB_DATA_REPO) return 'github';
  return 'file';
}

function supabaseConfig() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '';
  if (!url || !key) return null;
  try {
    new URL(url);
  } catch {
    return null;
  }
  return { url, key };
}

function githubConfig() {
  const token = process.env.GITHUB_DATA_TOKEN || '';
  const repo = process.env.GITHUB_DATA_REPO || '';
  return token && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? { token, repo } : null;
}

export function getKV() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  if (url && token) {
    const key = `rest:${url}`;
    if (!cached || cachedKey !== key) {
      cached = new RestKV(url, token);
      cachedKey = key;
    }
    return cached;
  }

  const sb = supabaseConfig();
  if (sb) {
    const key = `supabase:${sb.url}`;
    if (!cached || cachedKey !== key) {
      cached = createSupabaseKV(sb.url, sb.key);
      cachedKey = key;
    }
    return cached;
  }

  const gh = githubConfig();
  if (gh) {
    const key = `github:${gh.repo}`;
    if (!cached || cachedKey !== key) {
      cached = new GithubKV(gh.token, gh.repo);
      cachedKey = key;
    }
    return cached;
  }

  // On Vercel without a durable store the filesystem is read-only except /tmp. /tmp works for the
  // lifetime of a warm function so the UI stays usable, but connect a store for durable data.
  const file = process.env.VERCEL ? path.join('/tmp', 'blip-kv.json') : LOCAL_FILE;
  if (!cached || cachedKey !== file) {
    cached = new FileKV(file);
    cachedKey = file;
  }
  return cached;
}
