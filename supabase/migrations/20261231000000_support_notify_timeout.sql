-- Gmail SMTP takes longer than an HTTP email API: give the notify calls 30 s
-- instead of pg_net's 5 s default so the response is recorded correctly.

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
  if fn_url is null or fn_url = '' then return new; end if;
  perform net.http_post(
    url := fn_url,
    body := jsonb_build_object('record', to_jsonb(new)),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', coalesce(secret, '')),
    timeout_milliseconds := 30000
  );
  return new;
exception when others then
  return new;
end;
$$;

create or replace function public.notify_support_reply()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  fn_url text;
  secret text;
  t public.support_tickets;
begin
  select * into t from public.support_tickets where id = new.ticket_id;
  if t.user_email is null or t.user_email = '' then return new; end if;
  select value into fn_url from public.app_private_settings where key = 'support_notify_url';
  select value into secret from public.app_private_settings where key = 'support_notify_secret';
  if fn_url is null or fn_url = '' then return new; end if;
  perform net.http_post(
    url := fn_url,
    body := jsonb_build_object(
      'type', 'reply',
      'reply', jsonb_build_object('body', new.body, 'created_at', new.created_at),
      'ticket', jsonb_build_object('id', t.id, 'subject', t.subject, 'status', t.status, 'user_email', t.user_email)
    ),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', coalesce(secret, '')),
    timeout_milliseconds := 30000
  );
  return new;
exception when others then
  return new;
end;
$$;
