-- When a host changes the date, time or place of a listed event, its group chat is told (as it already is when an event
-- is cancelled), so the people going find out.
-- A hidden location (private venue) is never written into the chat: guests are told to open the event to see it.
--   event_told   what guests of a listed event were last told: the dates and times, and the place. Each save is compared
--                with it, so a change made while the event was a draft is told when it is listed again, and hiding or
--                showing the same place says nothing. It holds hidden addresses: only these functions use it.

create table public.event_told (
  event_id  text primary key references public.events (id) on delete cascade,
  timing    jsonb,
  place     jsonb  -- null: not known yet (a hidden place is saved just after its event)
);
alter table public.event_told enable row level security;
revoke all on public.event_told from anon, authenticated;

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

create or replace function public.event_place_hidden(data jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(data->>'womenOnly', '') = 'true' or coalesce(data->>'hideLocation', '') = 'true';
$$;
revoke execute on function public.event_place_hidden(jsonb) from public, anon, authenticated;

-- A time like "21:30", or '' when it isn't set
create or replace function public.event_clock(t jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when coalesce(t->>'h', '') <> '' and coalesce(t->>'m', '') <> '' then (t->>'h') || ':' || (t->>'m') else '' end;
$$;
revoke execute on function public.event_clock(jsonb) from public, anon, authenticated;

-- The dates and times guests see (the end time only when the host shows it)
create or replace function public.event_timing(ev public.events)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('from', ev.starts_on, 'to', coalesce(ev.ends_on, ev.starts_on),
    'start', public.event_clock(ev.data->'start'),
    'end', case when ev.data->>'showEnd' = 'true' then public.event_clock(ev.data->'end') else '' end);
$$;
revoke execute on function public.event_timing(public.events) from public, anon, authenticated;

-- The place, the same whether its fields are in the public event or in the host-only half
create or replace function public.event_place(ev public.events, v jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('city', coalesce(btrim(ev.data->>'city'), ''), 'venue', coalesce(btrim(v->>'venue'), ''),
    'address', coalesce(btrim(v->>'venueAddress'), ''), 'lat', coalesce(v->>'venueLat', ''), 'lon', coalesce(v->>'venueLon', ''));
$$;
revoke execute on function public.event_place(public.events, jsonb) from public, anon, authenticated;

create or replace function public.tell_place(ev public.events, v jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_at jsonb := public.event_place(ev, v);
  was_at jsonb;
  line   text;
begin
  select t.place into was_at from public.event_told t where t.event_id = ev.id for update;
  if not found or was_at is not distinct from now_at then
    return;
  end if;
  update public.event_told set place = now_at where event_id = ev.id;
  if was_at is null then
    return;
  end if;
  if public.event_place_hidden(ev.data) then
    line := case when now_at->>'venue' = '' and was_at->>'venue' <> '' then 'The place is no longer set. The host will share the new one.'
                 else 'The place changed. Open the event to see the new one.' end;
  elsif now_at->>'venue' = '' then
    line := case when was_at->>'venue' <> '' then 'The place is no longer set. The host will share the new one.'
                 when now_at->>'city' <> '' then 'The place changed: ' || (now_at->>'city') || '.' end;
  elsif was_at->>'venue' = '' then
    line := 'The place is now set: ' || (now_at->>'venue') || '.';
  elsif now_at->>'city' <> was_at->>'city' then
    line := 'The place changed: ' || concat_ws(', ', now_at->>'venue', nullif(now_at->>'city', '')) || '.';
  elsif now_at->>'venue' <> was_at->>'venue' then
    line := 'The place changed: ' || (now_at->>'venue') || '.';
  else
    line := 'The address changed: ' || concat_ws(', ', now_at->>'venue', nullif(now_at->>'address', '')) || '.';
  end if;
  if line is not null then
    perform public.say_in_event_chat(ev.id, ev.host_id, line);
  end if;
end;
$$;
revoke execute on function public.tell_place(public.events, jsonb) from public, anon, authenticated;

create or replace function public.tell_chat_event_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_on jsonb := public.event_timing(new);
  was_on jsonb;
begin
  insert into public.event_told (event_id, timing) values (new.id, now_on) on conflict (event_id) do nothing;
  if new.starts_on is not null then
    select t.timing into was_on from public.event_told t where t.event_id = new.id for update;
    if was_on is distinct from now_on then
      update public.event_told set timing = now_on where event_id = new.id;
      if was_on->>'from' is not null then
        perform public.say_in_event_chat(new.id, new.host_id, 'The date or time changed: ' || to_char(new.starts_on, 'Dy, FMDD Mon YYYY')
          || case when new.ends_on > new.starts_on then ' to ' || to_char(new.ends_on, 'FMDD Mon YYYY') else '' end
          || case when now_on->>'start' <> '' then ' · ' || (now_on->>'start')
               || case when now_on->>'end' <> '' then ' to ' || (now_on->>'end') else '' end else '' end || '.');
      end if;
    end if;
  end if;
  -- A hidden place is compared when the host-only half is saved (below), right after this
  if not public.event_place_hidden(new.data) then
    perform public.tell_place(new, new.data);
  end if;
  return null;
end;
$$;
revoke execute on function public.tell_chat_event_changed() from public, anon, authenticated;

create trigger events_tell_chat_changed
  after insert or update of data, starts_on, ends_on, status on public.events
  for each row when (new.status in ('published', 'coming', 'soldout'))
  execute function public.tell_chat_event_changed();

-- A hidden place lives in the host-only half; when it changes, say so without naming it
create or replace function public.tell_chat_hidden_place_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev public.events;
begin
  select * into ev from public.events e where e.id = new.event_id;
  if found and ev.status in ('published', 'coming', 'soldout') and public.event_place_hidden(ev.data) and new.data ? 'venue' then
    perform public.tell_place(ev, new.data->'venue');
  end if;
  return null;
end;
$$;
revoke execute on function public.tell_chat_hidden_place_changed() from public, anon, authenticated;

create trigger event_private_tell_chat
  after insert or update of data on public.event_private
  for each row execute function public.tell_chat_hidden_place_changed();

-- Events already listed: start from what they say today
insert into public.event_told (event_id, timing, place)
select e.id, public.event_timing(e),
       case when not public.event_place_hidden(e.data) then public.event_place(e, e.data)
            when p.data ? 'venue' then public.event_place(e, p.data->'venue') end
from public.events e left join public.event_private p on p.event_id = e.id
where e.status in ('published', 'coming', 'soldout');
