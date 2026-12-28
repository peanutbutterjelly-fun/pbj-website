"""After an event is over, for its host: how it went (numbers only), the guest list to keep, and one thank-you message.

The thank-you goes to the people who were ticked in at the door; if the host never used check-in, to everyone who had a
spot. They get it in the bell (and in the event chat while it is still open, if nobody with a spot missed the event). It can be sent once, in the 30 days after the event, and never for a cancelled event.
The guest list carries names, handles and door codes only: no phone numbers or emails.
"""

from fastapi import APIRouter, HTTPException
from psycopg import Connection
from pydantic import BaseModel, Field, field_validator

from app.api.routes.chats import not_over
from app.api.routes.events import CODE, Db, EventId, TODAY, expire_holds, own_event
from app.auth import LoggedIn

router = APIRouter(prefix="/events", tags=["after the event"])

THANKS_DAYS = 30

COUNTS = """
select count(*) filter (where status in ('going', 'approved', 'requested', 'waitlist', 'declined')) as asked,
       count(*) filter (where status = 'going') as going,
       count(*) filter (where status = 'going' and checked_in_at is not null) as came,
       count(*) filter (where status in ('requested', 'waitlist')) as unanswered
from public.tickets where event_id = %s"""

class ThanksIn(BaseModel):
    body: str = Field(min_length=1, max_length=600)

    @field_validator("body")
    @classmethod
    def not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Write a message")
        return value.strip()


def _days_since(db: Connection, event_id: str) -> int | None:
    """Whole days since the event's last day, in Mumbai time (None when it has no date)."""
    return db.execute(f"select {TODAY} - coalesce(ends_on, starts_on) as days from public.events where id = %s", (event_id,)).fetchone()["days"]


def _summary(db: Connection, ev: dict) -> dict:
    members = db.execute(COUNTS, (ev["id"],)).fetchone()
    came = members["came"]
    # who a thank-you would reach: the people who came, or everyone with a spot if nobody was ticked in
    reach = came or members["going"]
    sent = db.execute("select body, people, sent_at from public.event_thanks where event_id = %s", (ev["id"],)).fetchone()
    days = _days_since(db, ev["id"])
    return {
        "asked": members["asked"],
        "had_spot": members["going"],
        "came": came,
        "used_check_in": came > 0,
        "unanswered": members["unanswered"],
        "reach": reach,
        "thanks": sent,
        "can_thank": sent is None and reach > 0 and ev["status"] != "cancelled" and not ev["hidden"] and days is not None and 0 < days <= THANKS_DAYS,
    }


def finished_event(db: Connection, event_id: str, user: LoggedIn, lock: bool = False) -> dict:
    ev = own_event(db, event_id, user, lock=lock)
    if ev["upcoming"]:
        raise HTTPException(409, "This event isn't over yet")
    return ev


@router.get("/{event_id}/after")
def how_it_went(event_id: EventId, user: LoggedIn, db: Db) -> dict:
    return _summary(db, finished_event(db, event_id, user))


@router.get("/{event_id}/guest-list")
def guest_list(event_id: EventId, user: LoggedIn, db: Db) -> dict:
    """Everyone who had a spot or asked for one, for the host's own records."""
    own_event(db, event_id, user)
    expire_holds(db, event_id)  # an accepted guest who ran out of time no longer has one
    rows = db.execute(
        f"""select coalesce(nullif(btrim(p.full_name), ''), p.handle, 'Someone') as name, p.handle, t.status, 1 as spots,
                   t.checked_in_at, {CODE} as code, t.created_at
            from public.tickets t join public.profiles p on p.id = t.user_id
            where t.event_id = %s and t.status in ('going', 'approved', 'requested', 'waitlist', 'declined')
            order by t.created_at, t.id""", (event_id,)).fetchall()
    return {"people": rows}


@router.post("/{event_id}/thanks", status_code=201)
def send_thanks(event_id: EventId, body: ThanksIn, user: LoggedIn, db: Db) -> dict:
    ev = finished_event(db, event_id, user, lock=True)
    state = _summary(db, ev)
    if state["thanks"]:
        raise HTTPException(409, "You've already sent your thank-you")
    if not state["can_thank"]:
        raise HTTPException(409, "A thank-you can't be sent for this event")
    db.execute("insert into public.event_thanks (event_id, body, people) values (%s, %s, %s)", (event_id, body.body, state["reach"]))
    only_came = state["used_check_in"]
    title = ev["title"]
    # one statement each, however many guests there are
    db.execute(
        """insert into public.notifications (user_id, event_id, kind, body)
           select t.user_id, t.event_id, 'thanks', left(%s, 300) from public.tickets t
           where t.event_id = %s and t.status = 'going' and (not %s or t.checked_in_at is not null)""",
        (f"{title}: {body.body}", event_id, only_came))
    # everyone in the chat would read it there, so it only goes in when it is meant for everyone who had a spot
    chat = db.execute("select id from public.chats where event_id = %s", (event_id,)).fetchone()
    if chat and (not only_came or state["came"] == state["had_spot"]):
        try:
            not_over(db, chat["id"])
        except HTTPException:
            pass  # the chat has closed: the bell and email still carry it
        else:
            db.execute("insert into public.messages (chat_id, sender_id, kind, body) values (%s, %s, 'update', %s)",
                       (chat["id"], user.id, body.body))
    return {"people": state["reach"]}
