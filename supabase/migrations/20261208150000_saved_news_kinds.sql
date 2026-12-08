-- News about events you saved: few spots left, sold out, over (and cancelled). Sent by the server's timer (notifier.py).

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder',
                  'friend_activity', 'comment', 'changed', 'cancelled', 'saved_low', 'saved_soldout', 'saved_ended'));
