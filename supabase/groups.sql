-- Friend groups (Friends page > Groups). Safe to run more than once.
-- Each person has one row holding the groups they created and their replies to groups
-- they were invited to (accept or decline, likes, votes, extra ideas).
-- `peers` lists everyone who shares a group with them: only they can read the row.
create table if not exists public.group_docs (
  id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  peers uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.group_docs enable row level security;

drop policy if exists "see own or shared group docs" on public.group_docs;
create policy "see own or shared group docs" on public.group_docs for select to authenticated
  using (id = auth.uid() or auth.uid() = any (peers));
drop policy if exists "write own group doc" on public.group_docs;
create policy "write own group doc" on public.group_docs for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

grant select, insert, update, delete on public.group_docs to authenticated;
revoke all on public.group_docs from anon;
