-- Astrologist database setup for Supabase.
-- Run this once in your Supabase project: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- It is safe to run again: it only creates what is missing and replaces the functions and policies.

-- 1. Each user's private data: charts, saved readings and settings.
create table if not exists public.user_docs (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null,
  kind       text,
  cid        text,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists user_docs_kind on public.user_docs (user_id, kind);
create index if not exists user_docs_cid  on public.user_docs (user_id, cid);
alter table public.user_docs enable row level security;
drop policy if exists "own docs" on public.user_docs;
create policy "own docs" on public.user_docs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 2. Friend profiles: username, friend code and the people you have connected to.
create table if not exists public.profiles (
  id    uuid primary key references auth.users (id) on delete cascade,
  uname text not null check (uname ~ '^[a-z0-9_]{3,20}$'),
  code  text not null check (code ~ '^[0-9]{4}$'),
  conn  uuid[] not null default '{}',
  at    bigint
);
create unique index if not exists profiles_uname on public.profiles (lower(uname));
alter table public.profiles enable row level security;

-- 3. Primary personas: only readable by you and by mutual (accepted) friends.
create table if not exists public.personas (
  id    uuid primary key references public.profiles (id) on delete cascade,
  chart jsonb not null
);
alter table public.personas enable row level security;

-- Helper functions. They run with owner rights so policies can look at connections
-- without recursion, and they only ever return connection lists, never chart data.
create or replace function public.my_conn() returns uuid[]
  language sql stable security definer set search_path = public as
$$ select coalesce((select conn from public.profiles where id = auth.uid()), '{}'::uuid[]) $$;

create or replace function public.conn_of(p uuid) returns uuid[]
  language sql stable security definer set search_path = public as
$$ select coalesce((select conn from public.profiles where id = p and (p = auth.uid() or p = any (public.my_conn()))), '{}'::uuid[]) $$;

-- Usernames can never change once set.
create or replace function public.keep_username() returns trigger
  language plpgsql as
$$ begin
  if new.uname is distinct from old.uname then raise exception 'Usernames cannot be changed'; end if;
  return new;
end $$;
drop trigger if exists profiles_keep_username on public.profiles;
create trigger profiles_keep_username before update on public.profiles
  for each row execute function public.keep_username();

-- Profiles: you see your own, people you've sent a request to, and people who sent you one.
drop policy if exists "see related profiles" on public.profiles;
create policy "see related profiles" on public.profiles for select to authenticated
  using (id = auth.uid() or auth.uid() = any (conn) or id = any (public.my_conn()));
drop policy if exists "insert own profile" on public.profiles;
create policy "insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists "delete own profile" on public.profiles;
create policy "delete own profile" on public.profiles for delete to authenticated using (id = auth.uid());

-- Personas: yours, or a friend's when you have both connected to each other.
drop policy if exists "see own or mutual friends persona" on public.personas;
create policy "see own or mutual friends persona" on public.personas for select to authenticated
  using (id = auth.uid() or (id = any (public.my_conn()) and auth.uid() = any (public.conn_of(id))));
drop policy if exists "write own persona" on public.personas;
create policy "write own persona" on public.personas for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Look up a friend by exact username AND code. Returns only their id, nothing else.
create or replace function public.find_user(p_uname text, p_code text) returns uuid
  language sql stable security definer set search_path = public as
$$ select id from public.profiles where lower(uname) = lower(p_uname) and code = p_code and id <> auth.uid() limit 1 $$;

create or replace function public.username_taken(p_uname text) returns boolean
  language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where lower(uname) = lower(p_uname) and id <> auth.uid()) $$;

revoke all on function public.my_conn(), public.conn_of(uuid), public.find_user(text, text), public.username_taken(text) from public, anon;
grant execute on function public.my_conn(), public.conn_of(uuid), public.find_user(text, text), public.username_taken(text) to authenticated;

-- Table access for signed-in users. Newer Supabase projects don't grant this automatically,
-- which shows in the app as "permission denied for table user_docs". Row-level security above
-- still limits every user to their own rows (and friends' primary personas).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.user_docs, public.profiles, public.personas to authenticated;
revoke all on public.user_docs, public.profiles, public.personas from anon;

-- Friend groups live in supabase/groups.sql (run it after this file).
