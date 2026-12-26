-- Support ticket emails: read the Edge Function URL and shared secret from a
-- private table instead of database settings (hosted Supabase does not allow
-- `alter database ... set app.settings.*`). The table has RLS on and no
-- grants for browser roles, so only the SECURITY DEFINER trigger can read it.
-- Values are inserted once by an operator; they are never stored in git.

create table if not exists public.app_private_settings (
  key         text primary key,
  value       text not null,
  updated_at  timestamptz not null default now()
);
alter table public.app_private_settings enable row level security;
revoke all on public.app_private_settings from public, anon, authenticated;

create or replace function public.notify_new_support_ticket()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  fn_url text;
  secret text;
begin
  select value into fn_url from public.app_private_settings where key = 'support_notify_url';
  select value into secret from public.app_private_settings where key = 'support_notify_secret';
  if fn_url is null or fn_url = '' then
    return new;
  end if;
  perform net.http_post(
    url     := fn_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', coalesce(secret, '')),
    body    := jsonb_build_object('record', to_jsonb(new))
  );
  return new;
exception when others then
  -- A notification failure must never roll back the ticket insert.
  return new;
end;
$$;

drop trigger if exists trg_notify_new_support_ticket on public.support_tickets;
create trigger trg_notify_new_support_ticket
  after insert on public.support_tickets
  for each row
  execute function public.notify_new_support_ticket();
