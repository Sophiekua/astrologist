-- Astrologist Pro plan (£1.50 a month through Stripe).
-- Run once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run. Safe to run again.
-- Only the Stripe webhook (api/stripe-webhook.js, using the service-role key) writes this table.
-- Signed-in users can read their own row, which is how the site checks whether they are on Pro.
create table if not exists public.pro_members (
  user_id             uuid primary key references auth.users (id) on delete cascade,
  stripe_customer     text,
  stripe_subscription text,
  status              text not null default 'incomplete',
  current_period_end  timestamptz,
  updated_at          timestamptz not null default now()
);
alter table public.pro_members enable row level security;
drop policy if exists "read own plan" on public.pro_members;
create policy "read own plan" on public.pro_members for select to authenticated using (user_id = auth.uid());
-- No insert, update or delete policies: users cannot give themselves Pro.
revoke insert, update, delete on public.pro_members from anon, authenticated;
