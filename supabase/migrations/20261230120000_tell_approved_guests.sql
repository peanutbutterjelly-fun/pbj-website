-- Accepted guests who still have to pay ('approved') hold a spot too: tell them when the event moves or is cancelled, and
-- ask whether a new date works. Same functions as before, with 'approved' added.
create or replace function public.tell_ticket_holders(event text, note_kind text, line text, about text, key text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
  select t.user_id, about, note_kind, left(line, 300), key
  from public.tickets t
  where t.event_id = event and t.status in ('going', 'approved', 'requested', 'waitlist')
  on conflict do nothing;
$$;
revoke execute on function public.tell_ticket_holders(text, text, text, text, text) from public, anon, authenticated;

create or replace function public.tell_event_postponed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.data->>'postponed' = 'true' then
    if old.data->>'postponed' is distinct from 'true' then
      perform public.say_in_event_chat(new.id, new.host_id, 'The host postponed this event. The new date will follow.');
    end if;
  elsif new.starts_on is not null and (
      old.data->>'postponed' = 'true'
      or (old.starts_on is not null
          and coalesce(old.ends_on, old.starts_on) >= (now() at time zone 'Asia/Kolkata')::date
          and (new.starts_on, new.ends_on, new.data->'start') is distinct from (old.starts_on, old.ends_on, old.data->'start'))) then
    update public.tickets set date_reply = 'asked' where event_id = new.id and status in ('going', 'approved', 'requested', 'waitlist');
  end if;
  return null;
end;
$$;
revoke execute on function public.tell_event_postponed() from public, anon, authenticated;
