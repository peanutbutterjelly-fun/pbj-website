"""Comments on events.
  - GET    /api/events/{id}/comments   the comments on an event, newest first (anyone who may see the event);
                                        ?focus=<comment id> brings that one along even when it's past the newest 100
  - POST   /api/events/{id}/comments   write one (signed in); the event's host gets a note in the bell
                                        with parent_id: the host's answer to a comment (host only, one level
                                        deep); the comment's writer gets a note in the bell instead
  - DELETE /api/comments/{id}          the writer, or the event's host, takes one down
  - GET/POST /api/posts/{key}/comments   the same for a post (key: "post:<post id>" for a real post, "post:t3" for a shared sample
                                          post, "mine:<your id>:<post id>" for one kept on your device)
  - GET    /api/comment-counts?ids=…   how many comments each of up to 50 events or posts has (for the little bubble)

The table is in supabase/migrations/…_event_comments.sql and only this server touches it, so every route checks who is asking:
an event counts only if the person may see it (listed and not hidden by staff, or their own).
"""

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from psycopg import Connection
from pydantic import BaseModel, Field

from app.auth import LoggedIn, OptionalUser
from app.db import get_db

router = APIRouter(tags=["comments"])
Db = Annotated[Connection, Depends(get_db)]
EventId = Annotated[str, Path(pattern=r"^[a-z0-9-]{3,40}$")]
KEY = r"^(post:[A-Za-z0-9_-]{1,30}|post:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mine:[0-9a-f-]{36}:[A-Za-z0-9_-]{1,30})$"
PostKey = Annotated[str, Path(pattern=KEY)]
HOURLY = 20  # per person, so one account can't flood an event
SHOWN = 100
POST_KEY = re.compile(KEY)
REAL_POST = re.compile(r"^post:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$")  # a post on the server (posts.py)
EVENT_ID = re.compile(r"^[a-z0-9-]{3,40}$")


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=500)
    parent_id: int | None = Field(default=None, ge=1)  # set when this is the host's answer to a comment


def _event(db: Connection, event_id: str, viewer) -> dict:
    """The event, if this person may see it. 404 otherwise: we don't say whether it exists."""
    row = db.execute(
        """select id, host_id, data->>'title' as title from public.events
           where id = %s and (status <> 'draft' and hidden_at is null or host_id = %s)""",
        (event_id, viewer.id if viewer else None),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Event not found")
    return row


def _post(db: Connection, key: str, viewer, writing: bool = False):
    """A post's comments. A real post: whoever may see the post (signed in; not taken down by staff, and the author's profile
    is public, unless it's your own); nobody writes on one staff took down, and a deleted one is gone for everyone. Shared
    sample posts are open to everyone; a post kept on someone's device only to them. Returns the real post's author (who may also remove comments on it), else None."""
    real = REAL_POST.match(key)
    if real:
        row = db.execute(
            """select p.author_id, p.hidden_at is not null as hidden, a.public_profile from public.posts p
               join public.profiles a on a.id = p.author_id where p.id = %s and p.deleted_at is null""", (real.group(1),)).fetchone()
        mine = row is not None and viewer is not None and row["author_id"] == viewer.id
        if row is None or not mine and (viewer is None or row["hidden"] or not row["public_profile"]):
            raise HTTPException(404, "Post not found")
        if writing and row["hidden"]:
            raise HTTPException(409, "This post was taken down")
        return row["author_id"]
    if key.startswith("mine:"):
        if viewer is None or key.split(":")[1] != str(viewer.id):
            raise HTTPException(404, "Post not found")
    elif writing and viewer is None:
        raise HTTPException(401, "Sign in to comment")
    return None


def _shape(r: dict, viewer_id, host_id) -> dict:
    return {"id": r["id"], "body": r["body"], "at": r["created_at"], "parent_id": r["parent_id"],
            "by": {"handle": r["handle"], "full_name": r["full_name"], "avatar_url": r["avatar_url"]},
            "mine": r["user_id"] == viewer_id, "by_host": host_id is not None and r["user_id"] == host_id,
            "can_delete": viewer_id is not None and viewer_id in (r["user_id"], host_id),
            "can_reply": viewer_id is not None and viewer_id == host_id and r["parent_id"] is None}


def _parent(db: Connection, parent_id: int, user, host_id, where: str, subject) -> dict:
    """The comment being answered. Only the host (or a post's writer) replies, and only to a top-level comment."""
    if host_id is None or user.id != host_id:
        raise HTTPException(403, "Only the host can reply to a comment")
    row = db.execute(f"select user_id, parent_id from public.event_comments where id = %s and {where} = %s", (parent_id, subject)).fetchone()
    if row is None:
        raise HTTPException(404, "Comment not found")
    if row["parent_id"] is not None:
        raise HTTPException(409, "You can reply to a comment, but not to a reply")
    return row


@router.get("/events/{event_id}/comments")
def list_comments(event_id: EventId, viewer: OptionalUser, db: Db,
                  focus: Annotated[int | None, Query(ge=1, le=2**63 - 1)] = None) -> dict:
    """The newest comments. `focus` (a comment's id, from a bell note) makes sure that one comes along even when it has
    slipped below the newest 100, so the page can scroll to it. A focus that was deleted or is on another event is ignored."""
    ev = _event(db, event_id, viewer)
    rows = db.execute(
        """select c.id, c.body, c.created_at, c.user_id, c.parent_id, p.handle, p.full_name, p.avatar_url
           from public.event_comments c join public.profiles p on p.id = c.user_id
           where c.event_id = %s order by c.id desc limit %s""", (event_id, SHOWN)).fetchall()
    if focus and all(r["id"] != focus for r in rows):  # older than the page: fetch it on its own (it keeps newest-first order)
        extra = db.execute(
            """select c.id, c.body, c.created_at, c.user_id, c.parent_id, p.handle, p.full_name, p.avatar_url
               from public.event_comments c join public.profiles p on p.id = c.user_id
               where c.event_id = %s and c.id = %s""", (event_id, focus)).fetchone()
        if extra:
            rows.append(extra)
    n = db.execute("select count(*) as n from public.event_comments where event_id = %s", (event_id,)).fetchone()["n"]
    return {"count": n, "comments": [_shape(r, viewer.id if viewer else None, ev["host_id"]) for r in rows]}


@router.post("/events/{event_id}/comments", status_code=201)
def add_comment(event_id: EventId, body: CommentIn, user: LoggedIn, db: Db) -> dict:
    ev = _event(db, event_id, user)
    parent = _parent(db, body.parent_id, user, ev["host_id"], "event_id", event_id) if body.parent_id is not None else None
    text = body.body.strip()
    if not text:
        raise HTTPException(422, "Write something first")
    recent = db.execute("select count(*) as n from public.event_comments where user_id = %s and created_at > now() - interval '1 hour'", (user.id,)).fetchone()["n"]
    if recent >= HOURLY:
        raise HTTPException(429, "That's a lot of comments in an hour. Try again a little later.")
    me = db.execute("select handle, full_name, avatar_url from public.profiles where id = %s", (user.id,)).fetchone()
    if me is None or not me["handle"]:
        raise HTTPException(409, "Finish setting up your profile first")
    row = db.execute("insert into public.event_comments (event_id, user_id, body, parent_id) values (%s, %s, %s, %s) returning id, created_at, parent_id",
                     (event_id, user.id, text, body.parent_id)).fetchone()
    who = (me["full_name"] or "").strip() or me["handle"]
    # the host hears about it (not about their own comments), unless they switched "Comments" off in Settings
    if ev["host_id"] != user.id and db.execute("select 1 from public.profiles where id = %s and notify_comments", (ev["host_id"],)).fetchone():
        db.execute(
            """insert into public.notifications (user_id, event_id, kind, body, dedupe_key, actor_id)
               values (%s, %s, 'comment', left(%s, 300), %s, %s) on conflict do nothing""",
            (ev["host_id"], event_id, f"{who} commented on {ev['title'] or 'your event'}: {text}", f"comment:{row['id']}", user.id),
        )
    # a host's answer: the person who asked hears about it (not about answers to their own), with the same Settings switch
    if parent is not None and parent["user_id"] != user.id and db.execute("select 1 from public.profiles where id = %s and notify_comments", (parent["user_id"],)).fetchone():
        db.execute(
            """insert into public.notifications (user_id, event_id, kind, body, dedupe_key, actor_id)
               values (%s, %s, 'comment', left(%s, 300), %s, %s) on conflict do nothing""",
            (parent["user_id"], event_id, f"{who} (the host) replied to your comment on {ev['title'] or 'an event'}: {text}", f"comment:{row['id']}", user.id),
        )
    return _shape({**row, "body": text, "user_id": user.id, **me}, user.id, ev["host_id"])


def _list(db: Connection, where: str, arg, viewer, host_id) -> dict:
    rows = db.execute(
        f"""select c.id, c.body, c.created_at, c.user_id, c.parent_id, p.handle, p.full_name, p.avatar_url
            from public.event_comments c join public.profiles p on p.id = c.user_id
            where {where} order by c.id desc limit %s""", (arg, SHOWN)).fetchall()
    n = db.execute(f"select count(*) as n from public.event_comments c where {where}", (arg,)).fetchone()["n"]
    return {"count": n, "comments": [_shape(r, viewer.id if viewer else None, host_id) for r in rows]}


def _write(db: Connection, user, where_col: str, subject, text: str, parent_id: int | None = None) -> tuple[dict, dict]:
    recent = db.execute("select count(*) as n from public.event_comments where user_id = %s and created_at > now() - interval '1 hour'", (user.id,)).fetchone()["n"]
    if recent >= HOURLY:
        raise HTTPException(429, "That's a lot of comments in an hour. Try again a little later.")
    me = db.execute("select handle, full_name, avatar_url from public.profiles where id = %s", (user.id,)).fetchone()
    if me is None or not me["handle"]:
        raise HTTPException(409, "Finish setting up your profile first")
    row = db.execute(f"insert into public.event_comments ({where_col}, user_id, body, parent_id) values (%s, %s, %s, %s) returning id, created_at, parent_id",
                     (subject, user.id, text, parent_id)).fetchone()
    return row, me


@router.get("/posts/{key}/comments")
def list_post_comments(key: PostKey, viewer: OptionalUser, db: Db) -> dict:
    author = _post(db, key, viewer)
    return _list(db, "c.post_key = %s", key, viewer, author)


@router.post("/posts/{key}/comments", status_code=201)
def add_post_comment(key: PostKey, body: CommentIn, user: LoggedIn, db: Db) -> dict:
    author = _post(db, key, user, writing=True)
    if body.parent_id is not None:
        _parent(db, body.parent_id, user, author, "post_key", key)
    text = body.body.strip()
    if not text:
        raise HTTPException(422, "Write something first")
    row, me = _write(db, user, "post_key", key, text, body.parent_id)
    return _shape({**row, "body": text, "user_id": user.id, **me}, user.id, author)


@router.delete("/comments/{comment_id}", status_code=204)
def delete_comment(comment_id: int, user: LoggedIn, db: Db) -> Response:
    row = db.execute(
        """select c.user_id, coalesce(e.host_id, p.author_id) as host_id from public.event_comments c
           left join public.events e on e.id = c.event_id
           left join public.posts p on p.id = case when c.post_key ~ '^post:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                                   then substr(c.post_key, 6)::uuid end
           where c.id = %s""", (comment_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Comment not found")
    if user.id not in (row["user_id"], row["host_id"]):
        raise HTTPException(403, "You can only remove your own comments, or comments on your own event or post")
    db.execute("delete from public.event_comments where id = %s", (comment_id,))
    return Response(status_code=204)


@router.get("/comment-counts")
def counts(viewer: OptionalUser, db: Db, ids: Annotated[str, Query(max_length=4500)]) -> dict:  # room for 50 keys of up to ~85 characters
    every = list(dict.fromkeys(ids.split(",")))[:50]
    out: dict = {}
    keys = [k for k in every if POST_KEY.match(k) and not REAL_POST.match(k) and (not k.startswith("mine:") or (viewer and k.split(":")[1] == str(viewer.id)))]
    real = [m.group(1) for m in map(REAL_POST.match, every) if m]
    if real and viewer:  # real posts count only when the reader may see them (the same rule as reading their comments)
        keys += [r["k"] for r in db.execute(
            """select 'post:' || p.id::text as k from public.posts p join public.profiles a on a.id = p.author_id
               where p.id = any(%s::uuid[]) and p.deleted_at is null and (p.author_id = %s or (p.hidden_at is null and a.public_profile))""",
            (real, viewer.id)).fetchall()]
    if keys:
        out.update({r["post_key"]: r["n"] for r in db.execute(
            "select post_key, count(*) as n from public.event_comments where post_key = any(%s) group by post_key", (keys,)).fetchall()})
    wanted = [i for i in every if EVENT_ID.match(i)]
    if not wanted:
        return out
    rows = db.execute(
        """select c.event_id, count(*) as n from public.event_comments c join public.events e on e.id = c.event_id
           where c.event_id = any(%s) and (e.status <> 'draft' and e.hidden_at is null or e.host_id = %s) group by c.event_id""",
        (wanted, viewer.id if viewer else None)).fetchall()
    out.update({r["event_id"]: r["n"] for r in rows})
    return out
