-- "I'm going" posts keep the notes picked on the post sheet ("Have a spare ticket", "Can share a ride", or the person's own words).
-- Up to 8 short notes, like vibes on "I went". The buddy flag stays as it is. Safe to run again.

alter table public.posts add column if not exists tags text[] not null default '{}'
  check (cardinality(tags) <= 8 and char_length(array_to_string(tags, '')) <= 320);
