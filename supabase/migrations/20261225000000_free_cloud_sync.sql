-- PennyFlow: cloud backup and restore are free for every signed-in user.
--
-- Every user owns exactly one row in public.user_backups (primary key user_id,
-- RLS: auth.uid() = user_id). Rows can never mix between users. Signing in on
-- a fresh install or after deleting the app restores that row automatically.
--
-- Before this migration cloud_sync was a Plus-only entitlement, so free users
-- were blocked by save_user_backup and by the user_data write policies.

-- Any active admin deny still wins. cloud_sync now joins the always-on free features.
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

  if p_feature_key in ('core_tracking', 'basic_analytics', 'cloud_sync') then return true; end if;
  if p_feature_key not in (
    'advanced_analytics', 'advanced_insights', 'bank_sync',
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

-- A backup row must look like a PennyFlow full backup. NOT VALID keeps any
-- existing rows untouched while enforcing the rule on every new write.
alter table public.user_backups drop constraint if exists user_backups_payload_shape;
alter table public.user_backups add constraint user_backups_payload_shape check (
  jsonb_typeof(payload) = 'object'
  and payload ->> 'app' = 'pennyflow'
  and payload ->> 'type' = 'full-backup'
  and jsonb_typeof(payload -> 'tables') = 'object'
) not valid;

-- Every row is stamped with its owner; the owner id is checked against the
-- JWT, so one user can never write into another user's row.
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
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not public.billing_user_has_feature(p_user_id, 'cloud_sync') then
    raise exception 'cloud_sync not permitted for this account' using errcode = '42501';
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

revoke all on function public.save_user_backup(uuid, uuid, uuid, jsonb, text, integer)
  from public, anon;
grant execute on function public.save_user_backup(uuid, uuid, uuid, jsonb, text, integer)
  to authenticated, service_role;
