-- Blip — Supabase schema (paste into the SQL Editor of your new Supabase project and Run).
-- The Blip API stores its inbox KV document in the blip_kv table.

create table if not exists public.blip_kv (
  key text primary key,
  value text not null,
  expiration bigint,
  updated_at timestamptz not null default now()
);

alter table public.blip_kv enable row level security;

-- The server uses the service_role key (bypasses RLS). These policies let the publishable key
-- read/write the store too, which keeps things simple for a small app; tighten them if you like.
drop policy if exists "blip_kv anon select" on public.blip_kv;
drop policy if exists "blip_kv anon insert" on public.blip_kv;
drop policy if exists "blip_kv anon update" on public.blip_kv;
drop policy if exists "blip_kv anon delete" on public.blip_kv;

create policy "blip_kv anon select" on public.blip_kv for select using (true);
create policy "blip_kv anon insert" on public.blip_kv for insert with check (true);
create policy "blip_kv anon update" on public.blip_kv for update using (true) with check (true);
create policy "blip_kv anon delete" on public.blip_kv for delete using (true);

create index if not exists blip_kv_expiration_idx on public.blip_kv (expiration);
