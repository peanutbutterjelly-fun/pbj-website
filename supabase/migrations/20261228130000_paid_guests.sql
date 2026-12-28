-- Ready for payments (nothing can set these until a payment company is connected).
--   tickets.paid_at        the guest's payment arrived.
--   tickets.refund_due_at  that money has to go back: the host removed them or cancelled the event, or it arrived too late.
alter table public.tickets add column paid_at timestamptz;
alter table public.tickets add column refund_due_at timestamptz;

create or replace function public.flag_refunds_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.tickets set refund_due_at = now() where event_id = new.id and paid_at is not null and refund_due_at is null;  -- also those who gave their spot up
  return new;
end;
$$;
revoke execute on function public.flag_refunds_on_cancel() from public, anon, authenticated;

create trigger events_flag_refunds_cancelled
  after update of status on public.events
  for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled')
  execute function public.flag_refunds_on_cancel();
