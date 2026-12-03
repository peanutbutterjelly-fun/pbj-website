-- "Who's going": people going to the same event can see each other's first name in its group chat, only if they choose
-- to show it. Everyone starts hidden (they are only counted), and so does everyone who already has a ticket.
-- It sits on the ticket, so the choice stays if they leave and ask again.
-- The host always sees everyone. Only the backend writes it.
alter table public.tickets add column hidden_from_going boolean not null default true;
