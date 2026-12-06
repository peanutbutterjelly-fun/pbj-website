-- Comments on events: anyone signed in can write a short comment on an event they may see; the event's host is told.
--   event_comments   one row per comment. Only the server reads or writes it (it checks who may see what), like tickets.
--   notifications    a new kind, 'comment', for the host's bell.

create table public.event_comments (
  id         bigint generated always as identity primary key,
  event_id   text not null references public.events (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index event_comments_event_idx on public.event_comments (event_id, id desc);
create index event_comments_user_idx on public.event_comments (user_id, created_at desc);
alter table public.event_comments enable row level security; -- no policy: nobody but the server (database owner) gets in
revoke all on public.event_comments from anon, authenticated;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder', 'friend_activity', 'comment'));
