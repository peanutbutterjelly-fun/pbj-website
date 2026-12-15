"""Posts (issue #126): what members share with "+ > add an event or gem" on the member app.
  - POST   /api/posts                    write one (signed in, 20 an hour, the same limit as comments)
  - GET    /api/posts?feed=foryou|friends   the feeds, newest first (?before=<the last page's "next"> for the next page)
  - GET    /api/posts/{id}               one post
  - PATCH  /api/posts/{id}               change your own post
  - DELETE /api/posts/{id}               delete your own post (and its comments and bell notes)
  - GET    /api/people/{handle}/posts    one person's posts (their profile's "Posts" tab)

The table is in supabase/migrations/…_posts.sql and only this server touches it, so every route checks who is asking:
  - reading needs a sign-in: posts are for members, not for anyone with a link.
  - someone who turned "Public profile" off shares their posts with nobody but themselves, the same as their attended list.
  - a post staff took down (hidden_at) is seen only by its author (with the reason) and by staff in the back office.
  - only the author changes or deletes a post. "I'm hosting" and "Sponty plan" posts point at the real event or plan the
    post sheet made (the host's own, listed event); deleting the post never deletes that event, guests may hold spots in it.
  - photos must be the author's own uploads in images/<id>/posts/, links must be https.
  - a deleted post leaves an empty row behind (deleted_at; words, photos and link blanked) that nobody reads, so the hourly
    post limit and the daily notification cap still count it, and staff can still close reports about it.
Comments on a post are the existing comments on the key "post:<id>" (comments.py).
"""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from psycopg import Connection
from pydantic import BaseModel, Field, field_validator, model_validator

from app.api.routes.activity import own_photo
from app.api.routes.comments import HOURLY
from app.auth import LoggedIn
from app.db import get_db
from app.notifier import friend_posted

router = APIRouter(tags=["posts"])
Db = Annotated[Connection, Depends(get_db)]
Handle = Annotated[str, Path(pattern=r"^[A-Za-z0-9_.]{3,30}$")]
PAGE = 30
LISTED = ("published", "coming", "soldout")


def _line(value: str | None) -> str:
    """One line of text: spaces, tabs and line breaks squeezed to single spaces."""
    return " ".join((value or "").split())


class PostEdit(BaseModel):
    kind: Literal["went", "going", "host", "plan"]
    title: str = Field(min_length=1, max_length=80)
    body: str = Field(default="", max_length=280)
    area: str | None = Field(default=None, max_length=40)
    rating: Literal["fav", "rec", "ok"] | None = None
    vibes: list[Annotated[str, Field(min_length=1, max_length=40)]] = Field(default_factory=list, max_length=3)
    buddy: bool = False
    tags: list[Annotated[str, Field(min_length=1, max_length=40)]] = Field(default_factory=list, max_length=8)
    link: str | None = Field(default=None, max_length=500)
    photos: list[Annotated[str, Field(max_length=500)]] = Field(default_factory=list, max_length=3)

    @field_validator("title")
    @classmethod
    def tidy_title(cls, value: str) -> str:
        value = _line(value)
        if not value:
            raise ValueError("needs a name")
        return value

    @field_validator("body")
    @classmethod
    def tidy_body(cls, value: str) -> str:
        return value.strip()

    @field_validator("area")
    @classmethod
    def tidy_area(cls, value: str | None) -> str | None:
        return _line(value) or None

    @field_validator("vibes", "tags")
    @classmethod
    def tidy_chips(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(v for v in (_line(x) for x in value) if v))

    @field_validator("link")
    @classmethod
    def https_only(cls, value: str | None) -> str | None:
        value = (value or "").strip()
        if not value:
            return None
        if not value.lower().startswith("https://") or len(value) <= 8 or any(c.isspace() or c in "\"'<>\\`" for c in value):
            raise ValueError("links must start with https://")
        return "https://" + value[8:]  # HTTPS://… is fine too, saved the usual way

    @model_validator(mode="after")
    def only_what_fits(self):
        """A rating and vibes belong to "I went", the buddy flag and notes to "I'm going"; anything else is dropped."""
        if self.kind != "went":
            self.rating, self.vibes = None, []
        if self.kind != "going":
            self.buddy, self.tags = False, []
        return self


class PostIn(PostEdit):
    event_id: str | None = Field(default=None, pattern=r"^[a-z0-9-]{3,40}$")


# ---------- reading ----------

COLUMNS = """p.id, p.kind, p.title, p.body, p.area, p.rating, p.vibes, p.buddy, p.tags, p.link, p.photos, p.created_at, p.edited_at,
             p.author_id = %(me)s as mine, p.hidden_at is not null as hidden, p.hidden_reason,
             a.handle, a.full_name, a.avatar_url, a.badge,
             e.id as ev_id, e.data->>'title' as ev_title, e.starts_on as ev_day, e.status as ev_status, e.data->>'type' as ev_type"""
# the event shows only when the reader may see it: listed and not hidden by staff, or their own
FROM = """from public.posts p join public.profiles a on a.id = p.author_id
          left join public.events e on e.id = p.event_id and (e.host_id = %(me)s or (e.status in ('published', 'coming', 'soldout') and e.hidden_at is null))"""
# who may see a post: nobody once it's deleted; its author always; anyone else signed in when it isn't taken down and the
# author's profile is public
VISIBLE = "p.deleted_at is null and a.handle is not null and (p.author_id = %(me)s or (p.hidden_at is null and a.public_profile))"


def _shape(r: dict) -> dict:
    out = {k: r[k] for k in ("id", "kind", "title", "body", "area", "rating", "vibes", "buddy", "tags", "link", "photos", "created_at", "edited_at", "mine")}
    out["comment_key"] = f"post:{r['id']}"
    out["by"] = {"handle": r["handle"], "full_name": r["full_name"], "avatar_url": r["avatar_url"], "badge": r["badge"]}
    out["event"] = {"id": r["ev_id"], "title": r["ev_title"], "day": r["ev_day"], "status": r["ev_status"], "type": r["ev_type"]} if r["ev_id"] else None
    if r["mine"]:  # only the author hears that staff took their post down, and why
        out["hidden"], out["hidden_reason"] = r["hidden"], r["hidden_reason"]
    return out


def _cursor(before: str | None) -> tuple[datetime, UUID] | None:
    """The "next" a page returned: "<created_at>|<id>", so posts made in the same instant are never skipped."""
    if not before:
        return None
    try:
        at, _, post_id = before.partition("|")
        return datetime.fromisoformat(at), UUID(post_id)
    except ValueError:
        raise HTTPException(422, "That page link isn't right") from None


def _page(db: Connection, me: UUID, where: str, args: dict, before: str | None, limit: int) -> dict:
    cur = _cursor(before)
    if cur is not None:
        where += " and (p.created_at, p.id) < (%(at)s, %(pid)s)"
    rows = db.execute(f"select {COLUMNS} {FROM} where {VISIBLE} and {where} order by p.created_at desc, p.id desc limit %(n)s",
                      {**args, "me": me, "at": cur and cur[0], "pid": cur and cur[1], "n": limit}).fetchall()
    last = rows[-1] if len(rows) == limit else None
    return {"posts": [_shape(r) for r in rows], "next": f"{last['created_at'].isoformat()}|{last['id']}" if last else None}


def _one(db: Connection, post_id: UUID, me: UUID) -> dict:
    row = db.execute(f"select {COLUMNS} {FROM} where p.id = %(id)s and {VISIBLE}", {"id": post_id, "me": me}).fetchone()
    if row is None:
        raise HTTPException(404, "Post not found")
    return row


Limit = Annotated[int, Query(ge=1, le=50)]
Before = Annotated[str | None, Query(max_length=80)]


@router.get("/posts")
def feed(user: LoggedIn, db: Db, feed: Literal["foryou", "friends"] = "foryou", before: Before = None, limit: Limit = PAGE) -> dict:
    """For you: every post you may see. Friends: posts by the people you follow."""
    where = "true" if feed == "foryou" else "p.author_id in (select followee_id from public.follows where follower_id = %(me)s)"
    return _page(db, user.id, where, {}, before, limit)


@router.get("/posts/{post_id}")
def read_post(post_id: UUID, user: LoggedIn, db: Db) -> dict:
    return _shape(_one(db, post_id, user.id))


@router.get("/people/{handle}/posts")
def their_posts(handle: Handle, user: LoggedIn, db: Db, before: Before = None, limit: Limit = PAGE) -> dict:
    them = db.execute("select id, public_profile from public.profiles where lower(handle) = %s", (handle.lower(),)).fetchone()
    if them is None:
        raise HTTPException(404, "Person not found")
    if not them["public_profile"] and them["id"] != user.id:
        return {"private": True, "posts": [], "next": None}
    return {"private": False, **_page(db, user.id, "p.author_id = %(them)s", {"them": them["id"]}, before, limit)}


# ---------- writing ----------

def _check_photos(photos: list[str], user_id: UUID) -> None:
    if any(not own_photo(p, user_id, "posts") for p in photos):
        raise HTTPException(422, "Post photos must be uploaded through the site")


def _check_event(db: Connection, body: PostIn, user_id: UUID) -> None:
    """A post about an event must be about one the author may see. "I'm hosting" and "Sponty plan" must point at the author's
    own listed event (a Sponty plan at a plan, a hosting post at any other event), so people can join from the feed."""
    hosting = body.kind in ("host", "plan")
    if body.event_id is None:
        if hosting:
            raise HTTPException(422, "A hosting post or Sponty plan needs its event")
        return
    ev = db.execute(
        """select host_id, status, hidden_at, coalesce(data->>'type', '') as type from public.events
           where id = %s and (host_id = %s or (status in ('published', 'coming', 'soldout') and hidden_at is null))""",
        (body.event_id, user_id),
    ).fetchone()
    if ev is None:
        raise HTTPException(404, "Event not found")
    if not hosting:
        return
    if ev["host_id"] != user_id:
        raise HTTPException(403, "You can only post about hosting your own event")
    if ev["status"] not in LISTED or ev["hidden_at"] is not None:
        raise HTTPException(409, "Publish the event first")
    if (ev["type"] == "guestlist") != (body.kind == "plan"):
        raise HTTPException(422, "A Sponty plan post needs a Sponty plan, a hosting post any other event")


@router.post("/posts", status_code=201)
def write_post(body: PostIn, user: LoggedIn, db: Db) -> dict:
    me = db.execute("select handle from public.profiles where id = %s", (user.id,)).fetchone()
    if me is None or not me["handle"]:
        raise HTTPException(409, "Finish setting up your profile first")
    # one post at a time per person, so the limits below can't be raced past (deleted posts still count towards them)
    db.execute("select pg_advisory_xact_lock(hashtext('posts:' || %s))", (str(user.id),))
    recent = db.execute("select count(*) as n from public.posts where author_id = %s and created_at > now() - interval '1 hour'", (user.id,)).fetchone()["n"]
    if recent >= HOURLY:
        raise HTTPException(429, "That's a lot of posts in an hour. Try again a little later.")
    _check_photos(body.photos, user.id)
    _check_event(db, body, user.id)
    row = db.execute(
        """insert into public.posts (author_id, kind, title, body, area, rating, vibes, buddy, tags, link, photos, event_id)
           values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) returning id""",
        (user.id, body.kind, body.title, body.body, body.area, body.rating, body.vibes, body.buddy, body.tags, body.link, body.photos, body.event_id),
    ).fetchone()
    friend_posted(db, row["id"])  # the people who follow them hear about it once (if their switch is on)
    return _shape(_one(db, row["id"], user.id))


def _own(db: Connection, post_id: UUID, user_id: UUID) -> dict:
    row = _one(db, post_id, user_id)
    if not row["mine"]:
        raise HTTPException(403, "You can only change your own posts")
    return row


@router.patch("/posts/{post_id}")
def edit_post(post_id: UUID, body: PostEdit, user: LoggedIn, db: Db) -> dict:
    """Changes the words, photos and details. The event a post points at stays; "I went" and "I'm going" can swap, but a
    hosting post or Sponty plan stays what it is (its event was made for it)."""
    old = _own(db, post_id, user.id)
    if body.kind != old["kind"] and {body.kind, old["kind"]} & {"host", "plan"}:
        raise HTTPException(422, "A hosting post or Sponty plan can't change its kind")
    _check_photos(body.photos, user.id)
    db.execute(
        """update public.posts set kind = %s, title = %s, body = %s, area = %s, rating = %s, vibes = %s, buddy = %s, tags = %s, link = %s, photos = %s,
                  edited_at = now() where id = %s""",
        (body.kind, body.title, body.body, body.area, body.rating, body.vibes, body.buddy, body.tags, body.link, body.photos, post_id),
    )
    return _shape(_one(db, post_id, user.id))


@router.delete("/posts/{post_id}", status_code=204)
def delete_post(post_id: UUID, user: LoggedIn, db: Db) -> Response:
    """Deletes the post (also one staff took down), its comments and the "@x posted" notes in followers' bells. The row stays
    behind, emptied, so the posting limits still count it and staff can close reports about it. An event the post pointed at
    stays: the host cancels it in the dashboard, which tells its guests."""
    _own(db, post_id, user.id)
    key = f"post:{post_id}"
    db.execute("delete from public.event_comments where post_key = %s", (key,))
    db.execute("delete from public.notifications where dedupe_key = %s", (key,))
    db.execute("update public.posts set deleted_at = now(), body = '', photos = '{}', link = null, vibes = '{}', tags = '{}' where id = %s", (post_id,))
    return Response(status_code=204)
