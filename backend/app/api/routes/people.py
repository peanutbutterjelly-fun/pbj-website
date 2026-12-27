"""What anyone can see about a person: their public profile page. No login needed, and never their email, phone, birthday, role or welcome answers."""

from collections import deque
from time import monotonic
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from psycopg import Connection

from app.auth import OptionalUser
from app.db import get_db

router = APIRouter(prefix="/people", tags=["people"])
Db = Annotated[Connection, Depends(get_db)]

PUBLIC_COLUMNS = "handle, full_name, avatar_url, city, badge, account_type, about, instagram, youtube, x_handle, created_at"

# Search needs no login, so a browser (not a script) pace is enforced per address: this many searches per window.
SEARCH_LIMIT, SEARCH_WINDOW = 30, 60.0
_searches: dict[str, deque] = {}


def _over_the_limit(request: Request) -> bool:
    """A sliding window per caller address, kept in this process's memory (reset on restart, which is fine here)."""
    # Railway puts the real address last in X-Forwarded-For (earlier entries can be made up by the caller)
    forwarded = request.headers.get("x-forwarded-for", "")
    ip = forwarded.split(",")[-1].strip() or (request.client.host if request.client else "?")
    now = monotonic()
    if len(_searches) > 10_000:  # a crowd of one-off addresses must not grow the dict forever
        for stale in [k for k, q in _searches.items() if not q or now - q[-1] > SEARCH_WINDOW]:
            _searches.pop(stale, None)
    window = _searches.setdefault(ip, deque())
    while window and now - window[0] > SEARCH_WINDOW:
        window.popleft()
    if len(window) >= SEARCH_LIMIT:
        return True
    window.append(now)
    return False


@router.get("")
def search_people(db: Db, user: OptionalUser, request: Request, q: Annotated[str, Query(max_length=60)] = "") -> dict:
    """Find people: members whose name or @handle contains what was typed. No login needed. Only people who have a handle,
    never yourself. Results are slim cards: name, photo, and badge/city for public profiles. A private profile stays at name and photo here (its own page also shows the bio). At least 2 letters and at most 20 answers, paced per address."""
    if _over_the_limit(request):
        raise HTTPException(429, "Too many searches. Try again in a minute.")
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
    """A public profile. If the person turned "Public profile" off, everyone but them sees only their name, photo and bio."""
    row = db.execute(f"select id, public_profile, {PUBLIC_COLUMNS} from public.profiles where lower(handle) = %s", (handle.lower(),)).fetchone()
    if row is None:
        raise HTTPException(404, "Person not found")
    person_id, public = row.pop("id"), row.pop("public_profile")
    if public or (user is not None and user.id == person_id):
        return {**row, "private": False}
    return {"handle": row["handle"], "full_name": row["full_name"], "avatar_url": row["avatar_url"], "about": row["about"], "private": True}
