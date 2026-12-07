-- Settings → Privacy → "Public profile". On (the default): anyone with the link can see the profile page.
-- Off: everyone else sees only the name and photo; the bio, links, counts and attended list stay hidden. The owner always sees all of it.
alter table public.profiles add column public_profile boolean not null default true;

-- The same rule in the database, since signed-in people can read some tables straight from Supabase.
-- Is this person's profile public? (Security definer: profiles are otherwise readable only by their owner.)
create or replace function public.is_public_profile(person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.public_profile from public.profiles p where p.id = person), false);
$$;

-- "I went" notes: yourself always; anyone else only when the profile is public AND the attended-list choice allows it.
create or replace function public.can_see_attended(owner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) = owner
    or exists (
      select 1 from public.profiles p
      where p.id = owner and p.public_profile
        and (p.attended_visibility = 'public'
          or (p.attended_visibility = 'followers'
              and exists (select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.followee_id = owner)))
    );
$$;

-- Who follows whom: your own rows (either side) always; anyone else's only when both people have public profiles,
-- so a private member's follower and following lists can't be read. Counts and lists for others come from the server.
drop policy "read follows" on public.follows;
create policy "read follows" on public.follows for select to authenticated
  using ((select auth.uid()) in (follower_id, followee_id)
    or (public.is_public_profile(follower_id) and public.is_public_profile(followee_id)));

-- Only signed-in people need these two checks (the rules above, and the "I went" rule, are for signed-in readers, and a rule
-- runs with the reader's own rights). Signed-out visitors can't call them to probe who is public or who follows whom;
-- the server (database owner) still can.
revoke execute on function public.is_public_profile(uuid), public.can_see_attended(uuid) from public, anon;
grant execute on function public.is_public_profile(uuid), public.can_see_attended(uuid) to authenticated;
