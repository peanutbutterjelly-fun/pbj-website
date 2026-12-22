-- Quick questions and private doubts in an event's group chat. Only the server reads or writes these tables: it decides who
-- sees what (a member never sees another member's doubt, note or choice). Additive: nothing that exists is changed.

create table public.chat_questions (
  id          bigint generated always as identity primary key,
  chat_id     uuid not null references public.chats (id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 140 and btrim(body) <> ''),
  options     text[] not null check (cardinality(options) between 2 and 4),
  allow_note  boolean not null default false,
  created_at  timestamptz not null default now(),
  closed_at   timestamptz
);
create index chat_questions_chat_id_idx on public.chat_questions (chat_id);
-- only one question can be open in a chat at a time
create unique index chat_questions_one_open_idx on public.chat_questions (chat_id) where closed_at is null;

create table public.chat_answers (
  question_id  bigint not null references public.chat_questions (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  choice       smallint not null check (choice between 0 and 3),
  note         text not null default '' check (char_length(note) <= 140),
  updated_at   timestamptz not null default now(),
  primary key (question_id, user_id)
);
create index chat_answers_user_id_idx on public.chat_answers (user_id);

create table public.chat_doubts (
  id          bigint generated always as identity primary key,
  chat_id     uuid not null references public.chats (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 160 and btrim(body) <> ''),
  status      text not null default 'sent' check (status in ('sent', 'answered', 'dismissed')),
  created_at  timestamptz not null default now()
);
create index chat_doubts_chat_id_user_id_idx on public.chat_doubts (chat_id, user_id);
create index chat_doubts_user_id_idx on public.chat_doubts (user_id);

alter table public.chat_questions enable row level security;
alter table public.chat_answers enable row level security;
alter table public.chat_doubts enable row level security;
revoke all on public.chat_questions, public.chat_answers, public.chat_doubts from anon, authenticated;

-- A question also lands in the chat as a line from PBJ, so it reaches members the same way updates do (live, and unread)
alter table public.messages
  add column question_id bigint references public.chat_questions (id) on delete cascade,
  add column from_doubts boolean not null default false;
create index messages_question_id_idx on public.messages (question_id) where question_id is not null;

-- A new doubt also rings the host's bell. The note never carries the doubt's words.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('requested', 'joined', 'accepted', 'declined', 'removed', 'waitlisted', 'spot_open', 'event_alert', 'reminder',
                  'friend_activity', 'comment', 'changed', 'cancelled', 'saved_low', 'saved_soldout', 'saved_ended', 'doubt'));
