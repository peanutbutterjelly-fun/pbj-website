-- Who did the thing a note talks about (asked to join, joined, commented, posted, is going too),
-- so the bell can show their picture. Empty for notes nobody did (reminders, alerts, host updates).
alter table public.notifications
  add column actor_id uuid references public.profiles (id) on delete set null;
create index notifications_actor_id_idx on public.notifications (actor_id);
