-- Support replies: operators answer a ticket from the in-app Support inbox,
-- the sender's app picks the reply up, and signed-in senders also get it by
-- email (same Edge Function and private settings as new-ticket alerts).

create table if not exists public.support_ticket_replies (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   text not null references public.support_tickets(id) on delete cascade,
  body        text not null check (length(trim(body)) between 1 and 5000),
  author_id   uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists support_ticket_replies_ticket_idx
  on public.support_ticket_replies (ticket_id, created_at);

alter table public.support_ticket_replies enable row level security;
revoke all on public.support_ticket_replies from anon, authenticated;
-- Signed-in senders may read replies on their own tickets.
drop policy if exists "Users read replies on own tickets" on public.support_ticket_replies;
create policy "Users read replies on own tickets" on public.support_ticket_replies
  for select to authenticated
  using (exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = auth.uid()));
grant select on public.support_ticket_replies to authenticated;

-- Operator: list replies for one ticket.
create or replace function public.admin_list_ticket_replies(p_id text)
returns setof public.support_ticket_replies
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_support_operator() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select * from public.support_ticket_replies where ticket_id = p_id order by created_at;
end;
$$;

-- Operator: add a reply and optionally move the status, in one step.
create or replace function public.admin_reply_ticket(p_id text, p_body text, p_status text default null)
returns public.support_ticket_replies
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.support_ticket_replies;
begin
  if not public.is_support_operator() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('open', 'in_review', 'investigating', 'resolved', 'closed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  if not exists (select 1 from public.support_tickets where id = p_id) then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  insert into public.support_ticket_replies (ticket_id, body, author_id)
  values (p_id, trim(p_body), auth.uid())
  returning * into v_row;
  update public.support_tickets
    set status = coalesce(p_status, case when status = 'open' then 'in_review' else status end),
        updated_at = now()
    where id = p_id;
  return v_row;
end;
$$;

revoke all on function public.admin_list_ticket_replies(text) from public, anon;
revoke all on function public.admin_reply_ticket(text, text, text) from public, anon;
grant execute on function public.admin_list_ticket_replies(text) to authenticated;
grant execute on function public.admin_reply_ticket(text, text, text) to authenticated;

-- Status changes also bump updated_at so apps notice them.
create or replace function public.admin_update_ticket_status(p_id text, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_support_operator() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_status not in ('open', 'in_review', 'investigating', 'resolved', 'closed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  update public.support_tickets set status = p_status, updated_at = now() where id = p_id;
end;
$$;

-- Email the sender when a reply is added (only when the ticket has an email).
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
    url     := fn_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', coalesce(secret, '')),
    body    := jsonb_build_object(
      'type', 'reply',
      'reply', jsonb_build_object('body', new.body, 'created_at', new.created_at),
      'ticket', jsonb_build_object('id', t.id, 'subject', t.subject, 'status', t.status, 'user_email', t.user_email)
    )
  );
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists trg_notify_support_reply on public.support_ticket_replies;
create trigger trg_notify_support_reply
  after insert on public.support_ticket_replies
  for each row execute function public.notify_support_reply();
