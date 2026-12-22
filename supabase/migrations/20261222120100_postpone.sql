-- Postponing: guests are told, and asked whether a new date still works for them.
-- date_reply: null = never asked, 'asked' = the date moved and they haven't answered, 'yes' = still coming.
alter table public.tickets add column date_reply text check (date_reply in ('asked', 'yes'));

create function public.tell_event_postponed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.data->>'postponed' = 'true' then
    if old.data->>'postponed' is distinct from 'true' then
      perform public.say_in_event_chat(new.id, new.host_id, 'The host postponed this event. The new date will follow.');
    end if;
  elsif new.starts_on is not null and (
      old.data->>'postponed' = 'true'
      or (old.starts_on is not null
          and coalesce(old.ends_on, old.starts_on) >= (now() at time zone 'Asia/Kolkata')::date
          and (new.starts_on, new.ends_on, new.data->'start') is distinct from (old.starts_on, old.ends_on, old.data->'start'))) then
    update public.tickets set date_reply = 'asked' where event_id = new.id and status in ('going', 'requested', 'waitlist');
  end if;
  return null;
end;
$$;
revoke execute on function public.tell_event_postponed() from public, anon, authenticated;

create trigger events_tell_postponed
  after update of data, starts_on, ends_on on public.events
  for each row when (new.status in ('published', 'coming', 'soldout') and new.hidden_at is null)
  execute function public.tell_event_postponed();
