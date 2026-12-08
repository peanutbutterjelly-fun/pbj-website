-- A cancelled event, or a new date, time or place, now reaches the bell as well as the group chat.
--   Who: everyone holding a spot, waiting to be let in or on the waiting list. There is no switch for these: they are always on.
--   The words are the same ones the group chat gets, so a hidden address is never written here either.
--   A host who deletes a coming event instead of cancelling it tells them too.

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder',
                  'friend_activity', 'comment', 'changed', 'cancelled'));

create or replace function public.tell_ticket_holders(event text, note_kind text, line text, about text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, event_id, kind, body)
  select t.user_id, about, note_kind, left(line, 300)
  from public.tickets t
  where t.event_id = event and t.status in ('going', 'requested', 'waitlist');
$$;
revoke execute on function public.tell_ticket_holders(text, text, text, text) from public, anon, authenticated;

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
  perform public.tell_ticket_holders(event, 'changed', line, event);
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
  perform public.tell_ticket_holders(new.id, 'cancelled', 'This event was cancelled by the host.', new.id);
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
    'Cancelled: the host removed ' || public.host_words(coalesce(nullif(btrim(old.data->>'title'), ''), 'an event')) || '.', null);
  return old;
end;
$$;
revoke execute on function public.tell_event_deleted() from public, anon, authenticated;

create trigger events_tell_deleted
  before delete on public.events
  for each row when (old.status <> 'cancelled' and old.hidden_at is null
                      and coalesce(old.ends_on, old.starts_on, 'infinity'::date) >= (now() at time zone 'Asia/Kolkata')::date)
  execute function public.tell_event_deleted();
