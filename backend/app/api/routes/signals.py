"""What the For you options (Exclusive, Sponty, Trending) need to know about events.
  - GET /api/event-signals?ids=…  for up to 50 events anyone may see: the host's badge and public name, and how much happened around each lately

Anyone may ask, like the comment counts. Only events that are live and not hidden by staff are answered, so a draft or a
taken-down event never shows up here. Nothing about who reacted, saved or joined leaves the server, only a single "heat" number.
"""

import re
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from psycopg import Connection

from app.db import get_db

router = APIRouter(tags=["signals"])
Db = Annotated[Connection, Depends(get_db)]
EVENT_ID = re.compile(r"^[a-z0-9-]{3,40}$")
RECENT_DAYS = 14  # activity older than this no longer counts as trending


@router.get("/event-signals")
def signals(db: Db, ids: Annotated[str, Query(max_length=2500)]) -> dict:
    wanted = [i for i in dict.fromkeys(ids.split(",")) if EVENT_ID.match(i)][:50]
    if not wanted:
        return {}
    rows = db.execute(
        """select e.id, p.badge, p.handle, p.full_name, p.avatar_url, p.city, p.about, p.public_profile, p.created_at as joined_at,
             (select count(*) from public.tickets t where t.event_id = e.id and t.status in ('going', 'requested')
                and t.created_at > now() - make_interval(days => %(days)s)) as joined,
             (select count(*) from public.saved_items s where s.event_id = e.id
                and s.created_at > now() - make_interval(days => %(days)s)) as saved,
             (select count(*) from public.reactions r where r.event_id = e.id
                and r.created_at > now() - make_interval(days => %(days)s)) as reacted,
             (select count(*) from public.event_comments c where c.event_id = e.id
                and c.created_at > now() - make_interval(days => %(days)s)) as talked
           from public.events e join public.profiles p on p.id = e.host_id
           where e.id = any(%(ids)s) and e.status <> 'draft' and e.hidden_at is null""",
        {"ids": wanted, "days": RECENT_DAYS}).fetchall()
    # joining counts most, then saving, then a reaction or a comment
    out = {}
    for r in rows:
        host = None
        if r["handle"]:  # a host with no handle yet has no profile page to open
            host = {"handle": r["handle"], "name": r["full_name"] or r["handle"], "joined": r["joined_at"].strftime("%b %Y"),
                    "avatar_url": r["avatar_url"]}
            host["about"] = r["about"] or ""  # a bio shows even on a private profile, as on its own page
            if r["public_profile"]:
                host["city"] = r["city"] or ""
        out[r["id"]] = {"badge": r["badge"], "host": host, "heat": 3 * r["joined"] + 2 * r["saved"] + r["reacted"] + r["talked"]}
    return out
