-- The host can answer a comment on their event (and a post's writer on their post).
-- One level only: a reply points at a top-level comment, never at another reply (the server checks that).
-- Taking a comment down takes its replies with it.

alter table public.event_comments add column parent_id bigint references public.event_comments (id) on delete cascade;
create index event_comments_parent_idx on public.event_comments (parent_id) where parent_id is not null;
