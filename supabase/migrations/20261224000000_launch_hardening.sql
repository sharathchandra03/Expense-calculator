-- PennyFlow launch hardening
-- Atomic cloud backups, safer account deletion FKs, UUID-based support roles,
-- support abuse controls, and deterministic entitlement override precedence.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Atomic, optimistic cloud backup
-- ---------------------------------------------------------------------------
create table if not exists public.user_backups (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  generation    uuid not null default gen_random_uuid(),
  payload       jsonb not null,
  checksum      text not null check (checksum ~ '^[a-f0-9]{64}$'),
  backup_version integer not null check (backup_version between 2 and 100),
  updated_at    timestamptz not null default now(),
  check (octet_length(payload::text) <= 52428800)
);

alter table public.user_backups enable row level security;

drop policy if exists "Users read own atomic backup" on public.user_backups;
drop policy if exists "Users delete own atomic backup" on public.user_backups;
create policy "Users read own atomic backup"
  on public.user_backups for select to authenticated
  using (auth.uid() = user_id);
create policy "Users delete own atomic backup"
  on public.user_backups for delete to authenticated
  using (auth.uid() = user_id);

-- One transaction checks the expected generation and replaces the complete
-- backup. A stale device receives backup_conflict instead of overwriting newer
-- data from another device.
create or replace function public.save_user_backup(
  p_user_id uuid,
  p_expected_generation uuid,
  p_new_generation uuid,
  p_payload jsonb,
  p_checksum text,
  p_backup_version integer
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current uuid;
begin
  if auth.uid() is distinct from p_user_id then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not public.billing_user_has_feature(p_user_id, 'cloud_sync') then
    raise exception 'cloud_sync entitlement required' using errcode = '42501';
  end if;
  if p_checksum !~ '^[a-f0-9]{64}$' or p_backup_version < 2 then
    raise exception 'invalid backup manifest' using errcode = '22023';
  end if;
  if octet_length(p_payload::text) > 52428800 then
    raise exception 'backup exceeds 50 MB limit' using errcode = '22001';
  end if;

  select generation into v_current
  from public.user_backups
  where user_id = p_user_id
  for update;

  if found then
    if p_expected_generation is null or p_expected_generation is distinct from v_current then
      raise exception 'backup_conflict' using errcode = 'P0001';
    end if;
    update public.user_backups
      set generation = p_new_generation,
          payload = p_payload,
          checksum = p_checksum,
          backup_version = p_backup_version,
          updated_at = now()
      where user_id = p_user_id;
  else
    if p_expected_generation is not null then
      raise exception 'backup_conflict' using errcode = 'P0001';
    end if;
    insert into public.user_backups (
      user_id, generation, payload, checksum, backup_version
    ) values (
      p_user_id, p_new_generation, p_payload, p_checksum, p_backup_version
    );
  end if;

  return p_new_generation;
end;
$$;

revoke all on public.user_backups from anon, authenticated;
grant select, delete on public.user_backups to authenticated;
revoke all on function public.save_user_backup(uuid, uuid, uuid, jsonb, text, integer)
  from public, anon;
grant execute on function public.save_user_backup(uuid, uuid, uuid, jsonb, text, integer)
  to authenticated, service_role;

-- Keep the legacy row store bounded while old backups are migrated.
delete from public.user_data
where table_name not in (
  '_preferences', 'transactions', 'accounts', 'assets', 'lending', 'bills',
  'goals', 'budgets', 'investments', 'customCategories', 'tags',
  'notifications', 'financialBriefs', 'systemLogs', 'userProfile', 'debts',
  'subscriptions', 'templates', 'splits', 'sharedWallets', 'plannedPayments',
  'supportTickets', 'financialConnections', 'linkedAccounts', 'syncHistory',
  'importedTransactions', 'transactionOverrides', 'classificationPrefs'
);

alter table public.user_data drop constraint if exists user_data_known_table_name;
alter table public.user_data add constraint user_data_known_table_name check (
  table_name in (
    '_preferences', 'transactions', 'accounts', 'assets', 'lending', 'bills',
    'goals', 'budgets', 'investments', 'customCategories', 'tags',
    'notifications', 'financialBriefs', 'systemLogs', 'userProfile', 'debts',
    'subscriptions', 'templates', 'splits', 'sharedWallets', 'plannedPayments',
    'supportTickets', 'financialConnections', 'linkedAccounts', 'syncHistory',
    'importedTransactions', 'transactionOverrides', 'classificationPrefs'
  )
);
alter table public.user_data drop constraint if exists user_data_payload_limit;
alter table public.user_data add constraint user_data_payload_limit
  check (octet_length(data::text) <= 10485760);

-- Ensure only the entitlement-aware legacy write policies exist. PostgreSQL
-- combines permissive policies with OR, so stale owner-only policies are unsafe.
drop policy if exists "Users can insert their own data" on public.user_data;
drop policy if exists "Users can update their own data" on public.user_data;
drop policy if exists "Users insert own data" on public.user_data;
drop policy if exists "Users update own data" on public.user_data;
drop policy if exists "Users can insert entitled cloud data" on public.user_data;
drop policy if exists "Users can update entitled cloud data" on public.user_data;
create policy "Users can insert entitled cloud data"
  on public.user_data for insert to authenticated
  with check (
    auth.uid() = user_id
    and public.billing_user_has_feature(user_id, 'cloud_sync')
  );
create policy "Users can update entitled cloud data"
  on public.user_data for update to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and public.billing_user_has_feature(user_id, 'cloud_sync')
  );

-- ---------------------------------------------------------------------------
-- Account-deletion-safe billing references
-- ---------------------------------------------------------------------------
alter table public.admin_entitlement_overrides
  drop constraint if exists admin_entitlement_overrides_created_by_fkey;
alter table public.admin_entitlement_overrides
  alter column created_by drop not null;
alter table public.admin_entitlement_overrides
  add constraint admin_entitlement_overrides_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.admin_entitlement_overrides
  drop constraint if exists admin_entitlement_overrides_revoked_by_fkey;
alter table public.admin_entitlement_overrides
  add constraint admin_entitlement_overrides_revoked_by_fkey
  foreign key (revoked_by) references auth.users(id) on delete set null;

alter table public.billing_audit_log
  drop constraint if exists billing_audit_log_actor_user_id_fkey;
alter table public.billing_audit_log
  add constraint billing_audit_log_actor_user_id_fkey
  foreign key (actor_user_id) references auth.users(id) on delete set null;

alter table public.billing_audit_log
  drop constraint if exists billing_audit_log_subject_user_id_fkey;
alter table public.billing_audit_log
  add constraint billing_audit_log_subject_user_id_fkey
  foreign key (subject_user_id) references auth.users(id) on delete set null;

-- Any active deny wins. Otherwise the newest active allow/custom limit applies.
create or replace function public.billing_user_has_feature(p_user_id uuid, p_feature_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_override boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' and auth.uid() is distinct from p_user_id then
    return false;
  end if;
  if not public.billing_enforcement_enabled() then return true; end if;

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

  if p_feature_key in ('core_tracking', 'basic_analytics') then return true; end if;
  if p_feature_key not in (
    'advanced_analytics', 'advanced_insights', 'cloud_sync', 'bank_sync',
    'bank_sync_runs', 'automation_rules', 'advanced_export'
  ) then return false; end if;

  return exists (
    select 1 from public.billing_subscriptions s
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

-- ---------------------------------------------------------------------------
-- UUID-based support administration. No identity is seeded by source code.
-- ---------------------------------------------------------------------------
create table if not exists public.support_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.support_admins enable row level security;
revoke all on public.support_admins from anon, authenticated;

-- Remove the repository's historical deployment-specific seed. Administrators
-- must be provisioned explicitly by UUID in each environment.
delete from public.support_operators where lower(email) = lower('ksharath2003@gmail.com');
delete from public.billing_admins b
using auth.users u
where b.user_id = u.id and lower(u.email) = lower('ksharath2003@gmail.com');

create or replace function public.is_support_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.support_admins a where a.user_id = auth.uid()
  );
$$;

-- Direct anonymous database/storage writes are replaced by the validated,
-- rate-limited application endpoint.
drop policy if exists "Anon can insert tickets" on public.support_tickets;
drop policy if exists "Users insert own tickets" on public.support_tickets;
drop policy if exists "Users update own tickets" on public.support_tickets;
drop policy if exists "Anyone can upload support attachments" on storage.objects;

alter table public.support_tickets drop constraint if exists support_ticket_subject_length;
alter table public.support_tickets add constraint support_ticket_subject_length
  check (char_length(subject) between 3 and 160) not valid;
alter table public.support_tickets drop constraint if exists support_ticket_description_length;
alter table public.support_tickets add constraint support_ticket_description_length
  check (description is null or char_length(description) <= 10000) not valid;
alter table public.support_tickets drop constraint if exists support_ticket_rating_range;
alter table public.support_tickets add constraint support_ticket_rating_range
  check (rating is null or rating between 1 and 5) not valid;
alter table public.support_tickets drop constraint if exists support_ticket_attachment_count;
alter table public.support_tickets add constraint support_ticket_attachment_count
  check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 3) not valid;

update storage.buckets
set file_size_limit = 2097152,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/gif', 'image/webp']::text[]
where id = 'support-attachments';

create table if not exists public.support_submission_windows (
  key_hash text not null,
  window_start timestamptz not null,
  quantity integer not null default 0 check (quantity >= 0),
  primary key (key_hash, window_start)
);
alter table public.support_submission_windows enable row level security;
revoke all on public.support_submission_windows from public, anon, authenticated;

create or replace function public.consume_support_submission(
  p_key_hash text,
  p_limit integer default 5,
  p_window_minutes integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz;
  v_quantity integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_limit < 1 or p_limit > 100 or p_window_minutes < 1 or p_window_minutes > 1440 then
    raise exception 'invalid support rate limit' using errcode = '22023';
  end if;
  v_window := to_timestamp(
    floor(extract(epoch from now()) / (p_window_minutes * 60)) * (p_window_minutes * 60)
  );
  insert into public.support_submission_windows (key_hash, window_start, quantity)
  values (p_key_hash, v_window, 1)
  on conflict (key_hash, window_start)
  do update set quantity = public.support_submission_windows.quantity + 1
  returning quantity into v_quantity;
  delete from public.support_submission_windows
    where window_start < now() - interval '2 days';
  return v_quantity <= p_limit;
end;
$$;

revoke all on function public.consume_support_submission(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_support_submission(text, integer, integer)
  to service_role;
