"""Group chats: read one, mark it read, and (for the host only) post an update or withdraw one. Only members of a chat can see it.
People are shown by name, handle and photo, never by their account id."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path
from psycopg import Connection
from pydantic import BaseModel, Field, field_validator

from app.api.routes.chat_talk import doubts_for, not_over, questions_for
from app.auth import CurrentUser, LoggedIn
from app.db import get_db
from app.notifier import friend_planning

router = APIRouter(prefix="/chats", tags=["chats"])
Db = Annotated[Connection, Depends(get_db)]


class HiddenIn(BaseModel):
    hidden: bool


class UpdateIn(BaseModel):
    body: str = Field(min_length=1, max_length=600)
    answers: list[int] = Field(default_factory=list, max_length=100)  # doubts this update answers

    @field_validator("body")
    @classmethod
    def not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Write something first")
        return value.strip()


def membership(db: Connection, chat_id: UUID, user: CurrentUser) -> dict:
    """This person's place in the chat, or 404 (a chat you're not in doesn't reveal that it exists)."""
    row = db.execute("select role, last_read_at from public.chat_members where chat_id = %s and user_id = %s", (chat_id, user.id)).fetchone()
    if row is None:
        raise HTTPException(404, "Chat not found")
    return row


@router.get("/{chat_id}")
def read_chat(chat_id: UUID, user: LoggedIn, db: Db, after: int | None = None) -> dict:
    """The chat and its messages (the latest 100, oldest first). Send `after` (a message id) to get only newer ones.
    `people` is who else is going, by first name only; guests get just the people who chose to show theirs, the host gets
    everyone. No photos: their links hold the account id and lead to the public profile. `hidden` is my own choice (true
    until I show my name)."""
    me = membership(db, chat_id, user)
    chat = db.execute(
        """select c.id, c.title, c.event_id, e.status as event_status, hp.full_name as host_name, hp.handle as host_handle,
                  hp.avatar_url as host_avatar, (select count(*) from public.chat_members x where x.chat_id = c.id) as members
           from public.chats c join public.events e on e.id = c.event_id join public.profiles hp on hp.id = c.host_id
           where c.id = %s""",
        (chat_id,),
    ).fetchone()
    base = """select m.id, m.kind, m.body, m.created_at, m.retracted_at, m.question_id, m.from_doubts, p.full_name as sender_name, p.handle as sender_handle, p.avatar_url as sender_avatar
              from public.messages m join public.profiles p on p.id = m.sender_id where m.chat_id = %s"""
    if after is None:
        rows = list(reversed(db.execute(base + " order by m.id desc limit 100", (chat_id,)).fetchall()))
    else:
        rows = db.execute(base + " and m.id > %s order by m.id limit 100", (chat_id, after)).fetchall()
    people = db.execute(
        """select p.full_name
           from public.chat_members m join public.profiles p on p.id = m.user_id
           join public.tickets t on t.event_id = %s and t.user_id = m.user_id
           where m.chat_id = %s and m.role = 'member' and m.user_id <> %s and t.status = 'going' and (%s or not t.hidden_from_going)
           order by m.joined_at, m.user_id limit 100""",
        (chat["event_id"], chat_id, user.id, me["role"] == "host"),
    ).fetchall()
    # first name only: split() cuts at any kind of space (tabs and non-breaking ones too), so a surname never slips through
    people = [{"name": next(iter((p["full_name"] or "").split()), "Someone")} for p in people]
    mine = db.execute("select hidden_from_going from public.tickets where event_id = %s and user_id = %s", (chat["event_id"], user.id)).fetchone()
    return {**chat, "role": me["role"], "last_read_at": me["last_read_at"], "messages": rows,
            "people": people, "hidden": bool(mine and mine["hidden_from_going"]),
            "questions": questions_for(db, chat_id, user.id, me["role"] == "host"),
            "doubts": doubts_for(db, chat_id, user.id, me["role"] == "host")}


@router.put("/{chat_id}/hidden")
def hide_my_name(chat_id: UUID, body: HiddenIn, user: LoggedIn, db: Db) -> dict:
    """Show my first name to the others going, or hide it again. The host still sees everyone."""
    membership(db, chat_id, user)
    done = db.execute(
        """update public.tickets t set hidden_from_going = %s from public.chats c
           where c.id = %s and t.event_id = c.event_id and t.user_id = %s returning t.id""",
        (body.hidden, chat_id, user.id),
    ).fetchone()
    if done is None:
        raise HTTPException(404, "You don't have a ticket for this one")
    if not body.hidden:
        event_id = db.execute("select event_id from public.chats where id = %s", (chat_id,)).fetchone()["event_id"]
        friend_planning(db, user.id, event_id)  # friends going too hear it now (once)
    return {"hidden": body.hidden}


@router.post("/{chat_id}/read")
def mark_read(chat_id: UUID, user: LoggedIn, db: Db) -> dict:
    membership(db, chat_id, user)
    db.execute("update public.chat_members set last_read_at = now() where chat_id = %s and user_id = %s", (chat_id, user.id))
    return {"ok": True}


@router.post("/{chat_id}/updates", status_code=201)
def post_update(chat_id: UUID, body: UpdateIn, user: LoggedIn, db: Db) -> dict:
    """The host posts an update. Everyone in the chat gets it the moment it is saved."""
    me = membership(db, chat_id, user)
    if me["role"] != "host":
        raise HTTPException(403, "Only the host can post updates here")
    not_over(db, chat_id)
    answered = []
    if body.answers:
        answered = db.execute("update public.chat_doubts set status = 'answered' where chat_id = %s and id = any(%s) and status = 'sent' returning id",
                              (chat_id, body.answers)).fetchall()
    return db.execute(
        """insert into public.messages (chat_id, sender_id, kind, body, from_doubts) values (%s, %s, 'update', %s, %s)
           returning id, kind, body, created_at""",
        (chat_id, user.id, body.body, bool(answered)),
    ).fetchone()


WITHDRAWN = "This update was withdrawn."  # what is left where the text was


@router.delete("/{chat_id}/updates/{message_id}")
def withdraw_update(chat_id: UUID, message_id: Annotated[int, Path(ge=1)], user: LoggedIn, db: Db) -> dict:
    """The host withdraws an update sent by mistake. Members see that something was withdrawn, never the text; PBJ staff
    keep the original. Safe to repeat."""
    me = membership(db, chat_id, user)
    if me["role"] != "host":
        raise HTTPException(403, "Only the host can withdraw updates here")
    m = db.execute("select body, retracted_at from public.messages where id = %s and chat_id = %s and kind = 'update' for update",
                   (message_id, chat_id)).fetchone()
    if m is None:
        raise HTTPException(404, "Update not found")
    if m["retracted_at"] is None:
        db.execute("insert into public.withdrawn_messages (message_id, body) values (%s, %s)", (message_id, m["body"]))
        db.execute("update public.messages set body = %s, retracted_at = now() where id = %s", (WITHDRAWN, message_id))
    return {"withdrawn": True}
