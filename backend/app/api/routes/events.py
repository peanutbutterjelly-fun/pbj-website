"""Free tickets (RSVPs) for the events hosts make in the dashboard, and the host's guest list.

The events themselves are made, edited, published and cancelled by the host in the dashboard, straight through Supabase
(public.events, see supabase/migrations/…_events.sql). This file only reads them:
  - status: guests can ask for a ticket only while it is "published". "coming" (bookings not open yet) and "soldout"
    (bookings closed) stay listed but take no new asks; the host can still accept requests that are waiting.
  - hidden: staff took the event off the site (the back office, admin.py). It takes no asks and only its host sees it.
  - dates: nothing is given for an event whose last day (ends_on, else starts_on) has passed, in Mumbai time.
  - data.type: "guestlist" (a Sponty plan) means the planner decides who joins, so "I'm in" makes a request that is never
    let in automatically. The planner can switch on auto_approve ("first come, first served"): then asks are let in at
    once while spots last. A full plan takes asks onto a waiting list, in the order people asked. "exclusive" and "open"
    give the ticket at once (and say "full" when there are no spots).
  - data.approveGuests: the host of any other event approves each guest too. A free ticket is theirs once accepted. A paid
    one becomes "approved": the spot is held for 24 hours for them to pay (payments will turn it into "going").
  - data.tickets: the free tickets ("paid" not set, enabled, status Live) and their quantities are the spots.
    Paid tickets can only be asked for where the host approves guests, and only once payments are switched on.
Getting a ticket (or being accepted) joins the event's group chat, which opens with its host when the first guest gets in.
People are told what happens to their ask (and planners about new asks) through public.notifications (see mine.py).
At the door the host ticks guests in by name or by the 8-character code on their ticket.
"""

from datetime import date, datetime, time, timedelta
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Path
from psycopg import Connection
from pydantic import BaseModel, Field

from app import payments
from app.auth import CurrentUser, LoggedIn, OptionalUser
from app.db import get_db
from app.notifier import friend_planning

router = APIRouter(prefix="/events", tags=["events"])
Db = Annotated[Connection, Depends(get_db)]
EventId = Annotated[str, Path(pattern=r"^[a-z0-9-]{3,40}$")]

OPEN = ("published",)  # guests can ask
LISTED = ("published", "coming", "soldout")  # on the Events page; the host can still let waiting people in
TODAY = "(now() at time zone 'Asia/Kolkata')::date"
PAY_HOURS = 24  # how long an accepted guest has to pay
MUMBAI = ZoneInfo("Asia/Kolkata")

FACTS = f"""select id, host_id, status, auto_approve, data->>'type' as type, data->'tickets' as tickets, starts_on, coalesce(data->>'approveGuests', '') = 'true' as approve_guests, left(coalesce(nullif(btrim(data->>'title'), ''), 'Event chat'), 120) as title,
                   coalesce(coalesce(ends_on, starts_on) >= {TODAY}, false) or coalesce(data->>'postponed', '') = 'true' as upcoming,
                   coalesce(data->>'postponed', '') = 'true' as postponed,
                   coalesce(coalesce(ends_on, starts_on) >= (now() at time zone 'Asia/Kolkata' - interval '6 hours')::date, true) as door_open, hidden_at is not null as hidden
            from public.events where id = %s"""


# The code on a guest's ticket that the host can type at the door: the first 8 characters of the ticket's id.
CODE = "upper(left(replace(t.id::text, '-', ''), 8))"


class TicketIn(BaseModel):
    note: str | None = Field(default=None, max_length=140)  # why they'd like to join (the host reads it)
    ticket: str | None = Field(default=None, max_length=200)  # which ticket, where the host approves guests


class AutoApproveIn(BaseModel):
    on: bool


class CheckInIn(BaseModel):
    code: str = Field(min_length=8, max_length=12)


def facts(db: Connection, event_id: str, lock: bool = False) -> dict | None:
    """What the backend needs to know about an event. With lock, two people can't grab the last spot at the same time."""
    return db.execute(FACTS + (" for update" if lock else ""), (event_id,)).fetchone()


def _qty(value) -> int:
    try:
        n = int(str(value).strip())
    except ValueError:
        return 0
    return max(n, 0)


def on_sale(tickets) -> list[dict]:
    return [t for t in (tickets if isinstance(tickets, list) else []) if isinstance(t, dict)
            and t.get("enabled") is not False and (t.get("status") or "Live") == "Live"]


def spots(tickets, paid: bool = False) -> int | None:
    """How many free (or paid) tickets the host listed; None when there are none of that kind."""
    found = [t for t in on_sale(tickets) if bool(t.get("paid")) == paid]
    return sum(_qty(t.get("qty")) for t in found) if found else None


def needs_approval(ev: dict) -> bool:
    """The host of an ordinary (not Sponty) event switched on "Approve guests"."""
    return ev["approve_guests"] and ev["type"] != "guestlist"


def total_spots(ev: dict, with_paid: bool) -> int | None:
    free, paid = spots(ev["tickets"]), spots(ev["tickets"], True) if with_paid else None
    return free if paid is None else paid + (free or 0)


def held_count(db: Connection, event_id: str, paid: bool = False) -> int:
    """Spots taken: going, plus accepted guests who still have time to pay. Free and paid tickets are counted apart."""
    return db.execute("select count(*) as n from public.tickets where event_id = %s and status in ('going', 'approved') and to_pay = %s",
                      (event_id, paid)).fetchone()["n"]


def expire_holds(db: Connection, event_id: str | None = None) -> int:
    """Accepted but not paid in time: the spot goes back (they can ask again) and they're told. No event: all of them."""
    return db.execute(
        """with gone as (
             update public.tickets set status = 'cancelled' where (%s::text is null or event_id = %s) and status = 'approved'
               and coalesce(pay_by, decided_at + make_interval(hours => %s)) < now()
             returning id, user_id, event_id, pay_by)
           insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
           select g.user_id, g.event_id, 'removed', left('Your time to pay for ' || public.host_words(e.data->>'title')
                    || ' is up, so the spot was released.' || case when e.status = 'published' then ' You can ask again.' else '' end, 300),
                  'lapsed:' || g.id || ':' || coalesce(extract(epoch from g.pay_by)::bigint, 0)
           from gone g join public.events e on e.id = g.event_id
           where e.status in ('published', 'coming', 'soldout') and e.hidden_at is null  -- "ask again" makes no sense otherwise
           on conflict do nothing""", (event_id, event_id, PAY_HOURS)).rowcount


def pay_deadline(starts_on: date | None) -> datetime:
    """24 hours from now, but not running into the event day. Never less than 2 hours, so someone accepted late the night
    before (or on the day) still has time to pay."""
    now = datetime.now(MUMBAI)
    by = now + timedelta(hours=PAY_HOURS)
    if starts_on:
        by = min(by, max(datetime.combine(starts_on, time(), MUMBAI), now + timedelta(hours=2)))
    return by


def confirm_payment(db: Connection, event_id: str, ticket_id: UUID) -> str:
    """A guest's payment arrived: their held spot is confirmed and they join the chat. For the payment company's webhook to
    call once it has checked the message is genuine and the amount is right. There is no web address for it on purpose.
    Safe to repeat. Money that arrives after the spot has gone is marked to be refunded. Returns "going" or "refund"."""
    ev = facts(db, event_id, lock=True)
    expire_holds(db, event_id)
    t = db.execute("select user_id, status, paid_at, refund_due_at from public.tickets where id = %s and event_id = %s and to_pay for update",
                   (ticket_id, event_id)).fetchone()
    if ev is None or t is None:
        raise HTTPException(404, "No paid request to confirm")
    if t["paid_at"] is not None:
        return "refund" if t["refund_due_at"] else "going"
    if t["status"] != "approved" or ev["status"] not in LISTED or ev["hidden"] or not ev["upcoming"] or ev["postponed"]:
        db.execute("""update public.tickets set paid_at = now(), refund_due_at = now(),
                      status = case when status = 'approved' then 'cancelled' else status end where id = %s""", (ticket_id,))
        notify(db, t["user_id"], "removed", event_id, f"Your payment for {ev['title']} arrived after your spot had gone. You'll be refunded in full.")
        return "refund"
    db.execute("update public.tickets set status = 'going', paid_at = now() where id = %s", (ticket_id,))
    join_chat(db, ev, t["user_id"])
    friend_planning(db, t["user_id"], event_id)
    notify(db, t["user_id"], "accepted", event_id, f"Payment received. You're in for {ev['title']}.")
    return "going"


def open_chat(db: Connection, ev: dict) -> UUID:
    """The event's group chat, made the first time with the host in it."""
    chat = db.execute(
        "insert into public.chats (event_id, host_id, title) values (%s, %s, %s) on conflict (event_id) do nothing returning id",
        (ev["id"], ev["host_id"], ev["title"]),
    ).fetchone()
    if chat is None:
        return db.execute("select id from public.chats where event_id = %s", (ev["id"],)).fetchone()["id"]
    db.execute("insert into public.chat_members (chat_id, user_id, role) values (%s, %s, 'host') on conflict do nothing", (chat["id"], ev["host_id"]))
    db.execute(
        "insert into public.messages (chat_id, sender_id, kind, body) values (%s, %s, 'system', %s)",
        (chat["id"], ev["host_id"], "This is the group chat for this event. Only the host posts here, and updates arrive the moment they are sent."),
    )
    return chat["id"]


def join_chat(db: Connection, ev: dict, user_id: UUID) -> UUID:
    chat_id = open_chat(db, ev)
    db.execute("insert into public.chat_members (chat_id, user_id, role) values (%s, %s, 'member') on conflict do nothing", (chat_id, user_id))
    return chat_id


def leave_chat(db: Connection, event_id: str, user_id: UUID) -> None:
    db.execute(
        "delete from public.chat_members where user_id = %s and role = 'member' and chat_id in (select id from public.chats where event_id = %s)",
        (user_id, event_id),
    )


def notify(db: Connection, user_id: UUID, kind: str, event_id: str, body: str, actor: UUID | None = None) -> None:
    if kind in ("requested", "joined") and not db.execute("select notify_requests from public.profiles where id = %s",
                                                          (user_id,)).fetchone()["notify_requests"]:
        return  # the planner switched "Join requests" off in Settings
    # One bell note ever per asker and event: asking, cancelling and asking again cannot flood the planner
    # (the requests list itself always shows the current asks; this only stops repeat bell rows).
    dedupe = f"{kind}:{event_id}:{actor}" if kind in ("requested", "joined") and actor else None
    db.execute("insert into public.notifications (user_id, event_id, kind, body, actor_id, dedupe_key) values (%s, %s, %s, %s, %s, %s) on conflict do nothing",
               (user_id, event_id, kind, body[:300], actor, dedupe))


def name_of(db: Connection, user_id: UUID) -> str:
    row = db.execute("select coalesce(nullif(btrim(full_name), ''), handle, 'Someone') as name from public.profiles where id = %s",
                     (user_id,)).fetchone()
    return (row["name"] if row else "Someone")[:60]


def fill_spots(db: Connection, ev: dict) -> None:
    """A Sponty plan's spots changed (someone left or was removed, or the planner switched on auto-approve). With
    auto-approve, waiting asks are let in, oldest first, while spots last, and requests that don't fit move to the
    waiting list. Without it, nobody is let in: people at the front of the waiting list become requests the planner
    decides, one per free spot. Everyone moved is told. Call with the event row locked."""
    if ev["type"] != "guestlist" or ev["status"] not in LISTED or not ev["upcoming"]:
        return
    cap = spots(ev["tickets"])
    if cap is None:
        return
    left = cap - held_count(db, ev["id"])
    title = ev["title"]
    if ev["auto_approve"]:
        waiting = db.execute("""select id, user_id, status from public.tickets where event_id = %s and status in ('requested', 'waitlist')
                                order by created_at, id""", (ev["id"],)).fetchall()
        fits = max(left, 0)
        let_in, rest = waiting[:fits], [t for t in waiting[fits:] if t["status"] == "requested"]
        if let_in:
            move_tickets(db, let_in, "going", decided=True)
            db.execute("insert into public.chat_members (chat_id, user_id, role) select %s, u, 'member' from unnest(%s::uuid[]) as u on conflict do nothing",
                       (open_chat(db, ev), [t["user_id"] for t in let_in]))
            tell_all(db, let_in, "accepted", ev["id"], f"You're in for {title}.")
        if rest:
            move_tickets(db, rest, "waitlist")
            tell_all(db, rest, "waitlisted", ev["id"], f"{title} is full, so you're on the waiting list. We'll tell you if a spot opens.")
        return
    if left <= 0:
        return
    front = db.execute("select id, user_id from public.tickets where event_id = %s and status = 'waitlist' order by created_at, id limit %s",
                       (ev["id"], left)).fetchall()
    if front:
        move_tickets(db, front, "requested")
        tell_all(db, front, "spot_open", ev["id"], f"A spot opened in {title}. The planner will look at your request.")


def move_tickets(db: Connection, tickets: list[dict], status: str, decided: bool = False) -> None:
    """Changes many tickets with one query (the event is locked meanwhile, so it must be quick)."""
    db.execute(f"update public.tickets set status = %s{', decided_at = now()' if decided else ''} where id = any(%s)",
               (status, [t["id"] for t in tickets]))


def tell_all(db: Connection, tickets: list[dict], kind: str, event_id: str, body: str) -> None:
    """The same bell note to each of these ticket holders, in their order."""
    db.execute("insert into public.notifications (user_id, event_id, kind, body) select u, %s, %s, %s from unnest(%s::uuid[]) as u",
               (event_id, kind, body[:300], [t["user_id"] for t in tickets]))


def my_chat(db: Connection, event_id: str, user_id: UUID) -> UUID | None:
    row = db.execute(
        "select c.id from public.chats c join public.chat_members m on m.chat_id = c.id where c.event_id = %s and m.user_id = %s",
        (event_id, user_id),
    ).fetchone()
    return row["id"] if row else None


@router.get("/{event_id}/rsvp")
def rsvp_state(event_id: EventId, db: Db, user: OptionalUser) -> dict:
    """For the event page: spots left, whether guests can ask now, and (when signed in) my ticket and chat."""
    ev = facts(db, event_id)
    if ev is None or (ev["status"] == "draft" or ev["hidden"]) and (user is None or user.id != ev["host_id"]):
        raise HTTPException(404, "Event not found")
    expire_holds(db, event_id)
    sponty, approve = ev["type"] == "guestlist", needs_approval(ev)
    cap = total_spots(ev, approve)
    # one pass over the event's tickets for all three numbers (the event page is the busiest public page);
    # checked_in is a number only, never names (the page shows it as the real turnout)
    counts = db.execute(
        """select count(*) filter (where status = 'going') as going,
                  count(*) filter (where status = 'approved') as paying,
                  count(*) filter (where status = 'waitlist') as waiting,
                  count(*) filter (where status = 'going' and checked_in_at is not null) as checked_in
           from public.tickets where event_id = %s""", (event_id,)).fetchone()
    going, waiting, checked_in = counts["going"], counts["waiting"], counts["checked_in"]
    # how many members tapped "I went" (a number only, never names, so a private attended list stays private). None for a cancelled event.
    said_went = 0 if ev["status"] == "cancelled" else db.execute(
        "select count(*) as n from public.attendances where event_id = %s", (event_id,)).fetchone()["n"]
    me = None
    if user is not None:
        t = db.execute(f"select t.status, t.created_at, t.date_reply, t.decided_at, t.pay_by, t.ticket_name, t.to_pay, {CODE} as code from public.tickets t where t.event_id = %s and t.user_id = %s", (event_id, user.id)).fetchone()
        me = {"is_host": user.id == ev["host_id"], "ticket": t["status"] if t else None, "chat_id": my_chat(db, event_id, user.id),
              # the door code comes along so the website needn't fetch every ticket just to show it.
              # A Sponty plan's guests never see codes (its door is name-only), and a cancelled event has no door.
              "code": t["code"] if t and t["status"] == "going" and not sponty and ev["status"] != "cancelled" else None,
              # the date moved since they booked, and they haven't said whether they can still come
              "ask_date": bool(t) and t["status"] in ("going", "approved", "requested", "waitlist") and t["date_reply"] == "asked" and not ev["postponed"]}
        if t:
            me["to_pay"] = t["to_pay"]
        if t and t["status"] == "cancelled" and t["pay_by"]:  # did they run out of time (rather than give the spot up)?
            me["lapsed"] = db.execute(
                """select 1 from public.notifications n join public.tickets k on n.dedupe_key = 'lapsed:' || k.id || ':' || extract(epoch from k.pay_by)::bigint
                   where k.event_id = %s and k.user_id = %s and n.user_id = k.user_id""", (event_id, user.id)).fetchone() is not None
        if t and t["status"] == "approved":
            me["ticket_name"], me["pay_by"] = t["ticket_name"], t["pay_by"] or t["decided_at"] + timedelta(hours=PAY_HOURS)
        if user.id == ev["host_id"]:
            me["date_replies"] = db.execute(
                "select count(*) filter (where date_reply = 'yes') as yes, count(*) filter (where date_reply = 'asked') as waiting "
                "from public.tickets where event_id = %s and status in ('going', 'approved', 'requested', 'waitlist')", (event_id,)).fetchone()
        if t and t["status"] == "waitlist":  # 1 = next in line
            me["waitlist_position"] = db.execute(
                "select count(*) as n from public.tickets where event_id = %s and status = 'waitlist' and created_at <= %s",
                (event_id, t["created_at"])).fetchone()["n"]
    return {
        "open": ev["status"] in OPEN and ev["upcoming"] and not ev["postponed"] and cap is not None,
        "approval": approve or (sponty and not ev["auto_approve"]),  # the host approves each person
        "auto_approve": sponty and ev["auto_approve"],  # first come, first served
        "waitlist": sponty,  # a full plan still takes asks, onto its waiting list
        "going": going,
        "checked_in": checked_in,
        "said_went": said_went,
        "waiting": waiting,
        "spots_left": None if cap is None else max(cap - going - counts["paying"], 0),
        "me": me,
    }


VENUE_FIELDS = ("venue", "venueAddress", "venueLat", "venueLon")


@router.get("/{event_id}/venue")
def exact_venue(event_id: EventId, user: LoggedIn, db: Db) -> dict:
    """The exact place of an event whose host chose "share the location after booking" (or a women-only event). The database
    keeps it in the host-only private half; only the host and people holding a ticket get it here."""
    ev = facts(db, event_id)
    if ev is None or (ev["status"] == "draft" or ev["hidden"]) and user.id != ev["host_id"]:
        raise HTTPException(404, "Event not found")
    if user.id != ev["host_id"]:
        t = db.execute("select status from public.tickets where event_id = %s and user_id = %s", (event_id, user.id)).fetchone()
        if t is None or t["status"] != "going":
            raise HTTPException(403, "The exact place is shared once you have a ticket")
    row = db.execute(
        "select coalesce(p.data->'venue', '{}'::jsonb) as private, e.data as public from public.events e "
        "left join public.event_private p on p.event_id = e.id where e.id = %s", (event_id,)).fetchone()
    found = {k: row["private"].get(k, row["public"].get(k)) for k in VENUE_FIELDS}
    return {k: v for k, v in found.items() if v not in (None, "")}


@router.put("/{event_id}/ticket")
def get_ticket(event_id: EventId, user: LoggedIn, db: Db, body: TicketIn | None = None) -> dict:
    """Ask for a ticket. Where the host approves guests this records a request. For a Sponty plan this records a request the planner accepts or declines (or, with auto-approve on,
    lets them in at once), and puts them on the waiting list when the plan is full. Other events give the ticket at once
    while spots last. Safe to repeat."""
    ev = facts(db, event_id, lock=True)
    if ev is None or ev["status"] == "draft" or ev["hidden"]:  # staff can take an event off the site (see admin.py)
        raise HTTPException(404, "Event not found")
    if ev["host_id"] == user.id:
        raise HTTPException(409, "You're the host of this one")
    expire_holds(db, event_id)
    have = db.execute("select status, ticket_name, paid_at is not null and refund_due_at is null as paid from public.tickets where event_id = %s and user_id = %s", (event_id, user.id)).fetchone()
    if have is not None and have["status"] in ("going", "approved", "requested", "waitlist"):
        return {"status": have["status"], "chat_id": my_chat(db, event_id, user.id)}
    if have is not None and have["status"] == "declined":
        raise HTTPException(403, "The host didn't accept this request")
    if ev["status"] not in OPEN:
        raise HTTPException(409, {"cancelled": "This event was cancelled", "soldout": "Bookings for this event are closed",
                                  "coming": "Bookings for this event aren't open yet"}.get(ev["status"], "Bookings are closed"))
    if not ev["upcoming"]:
        raise HTTPException(409, "This event has already happened")
    if ev["postponed"]:
        raise HTTPException(409, "This event is postponed")
    approve, to_pay, ticket_name = needs_approval(ev), False, None
    if approve:
        wanted = body.ticket if body else None
        # the ticket they picked; with none named, a free one first
        choices = [t for t in on_sale(ev["tickets"]) if wanted is None or t.get("name") == wanted]
        if not choices:
            raise HTTPException(409, "That ticket isn't on sale" if wanted else "This event has no tickets yet")
        pick = min(choices, key=lambda t: bool(t.get("paid")))
        to_pay, ticket_name = bool(pick.get("paid")), str(pick.get("name") or "")[:200]
        if to_pay and not payments.enabled():  # they'd be accepted with no way to pay, then lose the spot
            raise HTTPException(409, "Paid tickets open soon")
        # someone who paid and gave the spot up can come back on the same ticket, not on a dearer one for the old price
        if to_pay and have is not None and have["paid"] and have["ticket_name"] != ticket_name:
            raise HTTPException(409, "You've already paid for a different ticket here. Pick that one again.")
    cap = spots(ev["tickets"], to_pay)
    if cap is None:
        raise HTTPException(409, "This event has no free tickets to RSVP for")
    full = held_count(db, event_id, to_pay) >= cap
    if ev["type"] == "guestlist":
        status = "waitlist" if full else "going" if ev["auto_approve"] else "requested"
    elif full:
        raise HTTPException(409, "This event is full")
    else:
        status = "requested" if approve else "going"
    note = (body.note or "").strip() or None if body else None
    db.execute(  # asking again after leaving goes to the back of the line
        """insert into public.tickets (event_id, user_id, status, note, to_pay, ticket_name) values (%s, %s, %s, %s, %s, %s)
           on conflict (event_id, user_id) do update set status = excluded.status, note = excluded.note, decided_at = null,
             to_pay = excluded.to_pay, ticket_name = excluded.ticket_name,
             checked_in_at = null, date_reply = null, pay_by = null, created_at = now()""",
        (event_id, user.id, status, note, to_pay, ticket_name),
    )
    if status == "going":
        friend_planning(db, user.id, event_id)  # only if they already chose to show their name (kept from an earlier ticket)
    if status == "requested" or (ev["type"] == "guestlist" and status == "going"):
        who = name_of(db, user.id)
        if status == "requested":
            notify(db, ev["host_id"], "requested", event_id, f"{who} asked to join {ev['title']}.", actor=user.id)
        else:
            notify(db, ev["host_id"], "joined", event_id, f"{who} joined {ev['title']}.", actor=user.id)
    return {"status": status, "chat_id": join_chat(db, ev, user.id) if status == "going" else None}


@router.post("/{event_id}/still-coming")
def still_coming(event_id: EventId, user: LoggedIn, db: Db) -> dict:
    """The date moved and this person can still make it. (If they can't, they give their spot back instead.)"""
    kept = db.execute(
        "update public.tickets set date_reply = 'yes' where event_id = %s and user_id = %s and status in ('requested', 'waitlist', 'approved', 'going') returning status",
        (event_id, user.id)).fetchone()
    if kept is None:
        raise HTTPException(404, "You don't have a spot for this one")
    return {"status": kept["status"]}


@router.delete("/{event_id}/ticket")
def give_back_ticket(event_id: EventId, user: LoggedIn, db: Db) -> dict:
    """Not going any more (or withdrawing a request, or leaving the waiting list): frees the spot and leaves the group chat
    (the host stays in it). A freed spot in a Sponty plan goes to its waiting list."""
    ev = facts(db, event_id, lock=True)
    if ev is not None:
        still_to_come(ev)  # a finished event's guest list is a record: guests can't quietly drop off it either
    left = db.execute(
        "update public.tickets set status = 'cancelled' where event_id = %s and user_id = %s and status in ('requested', 'waitlist', 'approved', 'going') returning status",
        (event_id, user.id)).fetchone()
    leave_chat(db, event_id, user.id)
    if ev is not None and left is not None:
        fill_spots(db, ev)
    return {"status": "cancelled"}


def own_event(db: Connection, event_id: str, user: CurrentUser, lock: bool = False) -> dict:
    """The event, if this person is its host (else 404, so other people's events aren't revealed)."""
    ev = facts(db, event_id, lock=lock)
    if ev is None or ev["host_id"] != user.id:
        raise HTTPException(404, "Event not found")
    return ev


@router.get("/{event_id}/guests")
def list_guests(event_id: EventId, user: LoggedIn, db: Db) -> dict:
    """For the host: who asked, who is waiting for a spot, who is going (and checked in at the door), who was declined, and
    how many spots are left. Requests come first, then the waiting list in order. Each guest is identified by their
    ticket id (never their account id)."""
    ev = own_event(db, event_id, user)
    expire_holds(db, event_id)
    rows = db.execute(
        f"""select t.id as ticket_id, t.status, t.note, t.created_at, t.decided_at, t.checked_in_at, {CODE} as code,
                  t.to_pay, t.ticket_name, t.paid_at is not null as paid, p.full_name, p.handle, p.avatar_url, p.badge, p.about
           from public.tickets t join public.profiles p on p.id = t.user_id
           where t.event_id = %s and t.status in ('requested', 'waitlist', 'approved', 'going', 'declined')
           order by array_position(array['requested', 'waitlist', 'approved', 'going', 'declined'], t.status), t.created_at, t.id""",
        (event_id,),
    ).fetchall()
    going = sum(1 for r in rows if r["status"] == "going")
    paying = sum(1 for r in rows if r["status"] == "approved")
    cap = total_spots(ev, needs_approval(ev) or any(r["to_pay"] for r in rows))
    chat = db.execute("select id from public.chats where event_id = %s", (event_id,)).fetchone()
    return {"capacity": cap, "going": going, "spots_left": None if cap is None else max(cap - going - paying, 0),
            "waiting": sum(1 for r in rows if r["status"] == "waitlist"),
            "checked_in": sum(1 for r in rows if r["checked_in_at"] is not None),
            "auto_approve": ev["auto_approve"], "chat_id": chat["id"] if chat else None, "guests": rows}


@router.put("/{event_id}/auto-approve")
def set_auto_approve(event_id: EventId, body: AutoApproveIn, user: LoggedIn, db: Db) -> dict:
    """The planner switches "first come, first served" on or off for their Sponty plan. Switching it on lets in the
    people already waiting, oldest first, while spots last (the rest wait on the waiting list)."""
    ev = own_event(db, event_id, user, lock=True)
    still_to_come(ev)
    if ev["type"] != "guestlist":
        raise HTTPException(409, "Only Sponty plans ask the planner to approve people")
    db.execute("update public.events set auto_approve = %s where id = %s", (body.on, event_id))
    if body.on and not ev["auto_approve"]:
        fill_spots(db, {**ev, "auto_approve": True})
    return {"auto_approve": body.on}


def still_to_come(ev: dict) -> None:
    """A finished event's guest list is a record: nobody is turned down or taken off it afterwards."""
    if not ev["upcoming"]:
        raise HTTPException(409, "This event has already happened")


def ticket_of(db: Connection, event_id: str, ticket_id: UUID) -> dict:
    row = db.execute("select id, user_id, status, to_pay, paid_at from public.tickets where id = %s and event_id = %s for update", (ticket_id, event_id)).fetchone()
    if row is None:
        raise HTTPException(404, "No request from that person")
    return row


@router.post("/{event_id}/guests/{ticket_id}/accept")
def accept_guest(event_id: EventId, ticket_id: UUID, user: LoggedIn, db: Db) -> dict:
    """The host lets someone in: they get the ticket and join the group chat. Only for a listed event that hasn't
    happened yet, and refused when the spots are full."""
    ev = own_event(db, event_id, user, lock=True)
    if ev["status"] not in LISTED:
        raise HTTPException(409, "This event isn't listed" if ev["status"] == "draft" else "This event was cancelled")
    if not ev["upcoming"]:
        raise HTTPException(409, "This event has already happened")
    expire_holds(db, event_id)
    t = ticket_of(db, event_id, ticket_id)
    if t["status"] not in ("requested", "waitlist", "declined"):
        raise HTTPException(404, "No request from that person")
    cap = spots(ev["tickets"], t["to_pay"])
    if cap is None or held_count(db, event_id, t["to_pay"]) >= cap:
        raise HTTPException(409, "All the spots are taken")
    paid = t["paid_at"]
    # money still held for this spot: paid, or owed back only because the host had removed them (and not yet sent)
    held = db.execute("""select bool_or(status = 'paid' or (status = 'refund_due' and refund_reason = 'host')) as held
                         from (select status, refund_reason from public.payments  -- locked, so a refund can't be sent meanwhile
                               where ticket_id = %s and status <> 'created' for update) p""", (ticket_id,)).fetchone()["held"]
    if paid and held is False:
        paid = None  # their money is going back, so they pay again
        db.execute("update public.tickets set paid_at = null where id = %s", (ticket_id,))
    if t["to_pay"] and paid is None:  # held for them; they join the chat once they've paid
        by = pay_deadline(ev["starts_on"])
        db.execute("update public.tickets set status = 'approved', decided_at = now(), pay_by = %s, refund_due_at = null where id = %s", (by, ticket_id))
        notify(db, t["user_id"], "accepted", event_id, f"You're accepted for {ev['title']}. Pay by {by.day} {by:%b, %I:%M %p} to keep your spot.")
        return {"status": "approved", "chat_id": None}
    db.execute("update public.tickets set status = 'going', decided_at = now(), refund_due_at = null where id = %s", (ticket_id,))
    notify(db, t["user_id"], "accepted", event_id, f"You're in for {ev['title']}.")
    friend_planning(db, t["user_id"], event_id)
    return {"status": "going", "chat_id": join_chat(db, ev, t["user_id"])}


@router.post("/{event_id}/guests/{ticket_id}/decline")
def decline_guest(event_id: EventId, ticket_id: UUID, user: LoggedIn, db: Db) -> dict:
    """The host says no to a request (or to someone on the waiting list). They are told, and can't ask again."""
    ev = own_event(db, event_id, user, lock=True)
    still_to_come(ev)
    t = ticket_of(db, event_id, ticket_id)
    if t["status"] not in ("requested", "waitlist", "approved"):
        raise HTTPException(404, "No request from that person")
    db.execute("update public.tickets set status = 'declined', decided_at = now() where id = %s", (ticket_id,))
    notify(db, t["user_id"], "declined", event_id, f"The {'planner' if ev['type'] == 'guestlist' else 'host'} couldn't fit you into {ev['title']} this time.")
    return {"status": "declined"}


@router.post("/{event_id}/guests/{ticket_id}/remove")
def remove_guest(event_id: EventId, ticket_id: UUID, user: LoggedIn, db: Db) -> dict:
    """The host takes back a spot from someone already going: it frees the spot (for the waiting list) and removes them
    from the chat. They are told."""
    ev = own_event(db, event_id, user, lock=True)
    still_to_come(ev)
    t = ticket_of(db, event_id, ticket_id)
    if t["status"] != "going":
        raise HTTPException(404, "That person isn't going")
    # someone who paid gets all of it back when it's the host who takes the spot away
    db.execute("""update public.tickets set status = 'declined', decided_at = now(), checked_in_at = null,
                  refund_due_at = case when paid_at is not null then now() end where id = %s""", (ticket_id,))
    leave_chat(db, event_id, t["user_id"])
    back = " You'll be refunded in full." if t["paid_at"] else ""
    notify(db, t["user_id"], "removed", event_id, f"The host took back your spot for {ev['title']}.{back}")
    fill_spots(db, ev)
    return {"status": "declined"}


def door_event(db: Connection, event_id: str, user: CurrentUser) -> dict:
    ev = own_event(db, event_id, user, lock=True)
    if ev["status"] not in LISTED:
        raise HTTPException(409, "This event isn't listed" if ev["status"] == "draft" else "This event was cancelled")
    if not ev["door_open"]:  # until 6am after the last day, for nights that run past midnight
        raise HTTPException(409, "Check-in has closed for this event")
    return ev


def check_in_row(db: Connection, ticket_id: UUID, on: bool) -> dict:
    return db.execute(
        f"""update public.tickets t set checked_in_at = {"coalesce(t.checked_in_at, now())" if on else "null"} where t.id = %s
            returning t.id as ticket_id, t.checked_in_at, {CODE} as code,
              (select p.full_name from public.profiles p where p.id = t.user_id) as full_name,
              (select p.handle from public.profiles p where p.id = t.user_id) as handle""",
        (ticket_id,)).fetchone()


@router.post("/{event_id}/guests/{ticket_id}/check-in")
def check_in_guest(event_id: EventId, ticket_id: UUID, user: LoggedIn, db: Db) -> dict:
    """The host ticks a guest in at the door. Safe to repeat (keeps the first time)."""
    door_event(db, event_id, user)
    if ticket_of(db, event_id, ticket_id)["status"] != "going":
        raise HTTPException(404, "That person isn't going")
    return check_in_row(db, ticket_id, True)


@router.delete("/{event_id}/guests/{ticket_id}/check-in")
def undo_check_in(event_id: EventId, ticket_id: UUID, user: LoggedIn, db: Db) -> dict:
    """Untick a guest ticked in by mistake."""
    door_event(db, event_id, user)
    if ticket_of(db, event_id, ticket_id)["status"] != "going":
        raise HTTPException(404, "That person isn't going")
    return check_in_row(db, ticket_id, False)


@router.post("/{event_id}/check-in")
def check_in_by_code(event_id: EventId, body: CheckInIn, user: LoggedIn, db: Db) -> dict:
    """The host types the code a guest shows at the door (spaces and dashes are ignored). Says who it is, and whether
    they were already checked in."""
    door_event(db, event_id, user)
    code = "".join(ch for ch in body.code.upper() if ch not in " -")
    if len(code) != 8 or any(ch not in "0123456789ABCDEF" for ch in code):
        raise HTTPException(422, "A ticket code is 8 letters and numbers")
    found = db.execute(f"select t.id, t.status, t.checked_in_at from public.tickets t where t.event_id = %s and {CODE} = %s for update",
                       (event_id, code)).fetchall()
    if len(found) != 1:
        raise HTTPException(404, "No ticket with that code for this event")
    if found[0]["status"] != "going":
        raise HTTPException(404, "That ticket isn't for someone going")
    return {**check_in_row(db, found[0]["id"], True), "already": found[0]["checked_in_at"] is not None}
