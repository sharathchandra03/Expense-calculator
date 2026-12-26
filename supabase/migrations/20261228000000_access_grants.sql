-- PennyFlow: access grants by email.
--
-- A billing administrator gives an email address a plan (Plus or Pro) for 7, 14,
-- 30 days or with no expiry. The person does not need an account yet. The
-- access starts the moment they sign in with that email (verified by Google),
-- so the duration counts from first use, not from the day it was granted.
--
-- Each claimed grant becomes its own manual subscription row
-- (provider_subscription_id = 'grant:<id>'), so it never touches a paid
-- Razorpay subscription and the highest active plan simply wins.

create table if not exists public.billing_access_grants (
  id            uuid primary key default gen_random_uuid(),
  email         text not null check (email = lower(email) and position('@' in email) > 1),
  plan_code     text not null check (plan_code in ('plus', 'pro')),
  duration_days integer check (duration_days is null or duration_days between 1 and 3650),
  reason        text not null check (length(trim(reason)) >= 3),
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  claimed_by    uuid references auth.users(id) on delete set null,
  claimed_at    timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz
);

create index if not exists billing_access_grants_pending_idx
  on public.billing_access_grants (email)
  where claimed_at is null and revoked_at is null;
create index if not exists billing_access_grants_created_idx
  on public.billing_access_grants (created_at desc);

alter table public.billing_access_grants enable row level security;
revoke all on public.billing_access_grants from anon, authenticated;

-- Turns every waiting grant for this signed-in, verified user into access.
create or replace function public.billing_claim_access_grants(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_confirmed timestamptz;
  g record;
  v_ends timestamptz;
  v_count integer := 0;
begin
  select lower(u.email), coalesce(u.email_confirmed_at, u.confirmed_at)
    into v_email, v_confirmed
  from auth.users u where u.id = p_user_id;
  if v_email is null or v_confirmed is null then return 0; end if;

  for g in
    select * from public.billing_access_grants
    where email = v_email and claimed_at is null and revoked_at is null
    order by created_at
    for update
  loop
    v_ends := case when g.duration_days is null then null else now() + make_interval(days => g.duration_days) end;
    update public.billing_access_grants
      set claimed_by = p_user_id, claimed_at = now(), expires_at = v_ends
      where id = g.id;
    insert into public.billing_subscriptions (
      user_id, provider, provider_subscription_id, plan_code, billing_period, status,
      current_period_starts_at, current_period_ends_at, cancel_at_period_end, metadata
    ) values (
      p_user_id, 'manual', 'grant:' || g.id::text, g.plan_code, null, 'active',
      now(), v_ends, false,
      jsonb_build_object('reason', g.reason, 'complimentary', true, 'grantId', g.id)
    )
    on conflict (provider, provider_subscription_id) do nothing;
    insert into public.billing_audit_log (actor_user_id, subject_user_id, action, detail)
    values (g.created_by, p_user_id, 'access_grant_claimed',
      jsonb_build_object('grantId', g.id, 'planCode', g.plan_code, 'days', g.duration_days, 'expiresAt', v_ends));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.billing_claim_access_grants(uuid) from public, anon, authenticated;
grant execute on function public.billing_claim_access_grants(uuid) to service_role;

-- Creates a grant. If the person already has an account it is claimed at once.
create or replace function public.billing_create_access_grant(
  p_actor uuid,
  p_email text,
  p_plan text,
  p_days integer,
  p_reason text
)
returns table (grant_id uuid, claimed boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_email text := lower(trim(p_email));
  v_user uuid;
  v_claimed boolean := false;
begin
  if p_plan not in ('plus', 'pro') then
    raise exception 'invalid plan' using errcode = '22023';
  end if;
  insert into public.billing_access_grants (email, plan_code, duration_days, reason, created_by)
  values (v_email, p_plan, p_days, trim(p_reason), p_actor)
  returning id into v_id;

  insert into public.billing_audit_log (actor_user_id, subject_user_id, action, detail)
  values (p_actor, null, 'access_grant_created',
    jsonb_build_object('grantId', v_id, 'email', v_email, 'planCode', p_plan, 'days', p_days, 'reason', trim(p_reason)));

  select u.id into v_user from auth.users u where lower(u.email) = v_email limit 1;
  if v_user is not null then
    perform public.billing_claim_access_grants(v_user);
    select (g.claimed_at is not null) into v_claimed from public.billing_access_grants g where g.id = v_id;
  end if;
  return query select v_id, coalesce(v_claimed, false);
end;
$$;
revoke all on function public.billing_create_access_grant(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.billing_create_access_grant(uuid, text, text, integer, text) to service_role;

-- Cancels a grant. If it was already claimed, the access ends immediately.
create or replace function public.billing_revoke_access_grant(p_actor uuid, p_grant_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g public.billing_access_grants;
begin
  select * into g from public.billing_access_grants where id = p_grant_id for update;
  if not found then
    raise exception 'grant not found' using errcode = 'P0002';
  end if;
  if g.revoked_at is not null then return; end if;
  update public.billing_access_grants set revoked_at = now() where id = p_grant_id;
  update public.billing_subscriptions
    set status = 'expired', ended_at = now(), current_period_ends_at = now(), updated_at = now()
    where provider = 'manual' and provider_subscription_id = 'grant:' || p_grant_id::text;
  insert into public.billing_audit_log (actor_user_id, subject_user_id, action, detail)
  values (p_actor, g.claimed_by, 'access_grant_revoked',
    jsonb_build_object('grantId', p_grant_id, 'email', g.email, 'reason', p_reason));
end;
$$;
revoke all on function public.billing_revoke_access_grant(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.billing_revoke_access_grant(uuid, uuid, text) to service_role;
