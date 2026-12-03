-- "Hide my name": people going to the same event can see each other's first name and photo in its group chat.
-- Someone who switches this on is only counted. It sits on the ticket, so it stays if they leave and ask again.
-- The host always sees everyone. Only the backend writes it.
alter table public.tickets add column hidden_from_going boolean not null default false;
