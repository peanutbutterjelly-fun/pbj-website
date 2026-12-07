-- Real notifications (Settings → Notifications): event alerts, reminders and friends activity.
--   profiles.notify_*          the three switches in Settings (on by default). The server checks them before it writes a note.
--   events.alerted_at          when the "new event" alert went out, so each event is announced once. Events that are already
--                              live today are marked announced now, so launching this doesn't flood everyone.
--   notifications.dedupe_key   one note per reason (e.g. "reminder:<event>:day-before"), so a timer that runs twice,
--                              or on two servers, never sends the same note twice.

alter table public.profiles
  add column notify_event_alerts boolean not null default true,
  add column notify_reminders    boolean not null default true,
  add column notify_friends      boolean not null default true;

alter table public.events add column alerted_at timestamptz;
update public.events set alerted_at = now() where status <> 'draft';

alter table public.notifications add column dedupe_key text;
create unique index notifications_dedupe_idx on public.notifications (user_id, dedupe_key) where dedupe_key is not null;

-- New kinds: event_alert (a new event in your city), reminder (an event you're going to is coming up),
-- friend_activity (someone you follow went to an event).
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder', 'friend_activity'));
