-- Two more switches on Settings → Notifications (on by default, like the others). The server checks them before it writes a note.
--   profiles.notify_comments   someone comments on an event you host
--   profiles.notify_requests   someone asks to join, or joins, a Sponty plan of yours (the requests list still shows everyone)
-- News about your own spot (accepted, declined, removed, waiting list) has no switch: people must always hear it.

alter table public.profiles
  add column notify_comments boolean not null default true,
  add column notify_requests boolean not null default true;
