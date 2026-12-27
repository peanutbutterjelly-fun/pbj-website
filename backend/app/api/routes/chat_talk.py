"""Quick questions and private doubts in a group chat. What each person may see is decided here:

  - a question's counts show to a member once they have answered, or it has closed; who chose what, and the notes, only to the host
  - a doubt is seen only by the person who sent it and by the host

Both stop once the chat closes (7 days after the event) or the event is cancelled."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Response
from psycopg import Connection
from pydantic import BaseModel, Field, field_validator

from app.auth import CurrentUser, LoggedIn
from app.db import get_db

router = APIRouter(prefix="/chats", tags=["chats"])
Db = Annotated[Connection, Depends(get_db)]
Id = Annotated[int, Path(ge=1, le=2**62)]

CHAT_LIFE_DAYS = 7  # the same as CHAT_LIFE_DAYS in frontend/src/chats.js
DOUBT_LIMIT = 3     # doubts one person can send in one chat
QUESTION_LIMIT = 20  # questions a host can ask in one chat


def clean(value: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError("Write something first")
    return value


class QuestionIn(BaseModel):
    text: str = Field(min_length=1, max_length=140)
    options: list[str] = Field(min_length=2, max_length=4)
    allow_note: bool = False

    _text = field_validator("text")(clean)

    @field_validator("options")
    @classmethod
    def short_options(cls, value: list[str]) -> list[str]:
        value = [clean(v) for v in value]
        if any(len(v) > 40 for v in value):
            raise ValueError("Keep each option under 40 characters")
        return value


class AnswerIn(BaseModel):
    choice: int = Field(ge=0, le=3)
    note: str = Field(default="", max_length=140)


class DoubtIn(BaseModel):
    text: str = Field(min_length=1, max_length=160)

    _text = field_validator("text")(clean)


def place(db: Connection, chat_id: UUID, user: CurrentUser, role: str) -> None:
    """You must be in the chat (404 otherwise, so it doesn't reveal the chat exists), and be the host or a member as asked."""
    row = db.execute("select role from public.chat_members where chat_id = %s and user_id = %s", (chat_id, user.id)).fetchone()
    if row is None:
        raise HTTPException(404, "Chat not found")
    if row["role"] != role:
        raise HTTPException(403, "Only the host can do this" if role == "host" else "This is for people going, not the host")


def when(db: Connection, chat_id: UUID) -> dict:
    return db.execute(
        """select e.status = 'cancelled' as cancelled,
                  coalesce(e.ends_on, e.starts_on) + %s < (now() at time zone 'Asia/Kolkata')::date as over
           from public.chats c join public.events e on e.id = c.event_id where c.id = %s""", (CHAT_LIFE_DAYS, chat_id)).fetchone()


def not_over(db: Connection, chat_id: UUID) -> None:
    """A chat closes some days after its event. A cancelled event's host can still write to explain."""
    row = when(db, chat_id)
    if row and row["over"]:
        raise HTTPException(409, "This chat has closed")


def still_open(db: Connection, chat_id: UUID) -> None:
    if when(db, chat_id)["cancelled"]:
        raise HTTPException(409, "This event was cancelled")
    not_over(db, chat_id)


def questions_for(db: Connection, chat_id: UUID, user_id: UUID, host: bool) -> list[dict]:
    """The chat's questions, oldest first, as this person may see them."""
    rows = db.execute(
        "select id, body, options, allow_note, created_at, closed_at from public.chat_questions where chat_id = %s order by id", (chat_id,)).fetchall()
    if not rows:  # most chats never have one
        return []
    answers = db.execute(
        """select a.question_id, a.user_id, a.choice, a.note, p.handle, p.full_name
           from public.chat_answers a join public.chat_questions q on q.id = a.question_id join public.profiles p on p.id = a.user_id
           where q.chat_id = %s order by a.updated_at""", (chat_id,)).fetchall()
    out = []
    for q in rows:
        given = [a for a in answers if a["question_id"] == q["id"]]
        mine = next((a for a in given if a["user_id"] == user_id), None)
        shown = host or mine is not None or q["closed_at"] is not None
        out.append({
            "id": q["id"], "text": q["body"], "options": q["options"], "allow_note": q["allow_note"], "created_at": q["created_at"],
            "open": q["closed_at"] is None,
            "mine": {"choice": mine["choice"], "note": mine["note"]} if mine else None,
            "counts": [sum(a["choice"] == i for a in given) for i in range(len(q["options"]))] if shown else None,
            "answers": [{"handle": a["handle"], "name": a["full_name"], "choice": a["choice"], "note": a["note"]} for a in given] if host else None,
        })
    return out


def doubts_for(db: Connection, chat_id: UUID, user_id: UUID, host: bool) -> list[dict]:
    """Every doubt for the host; only their own for anyone else (who is never told one was set aside)."""
    rows = db.execute(
        """select d.id, d.body, d.status, d.created_at, d.user_id, p.handle, p.full_name
           from public.chat_doubts d join public.profiles p on p.id = d.user_id
           where d.chat_id = %s and (%s or d.user_id = %s) order by d.id""", (chat_id, host, user_id)).fetchall()
    return [{"id": d["id"], "text": d["body"], "created_at": d["created_at"], "mine": d["user_id"] == user_id,
             "status": d["status"] if host or d["status"] != "dismissed" else "sent",
             **({"handle": d["handle"], "name": d["full_name"]} if host else {})} for d in rows]


@router.post("/{chat_id}/questions", status_code=201)
def ask(chat_id: UUID, body: QuestionIn, user: LoggedIn, db: Db) -> dict:
    place(db, chat_id, user, "host")
    still_open(db, chat_id)
    db.execute("select 1 from public.chats where id = %s for update", (chat_id,))  # two taps can't open two questions
    state = db.execute("select count(*) as n, count(*) filter (where closed_at is null) as open from public.chat_questions where chat_id = %s",
                       (chat_id,)).fetchone()
    if state["open"]:
        raise HTTPException(409, "Close the open question first")
    if state["n"] >= QUESTION_LIMIT:
        raise HTTPException(429, "That's a lot of questions for one chat")
    q = db.execute("insert into public.chat_questions (chat_id, body, options, allow_note) values (%s, %s, %s, %s) returning id",
                   (chat_id, body.text, body.options, body.allow_note)).fetchone()
    db.execute("insert into public.messages (chat_id, sender_id, kind, body, question_id) values (%s, %s, 'system', %s, %s)",
               (chat_id, user.id, f"Question from your host: {body.text}", q["id"]))
    return {"id": q["id"]}


@router.post("/{chat_id}/questions/{question_id}/close", status_code=204)
def close(chat_id: UUID, question_id: Id, user: LoggedIn, db: Db) -> Response:
    place(db, chat_id, user, "host")
    done = db.execute("update public.chat_questions set closed_at = coalesce(closed_at, now()) where id = %s and chat_id = %s returning id",
                      (question_id, chat_id)).fetchone()
    if done is None:
        raise HTTPException(404, "Question not found")
    return Response(status_code=204)


@router.put("/{chat_id}/questions/{question_id}/answer", status_code=204)
def answer(chat_id: UUID, question_id: Id, body: AnswerIn, user: LoggedIn, db: Db) -> Response:
    """Answer, or change your answer, while the question is open."""
    place(db, chat_id, user, "member")
    still_open(db, chat_id)
    q = db.execute("select options, allow_note, closed_at from public.chat_questions where id = %s and chat_id = %s for share",
                   (question_id, chat_id)).fetchone()
    if q is None:
        raise HTTPException(404, "Question not found")
    if q["closed_at"] is not None:
        raise HTTPException(409, "This question has closed")
    if body.choice >= len(q["options"]):
        raise HTTPException(422, "Pick one of the options")
    db.execute(
        """insert into public.chat_answers (question_id, user_id, choice, note) values (%s, %s, %s, %s)
           on conflict (question_id, user_id) do update set choice = excluded.choice, note = excluded.note, updated_at = now()""",
        (question_id, user.id, body.choice, body.note.strip() if q["allow_note"] else ""))
    return Response(status_code=204)


@router.post("/{chat_id}/doubts", status_code=201)
def send_doubt(chat_id: UUID, body: DoubtIn, user: LoggedIn, db: Db) -> dict:
    place(db, chat_id, user, "member")
    still_open(db, chat_id)
    # lock my own membership row, so sending several at once can't get past the limit
    db.execute("select 1 from public.chat_members where chat_id = %s and user_id = %s for update", (chat_id, user.id))
    sent = db.execute("select count(*) as n from public.chat_doubts where chat_id = %s and user_id = %s", (chat_id, user.id)).fetchone()["n"]
    if sent >= DOUBT_LIMIT:
        raise HTTPException(429, f"You can ask {DOUBT_LIMIT} questions in one chat")
    doubt = db.execute("insert into public.chat_doubts (chat_id, user_id, body) values (%s, %s, %s) returning id",
                       (chat_id, user.id, body.text)).fetchone()
    tell_host(db, chat_id)
    return doubt


def tell_host(db: Connection, chat_id: UUID) -> None:
    """Rings the host's bell, once until they have seen it: fifty guests with doubts shouldn't mean fifty alerts.
    The doubt's words stay in the chat."""
    chat = db.execute("select host_id, event_id, title from public.chats where id = %s for update", (chat_id,)).fetchone()
    waiting = db.execute("select 1 from public.notifications where user_id = %s and event_id = %s and kind = 'doubt' and read_at is null",
                         (chat["host_id"], chat["event_id"])).fetchone()
    if waiting is None:
        db.execute("insert into public.notifications (user_id, event_id, kind, body) values (%s, %s, 'doubt', %s)",
                   (chat["host_id"], chat["event_id"], f"Someone going has a private question about {chat['title']}."[:300]))


@router.post("/{chat_id}/doubts/{doubt_id}/dismiss", status_code=204)
def dismiss(chat_id: UUID, doubt_id: Id, user: LoggedIn, db: Db) -> Response:
    """The host sets a doubt aside without answering it."""
    place(db, chat_id, user, "host")
    row = db.execute("select 1 from public.chat_doubts where id = %s and chat_id = %s", (doubt_id, chat_id)).fetchone()
    if row is None:
        raise HTTPException(404, "Doubt not found")
    db.execute("update public.chat_doubts set status = 'dismissed' where id = %s and status = 'sent'", (doubt_id,))
    return Response(status_code=204)
