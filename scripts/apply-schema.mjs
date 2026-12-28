// Apply supabase/schema.sql to the Blip Supabase project.
// Usage: node scripts/apply-schema.mjs   (reads DATABASE_URL or BLIP_DATABASE_URL)
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const url = process.env.DATABASE_URL || process.env.BLIP_DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL first, e.g. postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres');
  process.exit(1);
}
const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'schema.sql'), 'utf8');
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query(sql);
const tables = await client.query("select table_name from information_schema.tables where table_schema = 'public' and table_name like 'blip%'");
console.log('blip tables:', tables.rows.map((r) => r.table_name).join(', ') || '(none)');
await client.end();
console.log('schema applied');
