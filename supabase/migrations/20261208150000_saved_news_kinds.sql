-- News about events you saved: few spots left, sold out, over (and cancelled). Sent by the server's timer (notifier.py).
--   saved_news_old   news that was already true before this shipped, so the first run doesn't tell people about events
--                    cancelled or sold out weeks ago. Every event that exists now gets a '*' row ("look at it once"):
--                    the first run writes down what its news would be (if any) as old, without telling anyone. Only a
--                    later change is told. Safe to run again: nothing is added twice.

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder',
                  'friend_activity', 'comment', 'changed', 'cancelled', 'saved_low', 'saved_soldout', 'saved_ended'));

create table if not exists public.saved_news_old (
  event_id  text not null references public.events (id) on delete cascade,
  kind      text not null,  -- '*' (not looked at yet), or the news kind that was already true
  primary key (event_id, kind)
);
alter table public.saved_news_old enable row level security;
revoke all on public.saved_news_old from anon, authenticated;

insert into public.saved_news_old (event_id, kind)
select e.id, '*' from public.events e
on conflict do nothing;
