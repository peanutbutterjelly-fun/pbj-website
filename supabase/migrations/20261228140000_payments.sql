-- Money. public.payments is the ledger: one row per order made with the payment company. It deliberately points at nothing
-- (no foreign keys), so deleting an event or an account never erases the record of who paid and what went back.
create table public.payments (
  id            bigint generated always as identity primary key,
  order_id      text not null unique,          -- the payment company's order
  payment_id    text unique,                   -- their payment, once money arrives
  ticket_id     uuid not null,
  event_id      text not null,
  user_id       uuid not null,
  host_id       uuid not null,
  amount_paise  integer not null check (amount_paise > 0),
  status        text not null default 'created' check (status in ('created', 'paid', 'refund_due', 'refund_sent', 'refunded', 'refund_failed')),
  refund_reason text,
  fee_paise     integer,                       -- the payment company's fee, which they keep even when we refund
  fee_paid_by   text check (fee_paid_by in ('host', 'pbj')),  -- who bears that fee on a refund
  refund_id     text,
  attempts      integer not null default 0,
  created_at    timestamptz not null default now(),
  paid_at       timestamptz,
  refunded_at   timestamptz
);
create index payments_ticket_idx on public.payments (ticket_id);
create index payments_status_idx on public.payments (status) where status = 'refund_due';
alter table public.payments enable row level security;  -- only the server reads or writes it
revoke all on public.payments from anon, authenticated;

alter table public.tickets add column pay_by timestamptz;     -- an accepted guest's deadline

-- The host removes someone or cancels: their payment is owed back, and the host bears the fee. Let back in first: undone.
create or replace function public.payments_follow_refunds()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.refund_due_at is not null then
    update public.payments set status = 'refund_due', refund_reason = 'host', fee_paid_by = 'host' where ticket_id = new.id and status = 'paid';
  else
    update public.payments set status = 'paid', refund_reason = null, fee_paid_by = null where ticket_id = new.id and status = 'refund_due' and refund_reason = 'host';
  end if;
  return new;
end;
$$;
revoke execute on function public.payments_follow_refunds() from public, anon, authenticated;
create trigger tickets_payments_follow_refunds
  after update of refund_due_at on public.tickets
  for each row when (old.refund_due_at is distinct from new.refund_due_at)
  execute function public.payments_follow_refunds();

-- An event people have paid for can't be deleted while it is still to come: cancel it first, which refunds them.
create or replace function public.keep_paid_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status is distinct from 'cancelled'
     and (coalesce(old.ends_on, old.starts_on, current_date) >= (now() at time zone 'Asia/Kolkata')::date
          or coalesce(old.data->>'postponed', '') = 'true')
     and exists (select 1 from public.tickets t where t.event_id = old.id and t.paid_at is not null and t.refund_due_at is null) then
    raise exception 'People have paid for this event. Cancel it first so they are refunded.';
  end if;
  return old;
end;
$$;
revoke execute on function public.keep_paid_events() from public, anon, authenticated;
create trigger events_keep_paid before delete on public.events for each row execute function public.keep_paid_events();
