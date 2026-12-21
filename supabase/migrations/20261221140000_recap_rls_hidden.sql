-- The website reads recaps straight from the database, and the old rule only asked for a published
-- event: a staff-hidden event's recap stayed readable there, although the server refuses it.
-- Same rule as the server now: the host always, everyone else only while the event is listed and not hidden.
drop policy "read recaps of published events" on public.event_recaps;
create policy "read recaps of listed events" on public.event_recaps for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id
                 and (e.host_id = (select auth.uid()) or (e.status <> 'draft' and e.hidden_at is null))));
