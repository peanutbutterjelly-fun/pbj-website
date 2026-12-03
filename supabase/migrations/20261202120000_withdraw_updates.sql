-- A host can withdraw an update sent by mistake.
--   messages.retracted_at   set when it was withdrawn. The text members can read is replaced at the same moment, so it
--                           can't be read back, not even with the website's own database connection.
--   withdrawn_messages      the original text, for PB&J staff only (a withdrawn message can still have been reported).
--                           Only the backend reads or writes it.

alter table public.messages add column retracted_at timestamptz;

create table public.withdrawn_messages (
  message_id  bigint primary key references public.messages (id) on delete cascade,
  body        text not null
);
alter table public.withdrawn_messages enable row level security;
revoke all on public.withdrawn_messages from anon, authenticated;
