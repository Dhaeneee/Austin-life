create table if not exists public.hq_melding (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  titel text not null check (char_length(titel) between 1 and 80),
  tekst text not null check (char_length(tekst) between 1 and 300),
  scherm text not null default 'vandaag' check (scherm ~ '^[a-z]{1,20}$'),
  verstuurd integer, created_at timestamptz not null default now());
alter table public.hq_melding enable row level security;
create policy eigen_lezen on public.hq_melding for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.hq_melding from anon, authenticated;
grant select on public.hq_melding to authenticated;
create or replace function public.tg_push_hq() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.push_event(jsonb_build_object('type', 'melding', 'user_id', new.user_id, 'id', new.id)); return new; end $$;
revoke all on function public.tg_push_hq() from public, anon, authenticated;
create trigger push_hq after insert on public.hq_melding for each row execute function public.tg_push_hq();
