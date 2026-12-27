"""What a profile shows about someone who hosts: a rating, a gallery and reviews. All public, no login needed.

  - GET /api/people/{handle}/card      the rating (out of 5, one decimal) and how many ratings it is made of, and events hosted
  - GET /api/people/{handle}/hosted    the ids of the events they host, finished ones too
  - GET /api/people/{handle}/gallery   photos from the events they hosted: their recap photos first, then the events' own pictures
  - GET /api/people/{handle}/reviews   what guests said in "How was it?" after going to their events, newest first

Reviews are the "I went" answers (public.attendances: a mood and an optional note) for events the person hosted. A mood is
worth stars: loved 5, good 4, okay 3, meh 2. The host's own "I went" never counts, and neither does anyone without a ticket
("I went" is open to any account, so only real guests may move a host's rating). Only listed events count (not drafts, not
taken down by staff). A guest's name and photo show only if their profile is public and they let everyone see what they
went to; otherwise the review shows as "A guest" with the stars only: their note stays where they put it (a private
attended list is promised to stay private). A person who turned "Public profile" off shows nothing here, except to
themselves.
"""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from psycopg import Connection
from pydantic import BaseModel, Field

from app.auth import LoggedIn, OptionalUser
from app.db import get_db

router = APIRouter(prefix="/people", tags=["people"])
me_router = APIRouter(prefix="/me", tags=["me"])
Db = Annotated[Connection, Depends(get_db)]
Handle = Annotated[str, Path(pattern=r"^[A-Za-z0-9_.]{3,30}$")]

STARS = "case a.mood when 'loved' then 5 when 'good' then 4 when 'okay' then 3 when 'meh' then 2 end"
# events someone hosted that count: listed on the site (not a draft, not taken down by staff, not cancelled)
HOSTED = "e.host_id = %s and e.status in ('published', 'coming', 'soldout') and e.hidden_at is null"
# a real guest: they hold a ticket for it (tickets has one row per person per event, so this is a quick lookup)
GUEST = "a.user_id <> e.host_id and exists (select 1 from public.tickets t where t.event_id = a.event_id and t.user_id = a.user_id and t.status = 'going')"
STARTED = "coalesce(e.starts_on, e.ends_on) <= (now() at time zone 'Asia/Kolkata')::date"
GALLERY_MAX = 60  # what everyone sees
MY_GALLERY_MAX = 300  # what the host can curate (hidden ones included)


def person(db: Connection, handle: str, user) -> dict | None:
    """Who this is, or None when their page is private (and you aren't them). 404 when there is no such person."""
    row = db.execute("select id, public_profile, account_type from public.profiles where lower(handle) = %s", (handle.lower(),)).fetchone()
    if row is None:
        raise HTTPException(404, "Person not found")
    return row if row["public_profile"] or (user is not None and user.id == row["id"]) else None


def rating_of(db: Connection, host_id) -> tuple[float | None, int]:
    row = db.execute(
        f"""select round(avg({STARS}), 1) as stars, count(*) as n
            from public.attendances a join public.events e on e.id = a.event_id
            where {HOSTED} and a.mood is not null and {GUEST}""", (host_id,)).fetchone()
    return (float(row["stars"]) if row["stars"] is not None else None), row["n"]


@router.get("/{handle}/card")
def card(handle: Handle, user: OptionalUser, db: Db) -> dict:
    who = person(db, handle, user)
    if who is None:
        return {"private": True}
    stars, n = rating_of(db, who["id"])
    hosted = db.execute(f"select count(*) as n from public.events e where {HOSTED} and {STARTED}", (who["id"],)).fetchone()["n"]
    return {"private": False, "account_type": who["account_type"], "rating": stars, "ratings": n, "events_hosted": hosted}


def gallery_photos(db: Connection, host_id, limit: int = MY_GALLERY_MAX, skip: frozenset = frozenset()) -> list[dict]:
    """The photos this host's Gallery could show, recap photos first, then the events' own pictures. `skip` leaves out hidden
    ones before counting, so hiding a photo lets the next one in."""
    rows = db.execute(
        f"""select e.id as event_id, e.data->>'title' as title, coalesce(e.starts_on, e.ends_on) as day,
                   coalesce(r.photos, '{{}}') as recap, coalesce(
                     (select array_agg(i) from jsonb_array_elements_text(case when jsonb_typeof(e.data->'images') = 'array' then e.data->'images' else '[]'::jsonb end) i
                      where i like 'https://%%'), '{{}}') as pictures
            from public.events e left join public.event_recaps r on r.event_id = e.id
            where {HOSTED} and {STARTED} order by day desc nulls last, e.id""", (host_id,)).fetchall()
    photos, seen = [], set()
    for first in ("recap", "pictures"):  # their recap photos lead, the events' own pictures follow
        for row in rows:
            for url in row[first]:
                if url and url not in seen and url not in skip and len(photos) < limit:
                    seen.add(url)
                    photos.append({"url": url, "event_id": row["event_id"], "title": row["title"]})
    return photos


def hidden_urls(db: Connection, host_id) -> set[str]:
    return {r["url"] for r in db.execute("select url from public.hidden_gallery_photos where user_id = %s", (host_id,)).fetchall()}


@router.get("/{handle}/hosted")
def hosted_events(handle: Handle, user: OptionalUser, db: Db) -> dict:
    """The ids of every listed event this person hosts, finished ones included: the site's lineup only holds what is still to come."""
    who = person(db, handle, user)
    if who is None:
        return {"private": True, "events": []}
    rows = db.execute(f"select e.id from public.events e where {HOSTED} order by coalesce(e.starts_on, e.ends_on) desc nulls last, e.id limit 50", (who["id"],)).fetchall()
    me = db.execute("select handle, full_name, avatar_url, badge from public.profiles where id = %s", (who["id"],)).fetchone()
    return {"private": False, "events": [r["id"] for r in rows], "host": {"handle": me["handle"], "name": me["full_name"] or me["handle"], "badge": me["badge"],
                                                              "avatar_url": me["avatar_url"]}}


@router.get("/{handle}/gallery")
def gallery(handle: Handle, user: OptionalUser, db: Db) -> dict:
    who = person(db, handle, user)
    if who is None:
        return {"private": True, "photos": []}
    hidden = hidden_urls(db, who["id"])  # photos the host chose to hide are left out for everyone
    return {"private": False, "photos": gallery_photos(db, who["id"], GALLERY_MAX, frozenset(hidden))}


class PhotoIn(BaseModel):
    url: str = Field(min_length=1, max_length=600)


@me_router.get("/gallery")
def my_gallery(user: LoggedIn, db: Db) -> dict:
    """Your own Gallery with the hidden photos marked, so you can curate it."""
    hidden = hidden_urls(db, user.id)
    return {"photos": [{**p, "hidden": p["url"] in hidden} for p in gallery_photos(db, user.id)]}


@me_router.put("/gallery/hidden", status_code=204)
def hide_photo(body: PhotoIn, user: LoggedIn, db: Db) -> Response:
    if body.url not in {p["url"] for p in gallery_photos(db, user.id, limit=100_000)}:  # any of your photos, not only the first 300
        raise HTTPException(404, "That photo isn't in your Gallery")
    db.execute("insert into public.hidden_gallery_photos (user_id, url) values (%s, %s) on conflict do nothing", (user.id, body.url))
    return Response(status_code=204)


@me_router.delete("/gallery/hidden", status_code=204)
def show_photo(body: PhotoIn, user: LoggedIn, db: Db) -> Response:
    db.execute("delete from public.hidden_gallery_photos where user_id = %s and url = %s", (user.id, body.url))
    return Response(status_code=204)


@router.get("/{handle}/reviews")
def reviews(handle: Handle, user: OptionalUser, db: Db, before: datetime | None = Query(default=None)) -> dict:
    who = person(db, handle, user)
    if who is None:
        return {"private": True, "reviews": [], "next": None}
    stars, n = rating_of(db, who["id"])
    rows = db.execute(
        f"""select a.event_id, e.data->>'title' as event_title, a.mood, {STARS} as stars,
                   case when p.public_profile and p.attended_visibility = 'public' then a.note end as note, a.created_at,
                   case when p.public_profile and p.attended_visibility = 'public' then p.handle end as handle,
                   case when p.public_profile and p.attended_visibility = 'public' then p.full_name end as full_name,
                   case when p.public_profile and p.attended_visibility = 'public' then p.avatar_url end as avatar_url
            from public.attendances a join public.events e on e.id = a.event_id join public.profiles p on p.id = a.user_id
            where {HOSTED} and a.mood is not null and {GUEST}
              and (%s::timestamptz is null or a.created_at < %s::timestamptz)
            order by a.created_at desc limit 21""", (who["id"], before, before)).fetchall()
    more = len(rows) > 20
    page = rows[:20]
    return {"private": False, "rating": stars, "ratings": n, "reviews": page, "next": page[-1]["created_at"].isoformat() if more else None}
