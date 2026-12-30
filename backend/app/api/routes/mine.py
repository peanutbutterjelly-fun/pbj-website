"""What the logged-in person has: their tickets, their group chats and their notifications."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from psycopg import Connection
from pydantic import BaseModel, Field

from app.auth import LoggedIn
from app.db import get_db

router = APIRouter(prefix="/me", tags=["me"])
Db = Annotated[Connection, Depends(get_db)]


@router.get("/tickets")
def my_tickets(user: LoggedIn, db: Db) -> list[dict]:
    """My tickets, requests and waiting-list spots, soonest first, with the group chat for each and, once I'm going, the
    code to show at the door. `event_type` is 'guestlist' for a Sponty plan. Cancelled events stay here (with their status) so people find out; tickets the person gave
    back or the host declined don't."""
    return db.execute(
        """select e.id as event_id, e.status as event_status, e.starts_on, e.ends_on, e.data->>'title' as title,
                  e.data->>'type' as event_type, e.data->>'city' as city, t.status, c.id as chat_id, t.checked_in_at,
                  case when t.status = 'going' then upper(left(replace(t.id::text, '-', ''), 8)) end as code
           from public.tickets t join public.events e on e.id = t.event_id
           left join public.chats c on c.event_id = e.id
             and exists (select 1 from public.chat_members m where m.chat_id = c.id and m.user_id = t.user_id)
           where t.user_id = %s and (t.status in ('going', 'requested', 'waitlist')
                 or (t.status = 'approved' and coalesce(t.pay_by, t.decided_at + interval '24 hours') > now()))  -- accepted, still time to pay
           order by e.starts_on nulls last""",
        (user.id,),
    ).fetchall()


@router.get("/chats")
def my_chats(user: LoggedIn, db: Db) -> list[dict]:
    """My group chats, most recent activity first, with the last message and how many updates I haven't read."""
    return db.execute(
        """select c.id, c.title, m.role, c.event_id,
                  (select count(*) from public.chat_members x where x.chat_id = c.id) as members,
                  lm.body as last_body, lm.kind as last_kind, lm.created_at as last_at,
                  (select count(*) from public.messages u where u.chat_id = c.id and u.kind = 'update'
                     and u.retracted_at is null and u.sender_id <> m.user_id and u.created_at > m.last_read_at) as unread
           from public.chat_members m join public.chats c on c.id = m.chat_id
           left join lateral (select body, kind, created_at from public.messages where chat_id = c.id order by id desc limit 1) lm on true
           where m.user_id = %s order by coalesce(lm.created_at, c.created_at) desc""",
        (user.id,),
    ).fetchall()


class ReadIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=200)  # leave out to mark everything read


@router.get("/notifications")
def my_notifications(user: LoggedIn, db: Db, limit: Annotated[int, Query(ge=1, le=100)] = 50,
                     before: Annotated[int | None, Query(ge=1, le=2**63 - 1)] = None) -> dict:
    """What happened to my asks and my plans, newest first, and how many I haven't read. Only ever my own.
    Send `before` (the id of the oldest one you have) for the next older page. An "@x posted" note also says which post
    (post_id, post_handle), so it can open it; only while the post is still there for me to read (posts.py's rule).
    A "commented on your event" note says which comment (comment_id), so the page can scroll right to it; null once
    that comment was taken down. A note someone caused (asked to join, joined, commented, posted, is going too) also
    says who (actor_handle, actor_avatar), so the bell can show their picture; a note about an event also carries the
    event's first photo (event_photo), so the bell can show the event."""
    rows = db.execute(
        """select n.id, n.kind, n.body, n.event_id, e.data->>'title' as event_title, e.data->'images'->>0 as event_photo,
                  n.read_at, n.created_at,
                  p.id as post_id, a.handle as post_handle, cm.id as comment_id,
                  ac.handle as actor_handle, ac.avatar_url as actor_avatar,
                  coalesce(nullif(btrim(ac.full_name), ''), ac.handle) as actor_name
           from public.notifications n left join public.events e on e.id = n.event_id
           left join public.profiles ac on ac.id = n.actor_id
           left join public.posts p on p.id = case when n.dedupe_key ~ '^post:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                                  then substr(n.dedupe_key, 6)::uuid end
                and p.deleted_at is null and p.hidden_at is null
           left join public.profiles a on a.id = p.author_id and a.public_profile
           left join public.event_comments cm on cm.id = case when n.kind = 'comment' and n.dedupe_key ~ '^comment:[0-9]{1,18}$'
                                                              then substr(n.dedupe_key, 9)::bigint end
           where n.user_id = %s and (%s::bigint is null or n.id < %s) order by n.id desc limit %s""",
        (user.id, before, before, limit),
    ).fetchall()
    for r in rows:  # a note written before they added a name says "Someone": use the name they have now
        name = r.pop("actor_name")
        if name and r["body"].startswith("Someone "):
            r["body"] = name[:60] + r["body"].removeprefix("Someone")
    unread = db.execute("select count(*) as n from public.notifications where user_id = %s and read_at is null", (user.id,)).fetchone()["n"]
    return {"unread": unread, "notifications": rows}


@router.post("/notifications/read")
def read_notifications(user: LoggedIn, db: Db, body: ReadIn | None = None) -> dict:
    """Mark my notifications read (some, by id, or all). Other people's ids are ignored."""
    ids = body.ids if body else None
    if ids is None:
        db.execute("update public.notifications set read_at = now() where user_id = %s and read_at is null", (user.id,))
    elif ids:
        db.execute("update public.notifications set read_at = now() where user_id = %s and read_at is null and id = any(%s)", (user.id, ids))
    unread = db.execute("select count(*) as n from public.notifications where user_id = %s and read_at is null", (user.id,)).fetchone()["n"]
    return {"unread": unread}
