-- A cancelled event, or a new date, time or place, now reaches the bell as well as the group chat.
--   Who: everyone holding a spot, waiting to be let in or on the waiting list. There is no switch for these: they are always on.
--   The words are the same ones the group chat gets, so a hidden address is never written here either.
--   Deleting a coming event instead of cancelling it (the host, or staff) tells them too.
--   Not too often: date, time and place notes ring at most once an hour per event, and a cancellation once per event
--   (cancelling, bringing it back and cancelling again doesn't ring twice). A staff-hidden or finished event rings nobody.

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder',
                  'friend_activity', 'comment', 'changed', 'cancelled'));

-- key: one note per person per key (notifications.dedupe_key), so a repeat is dropped
create or replace function public.tell_ticket_holders(event text, note_kind text, line text, about text, key text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
  select t.user_id, about, note_kind, left(line, 300), key
  from public.tickets t
  where t.event_id = event and t.status in ('going', 'requested', 'waitlist')
  on conflict do nothing;
$$;
revoke execute on function public.tell_ticket_holders(text, text, text, text, text) from public, anon, authenticated;

-- Used only for the date, time and place notices
create or replace function public.say_in_event_chat(event text, sender uuid, line text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.messages (chat_id, sender_id, kind, body)
  select c.id, sender, 'system', left(line, 600) from public.chats c where c.event_id = event;
  -- The bell: not while staff have hidden it, and at most once an hour per event (the chat still gets every change)
  if exists (select 1 from public.events e where e.id = event and e.hidden_at is null) then
    perform public.tell_ticket_holders(event, 'changed', line, event,
      'changed:' || event || ':' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDDHH24'));
  end if;
end;
$$;
revoke execute on function public.say_in_event_chat(text, uuid, text) from public, anon, authenticated;

create or replace function public.tell_chat_event_cancelled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.messages (chat_id, sender_id, kind, body)
  select c.id, new.host_id, 'system', 'This event was cancelled by the host.'
  from public.chats c where c.event_id = new.id;
  -- The bell: not for a staff-hidden event or one that is already over, and only once per event
  if new.hidden_at is null and coalesce(new.ends_on, new.starts_on, 'infinity'::date) >= (now() at time zone 'Asia/Kolkata')::date then
    perform public.tell_ticket_holders(new.id, 'cancelled', 'This event was cancelled by the host.', new.id, 'cancelled:' || new.id);
  end if;
  return new;
end;
$$;
revoke execute on function public.tell_chat_event_cancelled() from public, anon, authenticated;

-- Deleted while still coming up: the note can't point at the event any more, so it names it
create or replace function public.tell_event_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.tell_ticket_holders(old.id, 'cancelled',
    'Cancelled and removed: ' || public.host_words(coalesce(nullif(btrim(old.data->>'title'), ''), 'an event')), null,
    'cancelled:' || old.id);
  return old;
end;
$$;
revoke execute on function public.tell_event_deleted() from public, anon, authenticated;

create trigger events_tell_deleted
  before delete on public.events
  for each row when (old.status <> 'cancelled' and old.hidden_at is null
                      and coalesce(old.ends_on, old.starts_on, 'infinity'::date) >= (now() at time zone 'Asia/Kolkata')::date)
  execute function public.tell_event_deleted();
