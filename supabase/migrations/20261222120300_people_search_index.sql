-- Member search (GET /api/people?q=) matches "contains" on handle and name, which a plain btree index can't help.
-- Trigram indexes let Postgres answer those without reading the whole profiles table as the member list grows.
-- Supabase has pg_trgm; the throwaway Postgres the tests run on doesn't, so missing support only skips the indexes
-- (search still works there, just unindexed).
do $$
begin
  create extension if not exists pg_trgm;
  create index if not exists profiles_handle_trgm on public.profiles using gin (lower(handle) gin_trgm_ops);
  create index if not exists profiles_full_name_trgm on public.profiles using gin (lower(full_name) gin_trgm_ops);
exception when feature_not_supported then
  raise notice 'pg_trgm is not available here; skipping the search indexes';
end $$;
