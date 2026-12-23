-- Austin HQ als eigen app (map hq/): opslag per document, sleutel van app.bin en korte meldingen. Alles enkel voor de eigenaar.
create table if not exists public.hq_docs (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  pad text not null check (pad ~ '^[^/]+(/[^/]+)+$' and char_length(pad) <= 300),
  data jsonb not null, updated_at timestamptz not null default now(), primary key (user_id, pad));
alter table public.hq_docs enable row level security;
create policy eigen on public.hq_docs for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.hq_docs from anon;
create table if not exists public.hq_sleutel (user_id uuid primary key references public.profiles(id) on delete cascade, sleutel text not null);
alter table public.hq_sleutel enable row level security;
create policy eigen_lezen on public.hq_sleutel for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.hq_sleutel from anon, authenticated;
grant select on public.hq_sleutel to authenticated;
