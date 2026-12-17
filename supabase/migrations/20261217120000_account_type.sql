-- What kind of profile this is: a person, a brand, a venue or a community. People pick it themselves, no approval needed.
alter table public.profiles
  add column account_type text not null default 'person',
  add constraint profiles_account_type_values check (account_type in ('person', 'brand', 'venue', 'community'));
