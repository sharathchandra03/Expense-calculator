-- PennyFlow: Free / Plus / Pro plans and complimentary creator access.
--
-- 1. billing_subscriptions.plan_code accepts 'pro'.
-- 2. billing_user_has_feature knows which plan unlocks which feature.
--    Plus: advanced analytics, insights, exports. Pro: everything in Plus and
--    bank import. cloud_sync and automation_rules are available on every plan
--    (the rule count is limited in the app by plan).
-- 3. A trial cannot start while any paid plan is active.
-- 4. billing_grant_creator_access(email) gives one account Pro with no expiry
--    and billing-admin rights. Run it once from the Supabase SQL editor.

alter table public.billing_subscriptions
  drop constraint if exists billing_subscriptions_plan_code_check;
alter table public.billing_subscriptions
  add constraint billing_subscriptions_plan_code_check
  check (plan_code in ('free', 'plus', 'pro'));

-- Plan rank used by the feature check: 0 none, 1 plus, 2 pro.
create or replace function public.billing_user_plan_rank(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(max(case s.plan_code when 'pro' then 2 when 'plus' then 1 else 0 end), 0)
  from public.billing_subscriptions s
  where s.user_id = p_user_id
    and (
      (s.status = 'trialing' and coalesce(s.trial_ends_at, s.current_period_ends_at) > now())
      or (s.status = 'active' and (s.current_period_ends_at is null or s.current_period_ends_at > now()))
      or (s.status = 'past_due' and s.grace_period_ends_at > now())
      or (s.status in ('cancelled', 'completed') and s.current_period_ends_at > now())
    );
$$;
revoke all on function public.billing_user_plan_rank(uuid) from public, anon, authenticated;
grant execute on function public.billing_user_plan_rank(uuid) to service_role;

create or replace function public.billing_user_has_feature(p_user_id uuid, p_feature_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_override boolean;
  v_rank integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and auth.uid() is distinct from p_user_id then
    return false;
  end if;
  if not public.billing_enforcement_enabled() then return true; end if;
  -- An active admin deny always wins.
  if exists (
    select 1 from public.admin_entitlement_overrides o
    where o.user_id = p_user_id
      and o.feature_key = p_feature_key
      and o.allowed = false
      and o.revoked_at is null
      and o.starts_at <= now()
      and (o.ends_at is null or o.ends_at > now())
  ) then
    return false;
  end if;
  select o.allowed into v_override
  from public.admin_entitlement_overrides o
  where o.user_id = p_user_id
    and o.feature_key = p_feature_key
    and o.allowed = true
    and o.revoked_at is null
    and o.starts_at <= now()
    and (o.ends_at is null or o.ends_at > now())
  order by o.created_at desc
  limit 1;
  if found then return v_override; end if;
  if p_feature_key in ('core_tracking', 'basic_analytics', 'cloud_sync', 'automation_rules') then return true; end if;
  v_rank := public.billing_user_plan_rank(p_user_id);
  if p_feature_key in ('advanced_analytics', 'advanced_insights', 'advanced_export') then return v_rank >= 1; end if;
  if p_feature_key in ('bank_sync', 'bank_sync_runs') then return v_rank >= 2; end if;
  return false;
end;
$$;
revoke all on function public.billing_user_has_feature(uuid, text) from public, anon;
grant execute on function public.billing_user_has_feature(uuid, text) to authenticated, service_role;

-- A self-serve trial is only for people with no paid plan right now.
create or replace function public.start_billing_trial(
  p_user_id uuid,
  p_email text,
  p_days integer default 14
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_days < 1 or p_days > 30 then
    raise exception 'invalid trial length' using errcode = '22023';
  end if;
  insert into public.billing_customers (user_id, email)
  values (p_user_id, p_email)
  on conflict (user_id) do update set
    email = excluded.email,
    updated_at = now();
  perform 1 from public.billing_customers where user_id = p_user_id for update;
  if (select trial_started_at is not null from public.billing_customers where user_id = p_user_id) then
    raise exception 'trial already used' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.billing_subscriptions s
    where s.user_id = p_user_id and s.plan_code in ('plus', 'pro')
      and s.status in ('trialing', 'active', 'past_due')
  ) then
    raise exception 'paid access already exists' using errcode = 'P0001';
  end if;
  update public.billing_customers set trial_started_at = now(), updated_at = now()
  where user_id = p_user_id;
  insert into public.billing_subscriptions (
    user_id, provider, provider_subscription_id, plan_code, billing_period,
    status, trial_starts_at, trial_ends_at, current_period_starts_at,
    current_period_ends_at, metadata
  ) values (
    p_user_id, 'internal_trial', 'trial:' || p_user_id::text, 'plus', null,
    'trialing', now(), now() + make_interval(days => p_days), now(),
    now() + make_interval(days => p_days), jsonb_build_object('source', 'self_serve_trial')
  ) returning id into v_id;
  insert into public.billing_audit_log (actor_user_id, subject_user_id, action, detail)
  values (p_user_id, p_user_id, 'trial_started', jsonb_build_object('days', p_days));
  return v_id;
end;
$$;
revoke all on function public.start_billing_trial(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.start_billing_trial(uuid, text, integer) to service_role;

-- Creator / complimentary access. The user must have signed in once so that the
-- auth.users row exists. Safe to run again: it updates the same grant.
create or replace function public.billing_grant_creator_access(p_email text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_user is null then
    raise exception 'No account with this email. Sign in to PennyFlow once with it first.' using errcode = 'P0002';
  end if;

  insert into public.billing_customers (user_id, email)
  values (v_user, lower(trim(p_email)))
  on conflict (user_id) do update set email = excluded.email, updated_at = now();

  insert into public.billing_admins (user_id, role)
  values (v_user, 'billing_admin')
  on conflict (user_id) do update set role = 'billing_admin';

  insert into public.billing_subscriptions (
    user_id, provider, provider_subscription_id, plan_code, billing_period, status,
    current_period_starts_at, current_period_ends_at, cancel_at_period_end, metadata
  ) values (
    v_user, 'manual', 'manual:' || v_user::text, 'pro', null, 'active',
    now(), null, false, jsonb_build_object('reason', 'Creator account', 'complimentary', true, 'creator', true)
  )
  on conflict (provider, provider_subscription_id) do update set
    plan_code = 'pro',
    status = 'active',
    current_period_ends_at = null,
    ended_at = null,
    cancel_at_period_end = false,
    metadata = excluded.metadata,
    updated_at = now();

  insert into public.billing_audit_log (actor_user_id, subject_user_id, action, detail)
  values (v_user, v_user, 'creator_access_granted', jsonb_build_object('planCode', 'pro', 'expires', null));
  return v_user;
end;
$$;
revoke all on function public.billing_grant_creator_access(text) from public, anon, authenticated;
grant execute on function public.billing_grant_creator_access(text) to service_role;
