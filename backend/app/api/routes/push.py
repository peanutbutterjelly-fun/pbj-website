"""Push messages: a browser signs up to get notes as pop-ups (Web Push).

  GET    /api/push/key        the public key a browser needs to sign up (enabled false when push isn't set up on the server)
  PUT    /api/me/push         this browser signs up: its address from the push service + two keys
  DELETE /api/me/push         this browser signs out ({endpoint} in the body)

The server later sends to these addresses, so only the big browsers' own push services are accepted (a made-up address
could otherwise make the server call any website). The sending is in app/notifier.py."""

from typing import Annotated
import posixpath
import re
from urllib.parse import urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException, Response
from psycopg import Connection
from pydantic import BaseModel, Field

from app.auth import LoggedIn
from app.config import get_settings
from app.db import get_db

router = APIRouter(tags=["push"])
Db = Annotated[Connection, Depends(get_db)]

# The push services real browsers hand out, matched exactly (no "anything on google.com"):
#   Chrome/Edge/Brave/Android  fcm.googleapis.com, and jmt17.google.com (Chrome's newer addresses) under /fcm/send/ only
#   Firefox                    updates.push.services.mozilla.com
#   Safari (iPhone and Mac)    web.push.apple.com and other *.push.apple.com
#   Windows (old Edge)         *.notify.windows.com
EXACT_HOSTS = {"fcm.googleapis.com": "/", "jmt17.google.com": "/fcm/send/", "updates.push.services.mozilla.com": "/"}
HOST_SUFFIXES = (".push.apple.com", ".notify.windows.com")
SAFE_PATH = re.compile(r"[A-Za-z0-9/_\-.~:=+!]*")  # no %, no backslash, no spaces: nothing a web library would rewrite
SAFE_QUERY = re.compile(r"[A-Za-z0-9_\-.~:=+&%]*")  # Windows puts its token in ?token=..., percent-encoded
MAX_PER_PERSON = 10  # phones, laptops...; the oldest sign-up goes when there are more


def allowed_endpoint(url: str) -> bool:
    """True only for an https address on a browser push service that no library would rewrite before sending.
    Tricks like /fcm/send/../../other, %2e%2e, // or a backslash could make "google.com/fcm/send/..." land somewhere else."""
    try:
        u = urlsplit(url)
        port = u.port
    except ValueError:
        return False
    host, path = u.hostname or "", u.path
    if u.scheme != "https" or u.netloc != host or port is not None or u.fragment or "#" in url:
        return False  # also no user@, no :port, no capital letters or dots at the end of the name
    if not path.startswith("/") or not SAFE_PATH.fullmatch(path) or not SAFE_QUERY.fullmatch(u.query):
        return False
    if "//" in path or any(seg in (".", "..") for seg in path.split("/")) or "%2e" in u.query.lower():
        return False
    if urlunsplit(("https", host, posixpath.normpath(path) + ("/" if path.endswith("/") and path != "/" else ""), u.query, "")) != url:
        return False  # what a library would send to must be exactly what we checked
    if host in EXACT_HOSTS:
        return path.startswith(EXACT_HOSTS[host]) and len(path) > len(EXACT_HOSTS[host])
    return host.endswith(HOST_SUFFIXES) and all(host.split("."))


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
    mine = db.execute(
        """insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (%s, %s, %s, %s)
           on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, created_at = now()
           where push_subscriptions.user_id = excluded.user_id
           returning id""",
        (user.id, body.endpoint, body.keys.p256dh, body.keys.auth),
    ).fetchone()
    if mine is None:
        # A browser address someone else already signed up stays theirs (their own sign-out removes it): sending in an
        # address must never take another person's pop-ups. The website then asks its browser for a fresh address.
        raise HTTPException(409, "This browser is signed up for another account")
    db.execute(
        """delete from public.push_subscriptions where user_id = %s and id not in
             (select id from public.push_subscriptions where user_id = %s order by created_at desc, id desc limit %s)""",
        (user.id, user.id, MAX_PER_PERSON),
    )
    return Response(status_code=204)


class Endpoint(BaseModel):
    endpoint: str = Field(min_length=20, max_length=1000)


@router.delete("/me/push", status_code=204)
def unsubscribe(body: Endpoint, user: LoggedIn, db: Db) -> Response:
    # The address is in the body, not the link, so it never lands in server or proxy logs
    db.execute("delete from public.push_subscriptions where user_id = %s and endpoint = %s", (user.id, body.endpoint))  # only ever my own
    return Response(status_code=204)
