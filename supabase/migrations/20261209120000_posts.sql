-- Posts (issue #126): what members share with "+ > add an event or gem" (I went, I'm going, I'm hosting, Sponty plan).
--   posts           one row per post. Only the server reads or writes it (it checks who may see what), like comments.
--                   Photos are links to the person's own uploads in the existing images bucket (images/<id>/posts/...).
--                   event_id points at a real event when the post is about one; "I'm hosting" and "Sponty plan" posts always
--                   point at the event the post sheet made. Deleting the event keeps the post (the link is just cleared).
--                   hidden_at / hidden_reason: staff took the post down (the same idea as events). Only its author and staff see it.
--                   deleted_at: the author deleted it. The row stays (its words, photos and link blanked) so the hourly post limit
--                   and the daily "someone you follow posted" cap still count it, and staff can still close reports about it.
--                   Deleting an account deletes its posts for good, with their comments and bell notes (posts_forget trigger).
--   reports         members can now report a post too.
-- Comments on a post use the existing event_comments table with post_key 'post:<post id>'.
-- Safe to run again.

create table if not exists public.posts (
  id             uuid primary key default gen_random_uuid(),
  author_id      uuid not null references public.profiles (id) on delete cascade,
  kind           text not null check (kind in ('went', 'going', 'host', 'plan')),
  title          text not null check (char_length(btrim(title)) between 1 and 80),
  body           text not null default '' check (char_length(body) <= 280),
  area           text check (area is null or char_length(area) <= 40),
  rating         text check (rating is null or rating in ('fav', 'rec', 'ok')),
  vibes          text[] not null default '{}' check (cardinality(vibes) <= 3 and char_length(array_to_string(vibes, '')) <= 120),
  buddy          boolean not null default false,
  link           text check (link is null or (char_length(link) <= 500 and link ~ '^https://[^[:space:]"''<>]+$')),
  photos         text[] not null default '{}' check (cardinality(photos) <= 3),
  event_id       text references public.events (id) on delete set null,
  hidden_at      timestamptz,
  hidden_reason  text check (hidden_reason is null or char_length(hidden_reason) <= 300),
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  edited_at      timestamptz
);
create index if not exists posts_feed_idx on public.posts (created_at desc, id desc) where hidden_at is null and deleted_at is null;
create index if not exists posts_author_idx on public.posts (author_id, created_at desc);
create index if not exists posts_event_idx on public.posts (event_id) where event_id is not null;

drop trigger if exists posts_set_updated_at on public.posts;
create trigger posts_set_updated_at before update on public.posts for each row execute function public.set_updated_at();

create index if not exists notifications_post_idx on public.notifications (dedupe_key) where dedupe_key like 'post:%';

-- A post's comments and bell notes have no link to it (they are keyed 'post:<id>'), so they go with it when it is removed for good
create or replace function public.posts_forget() returns trigger language plpgsql set search_path = '' as $$
begin
  delete from public.event_comments where post_key = 'post:' || old.id::text;
  delete from public.notifications where dedupe_key = 'post:' || old.id::text;
  return old;
end $$;
revoke all on function public.posts_forget() from public, anon, authenticated;
drop trigger if exists posts_forget on public.posts;
create trigger posts_forget after delete on public.posts for each row execute function public.posts_forget();

alter table public.posts enable row level security; -- no policy: nobody but the server (database owner) gets in
revoke all on public.posts from anon, authenticated;

alter table public.reports drop constraint if exists reports_target_kind_check;
alter table public.reports add constraint reports_target_kind_check
  check (target_kind in ('event', 'person', 'chat', 'message', 'post'));
