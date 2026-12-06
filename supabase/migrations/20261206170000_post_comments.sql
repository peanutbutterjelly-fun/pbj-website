-- Comments on posts: the same table as event comments, with a post_key instead of an event_id.
--   'post:t3'                     one of the shared sample posts on For you (everyone sees the same comments)
--   'mine:<person id>:<post id>'  one of a person's own posts, which only they can see for now (posts are kept on their device)
-- Exactly one of event_id and post_key is set.

alter table public.event_comments alter column event_id drop not null;
alter table public.event_comments add column post_key text check (char_length(post_key) between 3 and 90);
alter table public.event_comments add constraint event_comments_one_subject check ((event_id is null) <> (post_key is null));
create index event_comments_post_idx on public.event_comments (post_key, id desc) where post_key is not null;
