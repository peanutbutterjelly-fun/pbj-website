-- Hosts can switch on "Approve guests" for any event (data.approveGuests), not only Sponty plans.
--   tickets.status       gains 'approved': the host said yes to a paid ticket and the guest has 24 hours to pay.
--   tickets.to_pay       the guest asked for a paid ticket.
--   tickets.ticket_name  which ticket they asked for.
alter table public.tickets drop constraint tickets_status_check;
alter table public.tickets add constraint tickets_status_check
  check (status in ('requested', 'waitlist', 'approved', 'going', 'declined', 'cancelled'));
alter table public.tickets add column to_pay boolean not null default false;
alter table public.tickets add column ticket_name text check (char_length(ticket_name) <= 200);

drop policy "ticket holders see their events" on public.events;
create policy "ticket holders see their events" on public.events
  for select to authenticated
  using (exists (
    select 1 from public.tickets t
    where t.event_id = events.id and t.user_id = (select auth.uid()) and t.status in ('requested', 'waitlist', 'approved', 'going')
  ));
