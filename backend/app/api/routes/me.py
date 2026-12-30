"""The logged-in person's own profile."""

import re
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from psycopg import Connection, errors
from pydantic import BaseModel, Field, field_validator

from app.api.routes.activity import forget_suggestions
from app.auth import LoggedIn
from app.config import get_settings
from app.db import get_db

router = APIRouter(prefix="/me", tags=["me"])
Db = Annotated[Connection, Depends(get_db)]
MUMBAI = timezone(timedelta(hours=5, minutes=30))  # India has one time zone and no daylight saving

COLUMNS = (
    "id, full_name, avatar_url, city, role, phone, host_kind, link, about, wants_call, onboarded_at, welcome_done_at,"
    " handle, instagram, youtube, x_handle, badge, account_type, birthday, attended_visibility, created_at, updated_at, call_when,"
    " notify_event_alerts, notify_reminders, notify_friends, notify_comments, notify_requests, public_profile"
)


# What a "How will you use PBJ?" answer shows on the public profile. PBJ Select is not here: only the team gives that badge.
KIND_SHOWS = {
    "Host": {"badge": "newbie"},
    "Spontaneous Planner": {"badge": "sponty"},
    "Venue": {"account_type": "venue"},
    "Brand": {"account_type": "brand"},
    "Sponsor": {"account_type": "sponsor"},
}
# what the signed-out "People to follow" list shows of a person, or picks them by
SHOWN_IN_SUGGESTIONS = {"handle", "full_name", "avatar_url", "badge", "city", "about", "public_profile"}
UNTOUCHED = {"badge": "vibes", "account_type": "person"}  # what every profile starts with


class ProfileUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    avatar_url: str | None = Field(default=None, max_length=500)
    city: str | None = Field(default=None, max_length=80)
    phone: str | None = Field(default=None, max_length=40)
    host_kind: str | None = Field(default=None, max_length=80)
    link: str | None = Field(default=None, max_length=300)
    about: str | None = Field(default=None, max_length=600)  # the one short "about me" text, shown on the public profile too
    wants_call: bool | None = None
    call_when: Literal["evening", "weekend"] | None = None  # when they'd like the pilot host call
    # the Settings → Notifications switches
    notify_event_alerts: bool | None = None
    notify_reminders: bool | None = None
    notify_friends: bool | None = None
    notify_comments: bool | None = None
    notify_requests: bool | None = None
    public_profile: bool | None = None  # off: others see only name, photo and bio
    onboarded: bool | None = None  # true marks the welcome steps as done (the first time only)
    welcome_done: bool | None = None  # true: they finished or skipped the first-sign-in welcome (no name or role needed; the first time only)
    # Letters, numbers, dots and underscores, 3 to 30 characters. Always saved in lowercase.
    handle: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_.]{3,30}$")
    instagram: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_.]{1,40}$")
    youtube: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_.@-]{1,60}$")
    x_handle: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_]{1,40}$")
    # People pick these themselves. "exclusive" is given by the PBJ team only.
    badge: Literal["vibes", "sponty", "newbie", "pro"] | None = None
    # person, brand, venue or community. Free to pick, no approval needed
    account_type: Literal["person", "brand", "venue", "community", "sponsor"] | None = None
    birthday: date | None = None
    # who can see the events this person went to ("I went"): everyone, only people they follow back... see activity.py
    attended_visibility: Literal["public", "followers", "private"] | None = None

    @field_validator("handle")
    @classmethod
    def lower_handle(cls, value: str | None) -> str | None:
        return value.lower() if value else value

    @field_validator("badge", "account_type", "city", "attended_visibility")
    @classmethod
    def not_empty(cls, value: str | None) -> str:
        # these always have a value in the database (sending null is a mistake, not "clear it")
        if value is None:
            raise ValueError("can't be empty")
        return value

    @field_validator("birthday")
    @classmethod
    def real_birthday(cls, value: date | None) -> date | None:
        if value is not None and not (date(1900, 1, 1) <= value <= datetime.now(MUMBAI).date()):
            raise ValueError("must be a real birthday: not in the future, and not before 1900")
        return value


@router.get("")
def read_me(user: LoggedIn, db: Db) -> dict:
    # call_status: where their pilot host call stands (the team's note stays out)
    row = db.execute(f"""select {COLUMNS}, call_status from public.profiles
                         left join lateral (select status as call_status from public.call_requests where user_id = profiles.id) c on true
                         where id = %s""", (user.id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Profile not found")
    return {**row, "email": user.email}


PHOTO_NAME = re.compile(r"[A-Za-z0-9._-]+")


def _own_photo(url: str, user_id) -> bool:
    """A profile photo must be one this person uploaded to their own profile folder in our storage:
    <supabase>/storage/v1/object/public/images/<their id>/profile/<file name>. The database checks the same shape."""
    base = get_settings().supabase_url.rstrip("/")
    prefix = f"{base}/storage/v1/object/public/images/{user_id}/profile/"
    name = url[len(prefix):]
    # just a plain file name: no more slashes, no "..", no %-escapes (so an encoded "%2e%2e" can't point elsewhere), no quotes
    return bool(base) and url.startswith(prefix) and PHOTO_NAME.fullmatch(name) is not None and ".." not in name


@router.patch("")
def update_me(body: ProfileUpdate, user: LoggedIn, db: Db) -> dict:
    changes = body.model_dump(exclude_unset=True)
    onboarded = changes.pop("onboarded", None)
    welcome_done = changes.pop("welcome_done", None)
    if changes.get("host_kind") == "PBJ Exclusive Host":  # the old name, still sent by pages opened before the rename
        changes["host_kind"] = "PBJ Select Host"
    for flag in ("wants_call", "notify_event_alerts", "notify_reminders", "notify_friends", "notify_comments", "notify_requests", "public_profile"):
        if flag in changes and changes[flag] is None:
            del changes[flag]  # always yes or no in the database
    if changes.get("avatar_url") and not _own_photo(changes["avatar_url"], user.id):
        raise HTTPException(422, "Profile photo must be uploaded through the site")
    current = read_me(user, db) if onboarded or welcome_done else None  # read once, used by both checks below
    if onboarded:
        # The welcome step counts as done only with a name and "who are you" (from this request or already saved)
        name = changes["full_name"] if "full_name" in changes else current.get("full_name")
        kind = changes["host_kind"] if "host_kind" in changes else current.get("host_kind")
        if not (name or "").strip() or not (kind or "").strip():
            raise HTTPException(422, "Add your name and who you are first")
    if onboarded or welcome_done:
        # The first answer fills in the profile. After that the profile is theirs to change, so it is never overwritten.
        if not current.get("onboarded_at") and not current.get("welcome_done_at"):
            kind = changes.get("host_kind") or current.get("host_kind")
            for column, value in KIND_SHOWS.get(kind, {}).items():
                if column not in changes and current.get(column) == UNTOUCHED[column]:
                    changes[column] = value
    sets = [f"{name} = %({name})s" for name in changes]  # names come from the model, not the user
    if onboarded:
        sets.append("onboarded_at = coalesce(onboarded_at, now())")
    if welcome_done:
        sets.append("welcome_done_at = coalesce(welcome_done_at, now())")
    if sets:
        sets = ", ".join(sets)
        try:
            db.execute(f"update public.profiles set {sets} where id = %(id)s", {**changes, "id": user.id})
        except errors.UniqueViolation:
            raise HTTPException(409, "That handle is taken") from None
        if changes.keys() & SHOWN_IN_SUGGESTIONS:
            db.commit()  # saved first, so the suggestions can't be rebuilt from the old profile
            forget_suggestions()  # a profile made private (or renamed) must not linger in the kept suggestions
    return read_me(user, db)


class DeleteAccount(BaseModel):
    # Typed by the person in the website, so an account is never deleted by a slip or a stray request
    confirm: Literal["DELETE"]


@router.delete("", status_code=204)
def delete_me(body: DeleteAccount, user: LoggedIn, db: Db) -> Response:
    """Deletes the logged-in person's account for good (India's DPDP Act: the right to erasure).

    Removing the login removes everything linked to it: the profile, events they host (with those events' private details,
    tickets and chats), their own tickets, chat memberships and messages. Sign-ups and forms they sent while signed in are
    deleted too. Their photos are removed from storage by the website just before it calls this (storage only lets them
    delete their own folder).
    """
    if db.execute("""select 1 from public.events e join public.tickets t on t.event_id = e.id
                     where e.host_id = %s and e.status <> 'cancelled' and (coalesce(e.ends_on, e.starts_on, current_date) >= (now() at time zone 'Asia/Kolkata')::date
                          or coalesce(e.data->>'postponed', '') = 'true')
                       and t.paid_at is not null and t.refund_due_at is null limit 1""", (user.id,)).fetchone():
        raise HTTPException(409, "People have paid for one of your events. Cancel it first so they are refunded.")
    db.execute("delete from public.leads where user_id = %s", (user.id,))
    db.execute("delete from auth.users where id = %s", (user.id,))
    db.commit()  # gone first, so the suggestions can't be rebuilt with them in it
    forget_suggestions()
    return Response(status_code=204)
