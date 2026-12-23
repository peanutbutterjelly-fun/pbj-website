"""What anyone can see about a person: their public profile page. No login needed, and never their email, phone, birthday, role or welcome answers."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path
from psycopg import Connection

from app.auth import OptionalUser
from app.db import get_db

router = APIRouter(prefix="/people", tags=["people"])
Db = Annotated[Connection, Depends(get_db)]

PUBLIC_COLUMNS = "handle, full_name, avatar_url, city, badge, account_type, about, instagram, youtube, x_handle, created_at"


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
