-- When a host changes the date, time or place of a listed event, its group chat is told (as it already is when an event
-- is cancelled), so the people going find out.
-- A hidden location (private venue) is never written into the chat: guests are told to open the event to see it.

create or replace function public.say_in_event_chat(event text, sender uuid, line text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.messages (chat_id, sender_id, kind, body)
  select c.id, sender, 'system', left(line, 600) from public.chats c where c.event_id = event;
$$;
revoke execute on function public.say_in_event_chat(text, uuid, text) from public, anon, authenticated;

create or replace function public.tell_chat_event_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  starts text := nullif(concat_ws(':', new.data->'start'->>'h', new.data->'start'->>'m'), '');
  was    text := nullif(concat_ws(':', old.data->'start'->>'h', old.data->'start'->>'m'), '');
  place  text := coalesce(nullif(btrim(new.data->>'venue'), ''), nullif(btrim(new.data->>'city'), ''));
  before text := coalesce(nullif(btrim(old.data->>'venue'), ''), nullif(btrim(old.data->>'city'), ''));
  hidden boolean := coalesce(new.data->>'womenOnly', '') = 'true' or coalesce(new.data->>'hideLocation', '') = 'true';
begin
  if new.starts_on is not null
     and (new.starts_on, new.ends_on, starts) is distinct from (old.starts_on, old.ends_on, was) then
    perform public.say_in_event_chat(new.id, new.host_id, 'The date or time changed: ' || to_char(new.starts_on, 'Dy, FMDD Mon YYYY')
      || case when new.ends_on is distinct from new.starts_on and new.ends_on is not null then ' to ' || to_char(new.ends_on, 'FMDD Mon YYYY') else '' end
      || coalesce(' · ' || starts, '') || '.');
  end if;
  -- A hidden address is moved out of the event right after saving, so only a public place is compared and named here
  if not hidden and place is not null and before is not null
     and (new.data->>'venue', new.data->>'city') is distinct from (old.data->>'venue', old.data->>'city')
     and place is distinct from before then
    perform public.say_in_event_chat(new.id, new.host_id, 'The place changed: ' || place || '.');
  end if;
  return null;
end;
$$;
revoke execute on function public.tell_chat_event_changed() from public, anon, authenticated;

create trigger events_tell_chat_changed
  after update of data, starts_on, ends_on on public.events
  for each row when (old.status in ('published', 'coming', 'soldout') and new.status in ('published', 'coming', 'soldout'))
  execute function public.tell_chat_event_changed();

-- A hidden location lives in the host-only half; when it changes, say so without naming it
create or replace function public.tell_chat_hidden_place_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(old.data->'venue'->>'venue', '') <> '' and coalesce(new.data->'venue'->>'venue', '') <> ''
     and new.data->'venue'->>'venue' is distinct from old.data->'venue'->>'venue'
     and exists (select 1 from public.events e where e.id = new.event_id and e.status in ('published', 'coming', 'soldout')) then
    perform public.say_in_event_chat(new.event_id, new.host_id, 'The place changed. Open the event to see the new one.');
  end if;
  return null;
end;
$$;
revoke execute on function public.tell_chat_hidden_place_changed() from public, anon, authenticated;

create trigger event_private_tell_chat
  after update of data on public.event_private
  for each row execute function public.tell_chat_hidden_place_changed();
