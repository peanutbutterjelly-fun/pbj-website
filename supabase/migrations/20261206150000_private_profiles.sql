-- Settings → Privacy → "Public profile". On (the default): anyone with the link can see the profile page.
-- Off: everyone else sees only the name and photo; the bio, links, counts and attended list stay hidden. The owner always sees all of it.
alter table public.profiles add column public_profile boolean not null default true;
