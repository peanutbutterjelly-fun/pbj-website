-- Stop "new event" alerts being used for spam. Anyone signed in can save an event straight to Supabase, and the
-- server then announces it to everyone in that city. Alerts still go out without staff review, but now:
--   event_alerts_sent   one row per event the server announced (kept even if the event is deleted later), so the
--                       server can cap how many events one host gets announced in a day. Only the server reads it.
--   events.alerted_at   only the server sets it: hosts can no longer clear it from the website to announce an event again.

create table public.event_alerts_sent (
  event_id text primary key,  -- no link to events: the count must survive a host deleting their events
  host_id  uuid not null references auth.users (id) on delete cascade,
  sent_at  timestamptz not null default now()
);
create index event_alerts_sent_host_idx on public.event_alerts_sent (host_id, sent_at);
alter table public.event_alerts_sent enable row level security; -- no policy: nobody but the server (database owner) gets in
revoke all on public.event_alerts_sent from anon, authenticated;

-- Same as before (20261128120100_event_rereview.sql), plus alerted_at is kept out of hosts' hands.
create or replace function public.keep_staff_event_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.reviewed_at := null; new.hidden_at := null; new.hidden_reason := null;
      new.alerted_at := null;
      new.created_at := now();
    else
      if new.id is distinct from old.id then
        raise exception 'An event''s id can''t be changed' using errcode = '42501';
      end if;
      new.hidden_at := old.hidden_at; new.hidden_reason := old.hidden_reason;
      new.alerted_at := old.alerted_at;  -- once announced (or passed over), always: no re-announcing
      new.created_at := old.created_at;
      if (new.data, new.status, new.starts_on, new.ends_on) is distinct from (old.data, old.status, old.starts_on, old.ends_on) then
        new.reviewed_at := null;  -- changed after review: staff look again
      else
        new.reviewed_at := old.reviewed_at;
      end if;
    end if;
  end if;
  return new;
end;
$$;
