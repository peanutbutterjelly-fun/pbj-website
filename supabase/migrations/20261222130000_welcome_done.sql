-- The first-sign-in welcome steps: when someone finished or skipped them, so they are never asked again on any device.
-- Separate from onboarded_at, which still means "told us their name and what kind of host they are" (hosts only).
-- Only the backend reads and writes it; the website talks to the backend.

alter table public.profiles add column welcome_done_at timestamptz;
