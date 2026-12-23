-- "Sponsor" joins the profile types, so a sponsor's profile can say so.

alter table public.profiles drop constraint profiles_account_type_values;
alter table public.profiles
  add constraint profiles_account_type_values check (account_type in ('person', 'brand', 'venue', 'community', 'sponsor'));
