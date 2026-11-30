-- Sponty plans follow the owner's rules (PLAN.md, "Sponty plans"):
--   events.auto_approve     the planner switched on "first come, first served": asks are let in at once while spots last.
--                           Off (the default) means "I'm in" is always a request the planner accepts or declines.
--   tickets.status          gains 'waitlist': the plan was full when they asked. They are let in (or become a request)
--                           in the order they asked, when a spot frees up.
--   tickets.checked_in_at   the host ticked them in at the door (by tapping their name or typing their ticket code).
--   notifications           what happened to someone's request or plan ("you're in", "a spot opened", "someone asked").
--                           Only the backend writes them. People can read only their own.

alter table public.events add column auto_approve boolean not null default false;

alter table public.tickets drop constraint tickets_status_check;
alter table public.tickets add constraint tickets_status_check
  check (status in ('requested', 'waitlist', 'going', 'declined', 'cancelled'));
alter table public.tickets add column checked_in_at timestamptz;

-- Someone on a waiting list can still open the plan if the host turns it back into a draft, like someone with a request.
drop policy "ticket holders see their events" on public.events;
create policy "ticket holders see their events" on public.events
  for select to authenticated
  using (exists (
    select 1 from public.tickets t
    where t.event_id = events.id and t.user_id = (select auth.uid()) and t.status in ('requested', 'waitlist', 'going')
  ));

create table public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  event_id    text references public.events (id) on delete cascade,
  -- For the planner: requested (someone asked to join), joined (auto-approve let someone in).
  -- For the guest: accepted, declined, removed, waitlisted (moved to the waiting list), spot_open (off the waiting list,
  -- now a request the planner decides).
  kind        text not null check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open')),
  body        text not null check (char_length(body) between 1 and 300),
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index notifications_user_id_id_idx on public.notifications (user_id, id desc);
create index notifications_event_id_idx on public.notifications (event_id);

-- Read-only for the website, and only your own. There are no insert, update or delete rules.
alter table public.notifications enable row level security;
create policy "people see their own notifications" on public.notifications
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;

-- New notifications arrive live (Supabase Realtime respects the read rule above)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end
$$;
