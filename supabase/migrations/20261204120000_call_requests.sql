-- Pilot host calls. A person asks for one with profiles.wants_call; the team works through the requests in the back office.
--   profiles.call_when     when they'd like it: 'evening' (weekday evening) or 'weekend', or nothing
--   call_requests          the team's side: when it was asked, where it stands and a private note.
--                          Only the backend reads or writes it, so a person can never see the note.

alter table public.profiles add column call_when text check (call_when in ('evening', 'weekend'));

create table public.call_requests (
  user_id       uuid primary key references public.profiles (id) on delete cascade,
  requested_at  timestamptz not null default now(),
  status        text not null default 'new' check (status in ('new', 'contacted', 'booked', 'done')),
  note          text check (char_length(note) <= 500),
  updated_at    timestamptz not null default now()
);
alter table public.call_requests enable row level security;
revoke all on public.call_requests from anon, authenticated;

-- Asking (again) puts the request at the back of the queue as new. The note is kept, so the team remembers last time.
create or replace function public.track_call_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.wants_call and (tg_op = 'INSERT' or not old.wants_call) then
    insert into public.call_requests (user_id) values (new.id)
    on conflict (user_id) do update set requested_at = now(), status = 'new', updated_at = now();
  end if;
  return null;
end;
$$;
revoke execute on function public.track_call_request() from public, anon, authenticated;

create trigger profiles_track_call_request
  after insert or update of wants_call on public.profiles
  for each row execute function public.track_call_request();

-- People who had already asked before this list existed
insert into public.call_requests (user_id, requested_at)
select id, updated_at from public.profiles where wants_call;
