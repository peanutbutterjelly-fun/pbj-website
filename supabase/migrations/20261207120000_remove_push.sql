-- Pop-ups (Web Push) were dropped by the owner: the website keeps only the bell and the Notifications page.
-- Removes what 20261206140000_push_messages.sql added. No pop-up was ever sent (the server keys were never set).
-- push_retries first: it points at push_subscriptions. Their indexes go with them; neither table had policies, functions or
-- publications. Dropping notifications.pushed_at also drops its index notifications_unpushed_idx.
drop table if exists public.push_retries;
drop table if exists public.push_subscriptions;
drop index if exists public.notifications_unpushed_idx;
alter table public.notifications drop column if exists pushed_at;
