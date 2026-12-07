"""Notifications that nobody asked for in the moment: new-event alerts, reminders and friends activity.

Every note goes into public.notifications (the bell and Messages read it) and only if the person's Settings switch is on.
Each note has a dedupe key, so running a job twice never sends twice. No emails or push messages yet: in-app only.

  - event alerts      announce_new_events(): events by real hosts that went live and haven't been announced, to members in the
                      event's city (at most 3 per host a day).
  - reminders         send_reminders(): the day before, and the morning of, an event someone is going to.
  - friends activity  friend_went(): when someone says they went, to their followers (only as far as their privacy choice allows).

run_jobs() runs the first two; app/main.py calls it every few minutes while the server is up.
send_pushes() turns new notes into push messages (pop-ups on phones and computers that signed up); main.py runs it every 20 seconds.
"""

import json
import logging
from uuid import UUID

from psycopg import Connection

from app.config import get_settings

log = logging.getLogger("pbj.notifier")

TODAY = "(now() at time zone 'Asia/Kolkata')::date"
MORNING_HOUR = 8  # "today" reminders go out from 8 am Mumbai time
LIVE = "e.status in ('published', 'coming', 'soldout') and e.hidden_at is null"


# Only events by a real host are announced: someone staff made a host (or admin), or who finished the welcome steps
# (a name and what kind of host they are; the server sets onboarded_at only then).
REAL_HOST = """(h.role in ('host', 'admin')
                 or (h.onboarded_at is not null and coalesce(btrim(h.full_name), '') <> '' and coalesce(btrim(h.host_kind), '') <> ''))"""
HOST_DAILY_ALERTS = 3  # at most this many events per host announced in any 24 hours; the rest are passed over, not queued


def announce_new_events(db: Connection) -> int:
    """Tell members about events that just went live. Sponty plans (type 'guestlist') are private-ish and not announced.

    Alerts go out without staff review, so to keep them from being used for spam: only real hosts' events, at most
    HOST_DAILY_ALERTS per host a day, and an event is looked at once (alerted_at is set whether or not it was announced).
    """
    events = db.execute(
        f"""select e.id, e.host_id, e.data->>'title' as title, e.data->>'city' as city,
                   coalesce(e.starts_on, e.ends_on) >= {TODAY} as upcoming, {REAL_HOST} as real_host
            from public.events e
            left join public.profiles h on h.id = e.host_id
            where e.alerted_at is null and {LIVE} and coalesce(e.data->>'type', '') <> 'guestlist'
            order by e.created_at limit 50"""
    ).fetchall()
    sent = 0
    for ev in events:
        db.execute("update public.events set alerted_at = now() where id = %s", (ev["id"],))
        if not ev["upcoming"] or not (ev["title"] or "").strip() or not ev["real_host"]:
            continue  # already over, no name to show, or not by a real host
        recent = db.execute(
            "select count(*) as n from public.event_alerts_sent where host_id = %s and sent_at > now() - interval '24 hours'",
            (ev["host_id"],),
        ).fetchone()["n"]
        if recent >= HOST_DAILY_ALERTS:
            continue  # this host had enough announcements today
        first = db.execute(
            "insert into public.event_alerts_sent (event_id, host_id) values (%s, %s) on conflict do nothing",
            (ev["id"], ev["host_id"]),
        ).rowcount
        if not first:
            continue  # announced before (deleted and saved again under the same id)
        cur = db.execute(
            """insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
               select p.id, %s, 'event_alert', left('New in ' || %s || ': ' || %s, 300), 'event_alert:' || %s
               from public.profiles p
               where p.notify_event_alerts and p.id <> %s and lower(p.city) = lower(%s)
               on conflict do nothing""",
            (ev["id"], ev["city"] or "Mumbai", ev["title"].strip(), ev["id"], ev["host_id"], ev["city"] or "Mumbai"),
        )
        sent += cur.rowcount
    return sent


def send_reminders(db: Connection) -> int:
    """A note the day before, and (from 8 am) the day of, an event the person is going to."""
    sent = 0
    for label, day_sql, word, when in (
        ("day-before", f"{TODAY} + 1", "Tomorrow", True),
        ("day-of", TODAY, "Today", f"extract(hour from now() at time zone 'Asia/Kolkata') >= {MORNING_HOUR}"),
    ):
        if when is not True:
            ok = db.execute(f"select {when} as ok").fetchone()["ok"]
            if not ok:
                continue
        cur = db.execute(
            f"""insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
                select t.user_id, e.id, 'reminder', left(%s || ': ' || (e.data->>'title'), 300), 'reminder:' || e.id || ':' || %s
                from public.tickets t
                join public.events e on e.id = t.event_id
                join public.profiles p on p.id = t.user_id
                where t.status = 'going' and p.notify_reminders and {LIVE}
                  and coalesce(e.starts_on, e.ends_on) = {day_sql} and coalesce(e.data->>'title', '') <> ''
                on conflict do nothing""",
            (word, label),
        )
        sent += cur.rowcount
    return sent


def friend_went(db: Connection, user_id: UUID, event_id: str) -> int:
    """Someone said they went: tell the people who follow them, unless their profile or their attended list is private."""
    cur = db.execute(
        """insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
           select f.follower_id, e.id, 'friend_activity',
                  left(coalesce(nullif(btrim(me.full_name), ''), me.handle, 'Someone') || ' went to ' || (e.data->>'title'), 300),
                  'friend:' || me.id || ':' || e.id
           from public.follows f
           join public.profiles me on me.id = f.followee_id
           join public.profiles fan on fan.id = f.follower_id
           join public.events e on e.id = %s
           where f.followee_id = %s and me.public_profile and me.attended_visibility <> 'private' and fan.notify_friends
             and e.status <> 'draft' and e.hidden_at is null and coalesce(e.data->>'title', '') <> ''
           on conflict do nothing""",
        (event_id, user_id),
    )
    return cur.rowcount


def run_jobs(db: Connection) -> dict:
    return {"event_alerts": announce_new_events(db), "reminders": send_reminders(db)}


# ---------- push messages ----------

PUSH_TITLES = {"event_alert": "New on PB&J", "reminder": "Coming up", "friend_activity": "Friends", "requested": "New request",
               "joined": "New guest", "accepted": "You're in", "declined": "PB&J", "removed": "PB&J", "waitlisted": "Waiting list", "spot_open": "A spot opened", "comment": "New comment"}


def push_url(kind: str, event_id: str | None) -> str:
    """Where a tap on the pop-up goes: a planner's notes open the dashboard, a guest's open the event."""
    if kind in ("requested", "joined"):
        return "/dashboard.html"
    return f"/spontys.html#/e/db-{event_id}" if event_id else "/spontys.html#/notifications"


def _no_redirects_session():
    """A web session that never follows a redirect: a push service answering "go over there" must not send the server elsewhere."""
    import requests  # comes with pywebpush

    class NoRedirects(requests.Session):
        def __init__(self):
            super().__init__()
            self.max_redirects = 0

        def request(self, *args, **kwargs):
            kwargs["allow_redirects"] = False
            return super().request(*args, **kwargs)

    return NoRedirects()


def _web_push(sub: dict, payload: str) -> None:
    from pywebpush import webpush  # imported here so the server still starts if the library is missing

    from app.api.routes.push import allowed_endpoint

    if not allowed_endpoint(sub["endpoint"]):  # checked at sign-up too; checked again right before the server calls it
        raise ValueError("not a push service address")
    s = get_settings()
    with _no_redirects_session() as session:
        webpush(subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}}, data=payload,
                vapid_private_key=s.vapid_private_key, vapid_claims={"sub": s.vapid_subject}, ttl=86400, timeout=10,
                requests_session=session)


PUSH_FRESH = "30 minutes"  # older notes stay in the bell but don't pop up (say, after push keys are first added or the server was down)
PUSH_TRIES = 5  # a pop-up is tried at most this many times per browser
PUSH_BACKOFF = 30  # seconds before the first retry; it doubles each time (30 s, 1, 2, 4 minutes)


def _retryable(err: Exception) -> bool:
    """Only "busy" answers (429, 5xx) and timeouts are worth trying again; anything else would fail the same way."""
    status = getattr(getattr(err, "response", None), "status_code", None)
    if status is not None:
        return status == 429 or 500 <= status < 600
    return isinstance(err, TimeoutError) or "Timeout" in type(err).__name__


def send_pushes(db: Connection, send=None) -> int:
    """Send each new note once to every browser its person signed up. Dead sign-ups (the browser says gone) are removed.
    Does nothing, and leaves the notes waiting, while the server has no push keys.
    The batch is claimed and committed first, then sent outside any transaction (sends can be slow and must not hold locks).
    A send that failed because the push service was busy or slow is tried again later for that one browser only, waiting
    longer each time, at most PUSH_TRIES times; other failures aren't retried."""
    s = get_settings()
    if send is None:
        if not (s.vapid_private_key and s.vapid_public_key):
            return 0
        send = _web_push
    # claim a batch of new notes (skip locked: two servers never send the same note)
    rows = db.execute(
        f"""update public.notifications set pushed_at = now() where id in (
              select id from public.notifications where pushed_at is null and created_at > now() - interval '{PUSH_FRESH}'
              order by id limit 200 for update skip locked)
            returning id, user_id, kind, body, event_id"""
    ).fetchall()
    jobs = []  # (note, browser, tries so far)
    if rows:
        subs_by_user: dict = {}
        for sub in db.execute(
            "select id, user_id, endpoint, p256dh, auth from public.push_subscriptions where user_id = any(%s)",
            (list({n["user_id"] for n in rows}),),
        ).fetchall():
            subs_by_user.setdefault(sub["user_id"], []).append(sub)
        jobs = [(n, sub, 0) for n in rows for sub in subs_by_user.get(n["user_id"], [])]
    # and the retries that are due (held for 10 minutes while being sent, so a crash just means a later retry)
    for r in db.execute(
        """with due as (select notification_id, subscription_id from public.push_retries where next_at <= now()
                        order by next_at limit 200 for update skip locked),
                claimed as (update public.push_retries r set next_at = now() + interval '10 minutes' from due
                            where r.notification_id = due.notification_id and r.subscription_id = due.subscription_id
                            returning r.notification_id, r.subscription_id, r.attempts)
           select c.attempts, n.id, n.user_id, n.kind, n.body, n.event_id, s.id as sub_id, s.endpoint, s.p256dh, s.auth
           from claimed c join public.notifications n on n.id = c.notification_id join public.push_subscriptions s on s.id = c.subscription_id"""
    ).fetchall():
        jobs.append((r, {"id": r["sub_id"], "endpoint": r["endpoint"], "p256dh": r["p256dh"], "auth": r["auth"]}, r["attempts"]))
    db.commit()  # the claim is saved and every lock let go before anything is sent

    sent, gone, done, again = 0, set(), [], []
    for n, sub, tries in jobs:
        if sub["id"] in gone:
            continue
        payload = json.dumps({"title": PUSH_TITLES.get(n["kind"], "PB&J"), "body": n["body"], "url": push_url(n["kind"], n["event_id"]),
                              "tag": f"n{n['id']}"})  # same tag on a retry, so a browser that already got it shows it once
        try:
            send(sub, payload)
            sent += 1
            if tries:
                done.append((n["id"], sub["id"]))
        except Exception as err:  # noqa: BLE001  (the library raises its own error type; we only look at the answer)
            status = getattr(getattr(err, "response", None), "status_code", None)
            if status in (404, 410):
                gone.add(sub["id"])
            elif _retryable(err) and tries + 1 < PUSH_TRIES:
                again.append((n["id"], sub["id"], tries + 1, PUSH_BACKOFF * 2**tries))
                log.warning("push failed (%s): %s, will try again", status, type(err).__name__)
            else:
                if tries:
                    done.append((n["id"], sub["id"]))
                log.warning("push failed (%s): %s, giving up", status, type(err).__name__)
    if gone:
        db.execute("delete from public.push_subscriptions where id = any(%s)", (list(gone),))  # their retries go with them
    for nid, sid in done:
        db.execute("delete from public.push_retries where notification_id = %s and subscription_id = %s", (nid, sid))
    for nid, sid, tries, wait in again:
        if sid in gone:
            continue
        db.execute(
            """insert into public.push_retries (notification_id, subscription_id, attempts, next_at)
               select n.id, s.id, %s, now() + make_interval(secs => %s)
               from public.notifications n, public.push_subscriptions s where n.id = %s and s.id = %s
               on conflict (notification_id, subscription_id) do update set attempts = excluded.attempts, next_at = excluded.next_at""",
            (tries, wait, nid, sid),
        )
    db.commit()
    return sent
