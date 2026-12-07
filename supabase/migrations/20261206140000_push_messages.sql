-- Push messages: a note in the bell can also pop up on a person's phone or computer (Web Push).
--   push_subscriptions   one row per browser the person turned notifications on in (the address their browser's push service gave us).
--                        Only the server reads or writes it: the addresses are secrets, so no one reaches it from the website.
--   notifications.pushed_at   when the note was sent as a push, so it goes out once. Notes that already exist are marked sent.

create table public.push_subscriptions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  endpoint   text not null unique check (char_length(endpoint) between 20 and 1000),
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security; -- no policy: nobody but the server (database owner) gets in
revoke all on public.push_subscriptions from anon, authenticated;

alter table public.notifications add column pushed_at timestamptz;
update public.notifications set pushed_at = now();
create index notifications_unpushed_idx on public.notifications (id) where pushed_at is null;

-- push_retries   a pop-up that didn't get through because the push service was busy (or slow) is tried again later, for that
--                one browser only, waiting longer each time, and given up after a few tries. Only the server reads or writes it.
create table public.push_retries (
  notification_id bigint not null references public.notifications (id) on delete cascade,
  subscription_id bigint not null references public.push_subscriptions (id) on delete cascade,
  attempts        int not null default 1,
  next_at         timestamptz not null,
  primary key (notification_id, subscription_id)
);
create index push_retries_due_idx on public.push_retries (next_at);
create index push_retries_subscription_idx on public.push_retries (subscription_id);
alter table public.push_retries enable row level security; -- no policy: nobody but the server (database owner) gets in
revoke all on public.push_retries from anon, authenticated;
