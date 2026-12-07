"""Push messages: a browser signs up to get notes as pop-ups (Web Push).

  GET    /api/push/key        the public key a browser needs to sign up (enabled false when push isn't set up on the server)
  PUT    /api/me/push         this browser signs up: its address from the push service + two keys
  DELETE /api/me/push         this browser signs out (?endpoint=...)

The server later sends to these addresses, so only the big browsers' own push services are accepted (a made-up address
could otherwise make the server call any website). The sending is in app/notifier.py."""

from typing import Annotated
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from psycopg import Connection
from pydantic import BaseModel, Field

from app.auth import LoggedIn
from app.config import get_settings
from app.db import get_db

router = APIRouter(tags=["push"])
Db = Annotated[Connection, Depends(get_db)]

# Chrome/Edge/Brave/Android (FCM: fcm.googleapis.com, and now also names like jmt17.google.com under /fcm/send/), Firefox, Safari (iPhone and Mac), old Edge/Windows
PUSH_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "web.push.apple.com", "notify.windows.com")
GOOGLE_PUSH_PATHS = ("/fcm/send/", "/fcm/connect/", "/wp/")  # on google.com only these paths are push addresses
MAX_PER_PERSON = 10  # phones, laptops...; the oldest sign-up goes when there are more


def allowed_endpoint(url: str) -> bool:
    try:
        u = urlparse(url)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    google = (host == "google.com" or host.endswith(".google.com")) and u.path.startswith(GOOGLE_PUSH_PATHS)
    return u.scheme == "https" and u.port in (None, 443) and not u.username and (google or any(host == h or host.endswith("." + h) for h in PUSH_HOSTS))


class Keys(BaseModel):
    p256dh: str = Field(min_length=20, max_length=200)
    auth: str = Field(min_length=8, max_length=100)


class Subscription(BaseModel):
    endpoint: str = Field(min_length=20, max_length=1000)
    keys: Keys


@router.get("/push/key")
def push_key() -> dict:
    s = get_settings()
    on = bool(s.vapid_private_key and s.vapid_public_key)
    return {"enabled": on, "key": s.vapid_public_key if on else None}


@router.put("/me/push", status_code=204)
def subscribe(body: Subscription, user: LoggedIn, db: Db) -> Response:
    s = get_settings()
    if not (s.vapid_private_key and s.vapid_public_key):
        raise HTTPException(503, "Push messages are not switched on yet")
    if not allowed_endpoint(body.endpoint):
        raise HTTPException(422, "That isn't a push address we can use")
    db.execute(
        """insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (%s, %s, %s, %s)
           on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now()""",
        (user.id, body.endpoint, body.keys.p256dh, body.keys.auth),
    )
    db.execute(
        """delete from public.push_subscriptions where user_id = %s and id not in
             (select id from public.push_subscriptions where user_id = %s order by created_at desc, id desc limit %s)""",
        (user.id, user.id, MAX_PER_PERSON),
    )
    return Response(status_code=204)


@router.delete("/me/push", status_code=204)
def unsubscribe(user: LoggedIn, db: Db, endpoint: Annotated[str, Query(min_length=20, max_length=1000)]) -> Response:
    db.execute("delete from public.push_subscriptions where user_id = %s and endpoint = %s", (user.id, endpoint))  # only ever my own
    return Response(status_code=204)
