-- After an event: the host can send one thank-you to the people who came.
--   event_thanks    one row per event, so it can only ever be sent once (the backend inserts it before telling anyone).
--   notifications   gains the kind 'thanks', the bell message each guest gets.
-- Only the backend reads and writes event_thanks. The website can't touch it.

create table public.event_thanks (
  event_id  text primary key references public.events (id) on delete cascade,
  body      text not null check (char_length(body) between 1 and 600 and btrim(body) <> ''),
  people    int  not null default 0 check (people >= 0),
  sent_at   timestamptz not null default now()
);
alter table public.event_thanks enable row level security;
revoke all on public.event_thanks from anon, authenticated;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder',
  'friend_activity', 'comment', 'changed', 'cancelled', 'saved_low', 'saved_soldout', 'saved_ended', 'doubt', 'thanks'));
