-- PennyFlow commercial billing and entitlements.
--
-- This schema is intentionally separate from the client-owned Dexie
-- `subscriptions` table, which tracks services the user pays for.
-- Billing rows are server-owned. Authenticated clients may read their own
-- normalized history but cannot insert, update or delete billing authority.

create extension if not exists pgcrypto;

create table if not exists public.billing_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

insert into public.billing_settings (key, value)
values ('entitlements_enforced', 'false'::jsonb)
on conflict (key) do nothing;

create table if not exists public.billing_customers (
  user_id               uuid primary key references auth.users(id) on delete cascade,
  email                 text,
  provider              text,
  provider_customer_id  text,
  trial_started_at      timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (provider, provider_customer_id)
);

create table if not exists public.billing_subscriptions (
  id                        uuid primary key default gen_random_uuid(),
  user_id                   uuid not null references auth.users(id) on delete cascade,
  provider                  text not null check (provider in ('razorpay', 'manual', 'internal_trial')),
  provider_subscription_id  text,
  plan_code                 text not null check (plan_code in ('free', 'plus')),
  billing_period            text check (billing_period in ('monthly', 'annual')),
  status                    text not null check (status in (
    'incomplete', 'authenticated', 'trialing', 'active', 'past_due',
    'paused', 'cancelled', 'completed', 'expired', 'refunded'
  )),
  trial_starts_at           timestamptz,
  trial_ends_at             timestamptz,
  current_period_starts_at  timestamptz,
  current_period_ends_at    timestamptz,
  grace_period_ends_at      timestamptz,
  cancel_at_period_end      boolean not null default false,
  cancelled_at              timestamptz,
  ended_at                  timestamptz,
  provider_event_at         timestamptz,
  metadata                  jsonb not null default '{}'::jsonb,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (provider, provider_subscription_id)
);

create index if not exists billing_subscriptions_user_idx
  on public.billing_subscriptions (user_id, updated_at desc);
create index if not exists billing_subscriptions_effective_idx
  on public.billing_subscriptions (user_id, status, current_period_ends_at);

create table if not exists public.billing_subscription_items (
  id                uuid primary key default gen_random_uuid(),
  subscription_id   uuid not null references public.billing_subscriptions(id) on delete cascade,
  item_type         text not null check (item_type in ('plan', 'addon')),
  item_code         text not null,
  quantity          integer not null default 1 check (quantity > 0),
  provider_item_id  text,
  status            text not null default 'active' check (status in ('active', 'cancelled', 'expired')),
  current_period_ends_at timestamptz,
  metadata          jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (subscription_id, item_type, item_code)
);

create table if not exists public.billing_payments (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users(id) on delete cascade,
  subscription_id       uuid references public.billing_subscriptions(id) on delete set null,
  provider              text not null check (provider in ('razorpay', 'manual')),
  provider_payment_id   text,
  provider_invoice_id   text,
  amount_minor          bigint not null default 0 check (amount_minor >= 0),
  currency              text not null default 'INR',
  status                text not null,
  refunded_amount_minor bigint not null default 0 check (refunded_amount_minor >= 0),
  occurred_at           timestamptz not null,
  metadata              jsonb not null default '{}'::jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (provider, provider_payment_id)
);

create index if not exists billing_payments_user_idx
  on public.billing_payments (user_id, occurred_at desc);

create table if not exists public.billing_webhook_events (
  id                 uuid primary key default gen_random_uuid(),
  provider           text not null,
  provider_event_id  text not null,
  event_type         text not null,
  event_created_at   timestamptz,
  payload_hash       text not null,
  processing_status  text not null default 'processing'
    check (processing_status in ('processing', 'processed', 'duplicate', 'ignored', 'failed')),
  detail             text,
  received_at        timestamptz not null default now(),
  processed_at       timestamptz,
  unique (provider, provider_event_id)
);

create table if not exists public.feature_usage (
  user_id      uuid not null references auth.users(id) on delete cascade,
  feature_key  text not null,
  period_key   text not null,
  quantity     integer not null default 0 check (quantity >= 0),
  updated_at   timestamptz not null default now(),
  primary key (user_id, feature_key, period_key)
);

create table if not exists public.billing_admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  role        text not null default 'billing_admin' check (role in ('billing_admin', 'billing_viewer')),
  created_at  timestamptz not null default now()
);

create table if not exists public.admin_entitlement_overrides (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  feature_key  text not null,
  allowed      boolean not null,
  limit_value  integer check (limit_value is null or limit_value >= 0),
  starts_at    timestamptz not null default now(),
  ends_at      timestamptz,
  reason       text not null check (char_length(reason) between 3 and 500),
  created_by   uuid not null references auth.users(id),
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  revoked_by   uuid references auth.users(id),
  check (ends_at is null or ends_at > starts_at)
);

create index if not exists entitlement_overrides_user_idx
  on public.admin_entitlement_overrides (user_id, feature_key, starts_at desc);

create table if not exists public.billing_audit_log (
  id           bigint generated always as identity primary key,
  actor_user_id uuid references auth.users(id),
  subject_user_id uuid references auth.users(id),
  action       text not null,
  detail       jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

create index if not exists billing_audit_subject_idx
  on public.billing_audit_log (subject_user_id, created_at desc);

-- Server-controlled rollout switch. SECURITY DEFINER lets RLS policies consult
-- the private settings table without exposing it to browser roles.
create or replace function public.billing_enforcement_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value #>> '{}')::boolean
                   from public.billing_settings
                   where key = 'entitlements_enforced'), false);
$$;

-- Database-side check used by RLS. Application APIs perform richer catalog and
-- usage checks, but cloud writes need an independent database boundary.
create or replace function public.billing_user_has_feature(p_user_id uuid, p_feature_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_override boolean;
  v_has_override boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' and auth.uid() is distinct from p_user_id then
    return false;
  end if;

  if not public.billing_enforcement_enabled() then
    return true;
  end if;

  select o.allowed, true
    into v_override, v_has_override
  from public.admin_entitlement_overrides o
  where o.user_id = p_user_id
    and o.feature_key = p_feature_key
    and o.revoked_at is null
    and o.starts_at <= now()
    and (o.ends_at is null or o.ends_at > now())
  order by o.created_at desc
  limit 1;

  if v_has_override then
    return v_override;
  end if;

  if p_feature_key in ('core_tracking', 'basic_analytics') then
    return true;
  end if;

  if p_feature_key not in (
    'advanced_analytics', 'advanced_insights', 'cloud_sync', 'bank_sync',
    'bank_sync_runs', 'automation_rules', 'advanced_export'
  ) then
    return false;
  end if;

  return exists (
    select 1
    from public.billing_subscriptions s
    where s.user_id = p_user_id
      and s.plan_code = 'plus'
      and (
        (s.status = 'trialing' and coalesce(s.trial_ends_at, s.current_period_ends_at) > now())
        or (s.status = 'active' and (s.current_period_ends_at is null or s.current_period_ends_at > now()))
        or (s.status = 'past_due' and s.grace_period_ends_at > now())
        or (s.status in ('cancelled', 'completed') and s.current_period_ends_at > now())
      )
  );
end;
$$;

-- Atomic usage increment/decrement. Only the service role can execute it.
create or replace function public.consume_feature_usage(
  p_user_id uuid,
  p_feature_key text,
  p_period_key text,
  p_delta integer,
  p_limit integer default null
)
returns table (allowed boolean, current_quantity integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current integer;
  v_next integer;
begin
  insert into public.feature_usage (user_id, feature_key, period_key, quantity)
  values (p_user_id, p_feature_key, p_period_key, 0)
  on conflict (user_id, feature_key, period_key) do nothing;

  select quantity into v_current
  from public.feature_usage
  where user_id = p_user_id and feature_key = p_feature_key and period_key = p_period_key
  for update;

  v_next := greatest(0, v_current + p_delta);
  if p_delta > 0 and p_limit is not null and v_next > p_limit then
    return query select false, v_current;
    return;
  end if;

  update public.feature_usage
  set quantity = v_next, updated_at = now()
  where user_id = p_user_id and feature_key = p_feature_key and period_key = p_period_key;

  return query select true, v_next;
end;
$$;

-- One no-card trial per authenticated identity.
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
    where s.user_id = p_user_id and s.plan_code = 'plus'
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

-- Apply a normalized, signature-verified Razorpay event atomically. The local
-- provider subscription mapping is authoritative for user ownership.
create or replace function public.apply_razorpay_billing_event(
  p_provider_event_id text,
  p_event_type text,
  p_event_created_at timestamptz,
  p_payload_hash text,
  p_provider_subscription_id text,
  p_internal_status text,
  p_current_period_starts_at timestamptz default null,
  p_current_period_ends_at timestamptz default null,
  p_grace_period_ends_at timestamptz default null,
  p_cancel_at_period_end boolean default false,
  p_cancelled_at timestamptz default null,
  p_ended_at timestamptz default null,
  p_provider_customer_id text default null,
  p_provider_payment_id text default null,
  p_provider_invoice_id text default null,
  p_amount_minor bigint default null,
  p_currency text default null,
  p_payment_status text default null,
  p_payment_occurred_at timestamptz default null,
  p_refunded_amount_minor bigint default 0
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_subscription public.billing_subscriptions%rowtype;
  v_existing_rank integer;
  v_incoming_rank integer;
begin
  insert into public.billing_webhook_events (
    provider, provider_event_id, event_type, event_created_at, payload_hash
  ) values ('razorpay', p_provider_event_id, p_event_type, p_event_created_at, p_payload_hash)
  on conflict (provider, provider_event_id) do update
    set processing_status = 'processing', detail = null, received_at = now(), processed_at = null
    where public.billing_webhook_events.processing_status = 'failed'
  returning id into v_event_id;

  if v_event_id is null then
    return 'duplicate';
  end if;

  select * into v_subscription
  from public.billing_subscriptions
  where provider = 'razorpay' and provider_subscription_id = p_provider_subscription_id
  for update;

  if not found then
    update public.billing_webhook_events
    set processing_status = 'failed', detail = 'unmatched subscription', processed_at = now()
    where id = v_event_id;
    return 'unmatched';
  end if;

  v_existing_rank := case v_subscription.status
    when 'refunded' then 100 when 'cancelled' then 90 when 'expired' then 80
    when 'completed' then 70 when 'paused' then 60 when 'past_due' then 50
    when 'active' then 40 when 'trialing' then 35 when 'authenticated' then 30 else 10 end;
  v_incoming_rank := case p_internal_status
    when 'refunded' then 100 when 'cancelled' then 90 when 'expired' then 80
    when 'completed' then 70 when 'paused' then 60 when 'past_due' then 50
    when 'active' then 40 when 'trialing' then 35 when 'authenticated' then 30 else 10 end;

  if v_subscription.provider_event_at is not null and (
    p_event_created_at < v_subscription.provider_event_at
    or (p_event_created_at = v_subscription.provider_event_at and v_incoming_rank < v_existing_rank)
  ) then
    update public.billing_webhook_events
    set processing_status = 'ignored', detail = 'stale event', processed_at = now()
    where id = v_event_id;
    return 'stale';
  end if;

  update public.billing_subscriptions
  set status = p_internal_status,
      current_period_starts_at = coalesce(p_current_period_starts_at, current_period_starts_at),
      current_period_ends_at = coalesce(p_current_period_ends_at, current_period_ends_at),
      grace_period_ends_at = case when p_internal_status = 'past_due' then p_grace_period_ends_at else null end,
      cancel_at_period_end = p_cancel_at_period_end,
      cancelled_at = coalesce(p_cancelled_at, cancelled_at),
      ended_at = coalesce(p_ended_at, ended_at),
      provider_event_at = p_event_created_at,
      updated_at = now()
  where id = v_subscription.id;

  update public.billing_customers
  set provider = 'razorpay',
      provider_customer_id = coalesce(p_provider_customer_id, provider_customer_id),
      updated_at = now()
  where user_id = v_subscription.user_id;

  if p_provider_payment_id is not null and p_amount_minor is not null then
    insert into public.billing_payments (
      user_id, subscription_id, provider, provider_payment_id, provider_invoice_id,
      amount_minor, currency, status, refunded_amount_minor, occurred_at, metadata
    ) values (
      v_subscription.user_id, v_subscription.id, 'razorpay', p_provider_payment_id,
      p_provider_invoice_id, greatest(0, p_amount_minor), coalesce(p_currency, 'INR'),
      coalesce(p_payment_status, 'captured'), greatest(0, coalesce(p_refunded_amount_minor, 0)),
      coalesce(p_payment_occurred_at, p_event_created_at), jsonb_build_object('event_type', p_event_type)
    )
    on conflict (provider, provider_payment_id) do update set
      status = excluded.status,
      refunded_amount_minor = excluded.refunded_amount_minor,
      provider_invoice_id = coalesce(excluded.provider_invoice_id, public.billing_payments.provider_invoice_id),
      metadata = public.billing_payments.metadata || excluded.metadata,
      updated_at = now();
  end if;

  insert into public.billing_audit_log (subject_user_id, action, detail)
  values (
    v_subscription.user_id,
    'provider_event:' || p_event_type,
    jsonb_build_object('provider_event_id', p_provider_event_id, 'status', p_internal_status)
  );

  update public.billing_webhook_events
  set processing_status = 'processed', processed_at = now()
  where id = v_event_id;

  return 'processed';
exception when others then
  if v_event_id is not null then
    update public.billing_webhook_events
    set processing_status = 'failed', detail = left(sqlerrm, 500), processed_at = now()
    where id = v_event_id;
  end if;
  raise;
end;
$$;

-- Apply a verified refund without assuming that refund webhooks include a
-- subscription entity. A full refund for the current period ends paid access;
-- partial refunds update billing history only.
create or replace function public.apply_razorpay_refund_event(
  p_provider_event_id text,
  p_event_type text,
  p_event_created_at timestamptz,
  p_payload_hash text,
  p_provider_payment_id text,
  p_refund_amount_minor bigint,
  p_total_refunded_amount_minor bigint default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_payment public.billing_payments%rowtype;
  v_total bigint;
begin
  insert into public.billing_webhook_events (
    provider, provider_event_id, event_type, event_created_at, payload_hash
  ) values ('razorpay', p_provider_event_id, p_event_type, p_event_created_at, p_payload_hash)
  on conflict (provider, provider_event_id) do update
    set processing_status = 'processing', detail = null, received_at = now(), processed_at = null
    where public.billing_webhook_events.processing_status = 'failed'
  returning id into v_event_id;

  if v_event_id is null then
    return 'duplicate';
  end if;

  select * into v_payment
  from public.billing_payments
  where provider = 'razorpay' and provider_payment_id = p_provider_payment_id
  for update;

  if not found then
    update public.billing_webhook_events
    set processing_status = 'failed', detail = 'unmatched payment', processed_at = now()
    where id = v_event_id;
    return 'unmatched';
  end if;

  v_total := least(
    v_payment.amount_minor,
    greatest(v_payment.refunded_amount_minor, coalesce(
      p_total_refunded_amount_minor,
      v_payment.refunded_amount_minor + greatest(0, p_refund_amount_minor)
    ))
  );

  update public.billing_payments
  set refunded_amount_minor = v_total,
      status = case when v_total >= amount_minor then 'refunded' else 'partially_refunded' end,
      updated_at = now()
  where id = v_payment.id;

  if v_total >= v_payment.amount_minor
     and v_payment.subscription_id is not null
     and v_payment.metadata ->> 'event_type' = 'subscription.charged' then
    update public.billing_subscriptions
    set status = 'refunded', ended_at = now(), current_period_ends_at = now(),
        provider_event_at = p_event_created_at, updated_at = now()
    where id = v_payment.subscription_id
      and (provider_event_at is null or provider_event_at <= p_event_created_at)
      and (current_period_starts_at is null or v_payment.occurred_at >= current_period_starts_at);
  end if;

  insert into public.billing_audit_log (subject_user_id, action, detail)
  values (
    v_payment.user_id,
    'provider_event:' || p_event_type,
    jsonb_build_object('provider_event_id', p_provider_event_id, 'payment_id', p_provider_payment_id,
                       'refunded_amount_minor', v_total)
  );

  update public.billing_webhook_events
  set processing_status = 'processed', processed_at = now()
  where id = v_event_id;

  return 'processed';
end;
$$;

-- RLS: users can read their own normalized records, never write them.
do $$
declare
  t text;
begin
  foreach t in array array[
    'billing_customers', 'billing_subscriptions', 'billing_subscription_items',
    'billing_payments', 'feature_usage', 'admin_entitlement_overrides',
    'billing_audit_log', 'billing_settings', 'billing_webhook_events', 'billing_admins'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

drop policy if exists "Users read own billing customer" on public.billing_customers;
create policy "Users read own billing customer" on public.billing_customers
  for select using (auth.uid() = user_id);

drop policy if exists "Users read own billing subscriptions" on public.billing_subscriptions;
create policy "Users read own billing subscriptions" on public.billing_subscriptions
  for select using (auth.uid() = user_id);

drop policy if exists "Users read own billing items" on public.billing_subscription_items;
create policy "Users read own billing items" on public.billing_subscription_items
  for select using (exists (
    select 1 from public.billing_subscriptions s
    where s.id = subscription_id and s.user_id = auth.uid()
  ));

drop policy if exists "Users read own billing payments" on public.billing_payments;
create policy "Users read own billing payments" on public.billing_payments
  for select using (auth.uid() = user_id);

drop policy if exists "Users read own feature usage" on public.feature_usage;
create policy "Users read own feature usage" on public.feature_usage
  for select using (auth.uid() = user_id);

drop policy if exists "Users read own entitlement overrides" on public.admin_entitlement_overrides;
create policy "Users read own entitlement overrides" on public.admin_entitlement_overrides
  for select using (auth.uid() = user_id);

drop policy if exists "Users read own billing audit" on public.billing_audit_log;
create policy "Users read own billing audit" on public.billing_audit_log
  for select using (auth.uid() = subject_user_id);

-- RLS is not a privilege grant. Expose only owner-readable projections; every
-- billing mutation remains service-role-only.
revoke all on public.billing_customers, public.billing_subscriptions,
  public.billing_subscription_items, public.billing_payments, public.feature_usage,
  public.admin_entitlement_overrides, public.billing_audit_log
  from anon, authenticated;
grant select on public.billing_customers, public.billing_subscriptions,
  public.billing_subscription_items, public.billing_payments, public.feature_usage,
  public.admin_entitlement_overrides, public.billing_audit_log
  to authenticated;
revoke all on public.billing_settings, public.billing_webhook_events, public.billing_admins
  from anon, authenticated;

revoke all on function public.billing_user_has_feature(uuid, text) from public, anon;
grant execute on function public.billing_user_has_feature(uuid, text) to authenticated, service_role;

-- Cloud rows remain readable/deletable for portability and cleanup. New writes
-- require cloud_sync once the server-owned rollout switch is enabled.
drop policy if exists "Users can insert their own data" on public.user_data;
drop policy if exists "Users can update their own data" on public.user_data;
create policy "Users can insert entitled cloud data"
  on public.user_data for insert
  with check (
    auth.uid() = user_id
    and public.billing_user_has_feature(user_id, 'cloud_sync')
  );
create policy "Users can update entitled cloud data"
  on public.user_data for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and public.billing_user_has_feature(user_id, 'cloud_sync')
  );

-- Browser roles cannot execute server mutation functions.
revoke all on function public.consume_feature_usage(uuid, text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.start_billing_trial(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.apply_razorpay_billing_event(
  text, text, timestamptz, text, text, text, timestamptz, timestamptz,
  timestamptz, boolean, timestamptz, timestamptz, text, text, text, bigint,
  text, text, timestamptz, bigint
) from public, anon, authenticated;
revoke all on function public.apply_razorpay_refund_event(
  text, text, timestamptz, text, text, bigint, bigint
) from public, anon, authenticated;
grant execute on function public.consume_feature_usage(uuid, text, text, integer, integer) to service_role;
grant execute on function public.start_billing_trial(uuid, text, integer) to service_role;
grant execute on function public.apply_razorpay_billing_event(
  text, text, timestamptz, text, text, text, timestamptz, timestamptz,
  timestamptz, boolean, timestamptz, timestamptz, text, text, text, bigint,
  text, text, timestamptz, bigint
) to service_role;
grant execute on function public.apply_razorpay_refund_event(
  text, text, timestamptz, text, text, bigint, bigint
) to service_role;

-- Existing authenticated users receive a 90-day transition grant. Enforcement
-- remains off until the operator deliberately enables it after validation.
insert into public.billing_customers (user_id, email)
select u.id, u.email from auth.users u
on conflict (user_id) do update set email = excluded.email, updated_at = now();

insert into public.billing_subscriptions (
  user_id, provider, provider_subscription_id, plan_code, status,
  trial_starts_at, trial_ends_at, current_period_starts_at,
  current_period_ends_at, metadata
)
select u.id, 'manual', 'legacy:' || u.id::text, 'plus', 'trialing',
       now(), now() + interval '90 days', now(), now() + interval '90 days',
       jsonb_build_object('source', 'legacy_transition')
from auth.users u
on conflict (provider, provider_subscription_id) do nothing;

-- Promote existing support operators only when that optional table exists.
do $$
begin
  if to_regclass('public.support_operators') is not null then
    execute $sql$
      insert into public.billing_admins (user_id, role)
      select u.id, 'billing_admin'
      from auth.users u
      join public.support_operators o on lower(o.email) = lower(u.email)
      on conflict (user_id) do nothing
    $sql$;
  end if;
end $$;
