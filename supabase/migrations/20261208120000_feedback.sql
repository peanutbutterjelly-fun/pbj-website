-- Send feedback (Settings, in For You): what a signed-in member wrote to the team. Read in the back office.
--   feedback   one row per message. Only the server reads or writes it, so nobody can see anyone's feedback from the website.
--              A person's messages are deleted with their account.

create table public.feedback (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  body       text not null check (body ~ '[^[:space:]]' and char_length(body) <= 2000),
  created_at timestamptz not null default now()
);
create index feedback_user_idx on public.feedback (user_id, created_at desc);
alter table public.feedback enable row level security; -- no policy: nobody but the server (database owner) gets in
revoke all on public.feedback from anon, authenticated;
