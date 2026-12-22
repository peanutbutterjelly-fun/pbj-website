"""What anyone can see about a person: their public profile page. No login needed, and never their email, phone, birthday, role or welcome answers."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from psycopg import Connection

from app.auth import OptionalUser
from app.db import get_db

router = APIRouter(prefix="/people", tags=["people"])
Db = Annotated[Connection, Depends(get_db)]

PUBLIC_COLUMNS = "handle, full_name, avatar_url, city, badge, account_type, about, instagram, youtube, x_handle, created_at"


@router.get("")
def search_people(db: Db, user: OptionalUser, q: Annotated[str, Query(max_length=60)] = "") -> dict:
    """Find people: members whose name or @handle contains what was typed. No login needed. Only people who have a handle,
    never yourself; a private profile comes back with just its name and photo, as on its own page; at least 2 letters (so the whole member list can't be read in one go) and at most 20 answers."""
    term = q.strip().lstrip("@").strip().lower()
    if len(term) < 2:
        return {"people": []}
    plain = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")  # a typed % or _ means itself, not "anything"
    rows = db.execute(
        """select handle, full_name, avatar_url, not public_profile as private,
                  case when public_profile then badge end as badge, case when public_profile then city end as city from public.profiles
           where handle is not null and id is distinct from %(me)s
             and (lower(handle) like %(any)s or lower(full_name) like %(any)s)
           order by lower(handle) = %(term)s desc, (lower(handle) like %(start)s or lower(full_name) like %(start)s) desc nulls last,
                    lower(coalesce(full_name, handle)), handle
           limit 20""",
        {"me": user.id if user else None, "term": term, "start": plain + "%", "any": "%" + plain + "%"},
    ).fetchall()
    return {"people": rows}


@router.get("/{handle}")
def read_person(db: Db, user: OptionalUser, handle: Annotated[str, Path(pattern=r"^[A-Za-z0-9_.]{3,30}$")]) -> dict:
    """A public profile. If the person turned "Public profile" off, everyone but them sees only their name and photo."""
    row = db.execute(f"select id, public_profile, {PUBLIC_COLUMNS} from public.profiles where lower(handle) = %s", (handle.lower(),)).fetchone()
    if row is None:
        raise HTTPException(404, "Person not found")
    person_id, public = row.pop("id"), row.pop("public_profile")
    if public or (user is not None and user.id == person_id):
        return {**row, "private": False}
    return {"handle": row["handle"], "full_name": row["full_name"], "avatar_url": row["avatar_url"], "private": True}
