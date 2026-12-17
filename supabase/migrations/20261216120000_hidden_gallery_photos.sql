-- Photos a host chose to hide from the Gallery on their own public profile.
-- The photo itself stays in the event's write-up and on the event page; only the Gallery skips it. Safe to run again.

create table if not exists public.hidden_gallery_photos (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  url        text not null check (char_length(url) <= 600),
  created_at timestamptz not null default now(),
  primary key (user_id, url)
);

alter table public.hidden_gallery_photos enable row level security;
revoke all on public.hidden_gallery_photos from anon, authenticated;
