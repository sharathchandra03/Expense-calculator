-- PennyFlow structured per-user storage.
--
-- Replaces the single JSON blob per user (user_backups) with real tables:
--   user_sync_state  one row per user: generation token, checksum, preferences
--   pf_<entity>      one table per kind of data (transactions, accounts, ...)
--
-- Every pf_ row carries user_id (FK to auth.users, ON DELETE CASCADE) and the
-- primary key is (user_id, id), so two users can never share or overwrite a
-- row, even if their local ids collide. RLS lets a user read only their own
-- rows. Browsers cannot write these tables directly: all writes go through
-- save_user_snapshot(), which checks auth.uid(), the cloud_sync entitlement
-- and the generation token in one transaction.

-- dexie name, table name
create or replace function public.pf_entities()
returns text[]
language sql
immutable
as $$
  select array[
    ['transactions',          'pf_transactions'],
    ['accounts',              'pf_accounts'],
    ['assets',                'pf_assets'],
    ['lending',               'pf_lending'],
    ['bills',                 'pf_bills'],
    ['goals',                 'pf_goals'],
    ['budgets',               'pf_budgets'],
    ['investments',           'pf_investments'],
    ['customCategories',      'pf_custom_categories'],
    ['tags',                  'pf_tags'],
    ['notifications',         'pf_notifications'],
    ['financialBriefs',       'pf_financial_briefs'],
    ['systemLogs',            'pf_system_logs'],
    ['userProfile',           'pf_user_profile'],
    ['debts',                 'pf_debts'],
    ['subscriptions',         'pf_subscriptions'],
    ['templates',             'pf_templates'],
    ['splits',                'pf_splits'],
    ['sharedWallets',         'pf_shared_wallets'],
    ['plannedPayments',       'pf_planned_payments'],
    ['supportTickets',        'pf_support_tickets'],
    ['financialConnections',  'pf_financial_connections'],
    ['linkedAccounts',        'pf_linked_accounts'],
    ['syncHistory',           'pf_sync_history'],
    ['importedTransactions',  'pf_imported_transactions'],
    ['transactionOverrides',  'pf_transaction_overrides'],
    ['classificationPrefs',   'pf_classification_prefs']
  ];
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.user_sync_state (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  generation     uuid not null,
  checksum       text not null check (checksum ~ '^[a-f0-9]{64}$'),
  backup_version integer not null check (backup_version between 2 and 100),
  preferences    jsonb not null default '{}'::jsonb check (jsonb_typeof(preferences) = 'object'),
  table_counts   jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.user_sync_state enable row level security;
drop policy if exists "Users read own sync state" on public.user_sync_state;
create policy "Users read own sync state"
  on public.user_sync_state for select to authenticated
  using (auth.uid() = user_id);
revoke all on public.user_sync_state from anon, authenticated;
grant select on public.user_sync_state to authenticated;

do $$
declare
  v_entities text[] := public.pf_entities();
  v_table text;
  i integer;
begin
  for i in 1 .. array_length(v_entities, 1) loop
    v_table := v_entities[i][2];
    execute format($f$
      create table if not exists public.%1$I (
        user_id    uuid not null references auth.users(id) on delete cascade,
        id         text not null check (char_length(id) between 1 and 200),
        data       jsonb not null check (jsonb_typeof(data) = 'object'),
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        primary key (user_id, id)
      )$f$, v_table);
    execute format('alter table public.%I enable row level security', v_table);
    execute format('drop policy if exists "Users read own rows" on public.%I', v_table);
    execute format(
      'create policy "Users read own rows" on public.%I for select to authenticated using (auth.uid() = user_id)',
      v_table);
    execute format('revoke all on public.%I from anon, authenticated', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
  end loop;
end;
$$;

-- Lookups the app does most often.
create index if not exists pf_transactions_user_date_idx
  on public.pf_transactions (user_id, (data ->> 'date') desc);
create index if not exists pf_transactions_user_account_idx
  on public.pf_transactions (user_id, (data ->> 'accountId'));

-- ---------------------------------------------------------------------------
-- Internal writer: upserts changed rows and removes rows the device no longer
-- has, for one user, across every entity table. Not callable by clients.
-- ---------------------------------------------------------------------------
create or replace function public.pf_write_snapshot(p_user_id uuid, p_tables jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entities text[] := public.pf_entities();
  v_name text;
  v_table text;
  v_rows jsonb;
  v_counts jsonb := '{}'::jsonb;
  i integer;
begin
  for i in 1 .. array_length(v_entities, 1) loop
    v_name := v_entities[i][1];
    v_table := v_entities[i][2];
    v_rows := coalesce(p_tables -> v_name, '[]'::jsonb);
    if jsonb_typeof(v_rows) <> 'array' then
      raise exception '% must be an array', v_name using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_rows) e
      where jsonb_typeof(e) <> 'object' or coalesce(e ->> 'id', '') = ''
    ) then
      raise exception '% contains a row without an id', v_name using errcode = '22023';
    end if;

    execute format($f$
      insert into public.%1$I as t (user_id, id, data)
      select $1, e ->> 'id', e from jsonb_array_elements($2) e
      on conflict (user_id, id) do update
        set data = excluded.data, updated_at = now()
        where t.data is distinct from excluded.data$f$, v_table)
      using p_user_id, v_rows;

    execute format($f$
      delete from public.%1$I
      where user_id = $1
        and id not in (select e ->> 'id' from jsonb_array_elements($2) e)$f$, v_table)
      using p_user_id, v_rows;

    v_counts := v_counts || jsonb_build_object(v_name, jsonb_array_length(v_rows));
  end loop;
  return v_counts;
end;
$$;
revoke all on function public.pf_write_snapshot(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Client API
-- ---------------------------------------------------------------------------
create or replace function public.save_user_snapshot(
  p_user_id uuid,
  p_expected_generation uuid,
  p_new_generation uuid,
  p_tables jsonb,
  p_preferences jsonb,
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
  v_counts jsonb;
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
  if jsonb_typeof(p_tables) <> 'object' or jsonb_typeof(coalesce(p_preferences, '{}'::jsonb)) <> 'object' then
    raise exception 'invalid snapshot' using errcode = '22023';
  end if;
  if octet_length(p_tables::text) > 52428800 then
    raise exception 'backup exceeds 50 MB limit' using errcode = '22001';
  end if;

  select generation into v_current
  from public.user_sync_state
  where user_id = p_user_id
  for update;

  if found then
    if p_expected_generation is null or p_expected_generation is distinct from v_current then
      raise exception 'backup_conflict' using errcode = 'P0001';
    end if;
  elsif p_expected_generation is not null then
    raise exception 'backup_conflict' using errcode = 'P0001';
  end if;

  v_counts := public.pf_write_snapshot(p_user_id, p_tables);

  insert into public.user_sync_state as s
    (user_id, generation, checksum, backup_version, preferences, table_counts)
  values
    (p_user_id, p_new_generation, p_checksum, p_backup_version,
     coalesce(p_preferences, '{}'::jsonb), v_counts)
  on conflict (user_id) do update
    set generation = excluded.generation,
        checksum = excluded.checksum,
        backup_version = excluded.backup_version,
        preferences = excluded.preferences,
        table_counts = excluded.table_counts,
        updated_at = now();
  return p_new_generation;
end;
$$;

-- One statement, one consistent snapshot of everything the user owns.
create or replace function public.load_user_snapshot(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_state public.user_sync_state;
  v_entities text[] := public.pf_entities();
  v_tables jsonb := '{}'::jsonb;
  v_rows jsonb;
  i integer;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into v_state from public.user_sync_state where user_id = p_user_id;
  if not found then return null; end if;

  for i in 1 .. array_length(v_entities, 1) loop
    execute format(
      'select coalesce(jsonb_agg(data order by id), ''[]''::jsonb) from public.%I where user_id = $1',
      v_entities[i][2])
      into v_rows using p_user_id;
    v_tables := v_tables || jsonb_build_object(v_entities[i][1], v_rows);
  end loop;

  return jsonb_build_object(
    'generation', v_state.generation,
    'checksum', v_state.checksum,
    'backup_version', v_state.backup_version,
    'updated_at', v_state.updated_at,
    'table_counts', v_state.table_counts,
    'preferences', v_state.preferences,
    'tables', v_tables
  );
end;
$$;

create or replace function public.delete_user_snapshot(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entities text[] := public.pf_entities();
  i integer;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  for i in 1 .. array_length(v_entities, 1) loop
    execute format('delete from public.%I where user_id = $1', v_entities[i][2]) using p_user_id;
  end loop;
  delete from public.user_sync_state where user_id = p_user_id;
end;
$$;

revoke all on function public.save_user_snapshot(uuid, uuid, uuid, jsonb, jsonb, text, integer) from public, anon;
revoke all on function public.load_user_snapshot(uuid) from public, anon;
revoke all on function public.delete_user_snapshot(uuid) from public, anon;
grant execute on function public.save_user_snapshot(uuid, uuid, uuid, jsonb, jsonb, text, integer) to authenticated;
grant execute on function public.load_user_snapshot(uuid) to authenticated;
grant execute on function public.delete_user_snapshot(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- One-time copy of existing blob backups into the structured tables. The
-- generation token is carried over so devices that already synced keep working.
-- A bad row is skipped, never aborting the migration. user_backups is kept as a
-- rollback copy; drop it in a later migration once this has been verified.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_counts jsonb;
begin
  if to_regclass('public.user_backups') is null then return; end if;
  for r in select * from public.user_backups loop
    if exists (select 1 from public.user_sync_state where user_id = r.user_id) then continue; end if;
    begin
      v_counts := public.pf_write_snapshot(r.user_id, r.payload -> 'tables');
      insert into public.user_sync_state
        (user_id, generation, checksum, backup_version, preferences, table_counts, updated_at)
      values
        (r.user_id, r.generation, r.checksum, r.backup_version,
         coalesce(r.payload -> 'preferences', '{}'::jsonb), v_counts, r.updated_at);
    exception when others then
      raise warning 'skipped backup migration for user %: %', r.user_id, sqlerrm;
    end;
  end loop;
end;
$$;
