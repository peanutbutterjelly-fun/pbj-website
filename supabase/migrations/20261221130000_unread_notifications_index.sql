-- The bell's unread count (user_id + read_at is null) runs on every poll and used to walk the
-- user's whole notification history. Unread rows are the few recent ones, so index just those.
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;
