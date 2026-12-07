-- Chat notices about a changed place or time can't be dressed up as a message from PB&J, and a staff-hidden event says nothing.
--   * Words the host typed (the venue, city, address) are put in quotes after "The host changed ...", on one line and
--     cut to 80 characters, so a venue like "X. PB&J SUPPORT: your ticket is suspended" can't pass as our own notice.
--   * A start or end time is only shown when it is a real time (digits), never whatever text was saved in its place.
--   * While staff have hidden an event, its guests are told nothing. What changed meanwhile is told once it is shown again.

-- The host's own words, quoted, on one line and at most 80 characters (an ellipsis shows it was cut)
create or replace function public.host_words(t text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '“' || case when char_length(w) > 80 then rtrim(left(w, 79)) || '…' else w end || '”'
  from (select btrim(regexp_replace(coalesce(t, ''), '[[:space:][:cntrl:]]+', ' ', 'g')) as w) s;
$$;
revoke execute on function public.host_words(text) from public, anon, authenticated;

-- A time like "21:30", or '' when it isn't set (or isn't a time)
create or replace function public.event_clock(t jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when coalesce(t->>'h', '') ~ '^[0-9]{1,2}$' and coalesce(t->>'m', '') ~ '^[0-9]{1,2}$'
              then (t->>'h') || ':' || (t->>'m') else '' end;
$$;
revoke execute on function public.event_clock(jsonb) from public, anon, authenticated;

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
    line := case when was_at->>'venue' <> '' or now_at->>'city' = '' then 'The place is no longer set. The host will share the new one.'
                 else 'The host changed the place to: ' || public.host_words(now_at->>'city') end;
  elsif was_at->>'venue' = '' then
    line := 'The host set the place to: ' || public.host_words(now_at->>'venue');
  elsif now_at->>'city' <> was_at->>'city' then
    line := 'The host changed the place to: ' || public.host_words(concat_ws(', ', now_at->>'venue', nullif(now_at->>'city', '')));
  elsif now_at->>'venue' <> was_at->>'venue' then
    line := 'The host changed the place to: ' || public.host_words(now_at->>'venue');
  else
    line := 'The host changed the address to: ' || public.host_words(concat_ws(', ', now_at->>'venue', nullif(now_at->>'address', '')));
  end if;
  perform public.say_in_event_chat(ev.id, ev.host_id, line);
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
      perform public.say_in_event_chat(new.id, new.host_id,
        case when was_on->>'from' is null then 'The host set the date: ' else 'The host changed the date or time: ' end || to_char(new.starts_on, 'Dy, FMDD Mon YYYY')
          || case when new.ends_on > new.starts_on then ' to ' || to_char(new.ends_on, 'FMDD Mon YYYY') else '' end
          || case when now_on->>'start' <> '' then ' · ' || (now_on->>'start')
               || case when now_on->>'end' <> '' then ' to ' || (now_on->>'end') else '' end else '' end || '.');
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

-- Not while staff have hidden it; showing it again tells what changed meanwhile
drop trigger events_tell_chat_changed on public.events;
create trigger events_tell_chat_changed
  after insert or update of data, starts_on, ends_on, status, hidden_at on public.events
  for each row when (new.status in ('published', 'coming', 'soldout') and new.hidden_at is null)
  execute function public.tell_chat_event_changed();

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
  if found and ev.status in ('published', 'coming', 'soldout') and ev.hidden_at is null
     and public.event_place_hidden(ev.data) and new.data ? 'venue' then
    perform public.tell_place(ev, new.data->'venue');
  end if;
  return null;
end;
$$;
revoke execute on function public.tell_chat_hidden_place_changed() from public, anon, authenticated;
