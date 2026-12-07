"""Notifications that nobody asked for in the moment: new-event alerts, reminders and friends activity.

Every note goes into public.notifications (the bell and Messages read it) and only if the person's Settings switch is on.
Each note has a dedupe key, so running a job twice never sends twice. No emails or push messages yet: in-app only.

  - event alerts      announce_new_events(): events that went live and haven't been announced, to members in the event's city.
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


def announce_new_events(db: Connection) -> int:
    """Tell members about events that just went live. Sponty plans (type 'guestlist') are private-ish and not announced."""
    events = db.execute(
        f"""select e.id, e.host_id, e.data->>'title' as title, e.data->>'city' as city,
                   coalesce(e.starts_on, e.ends_on) >= {TODAY} as upcoming
            from public.events e
            where e.alerted_at is null and {LIVE} and coalesce(e.data->>'type', '') <> 'guestlist'
            order by e.created_at limit 50"""
    ).fetchall()
    sent = 0
    for ev in events:
        db.execute("update public.events set alerted_at = now() where id = %s", (ev["id"],))
        if not ev["upcoming"] or not (ev["title"] or "").strip():
            continue  # already over, or no name to show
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


def _web_push(sub: dict, payload: str) -> None:
    from pywebpush import webpush  # imported here so the server still starts if the library is missing

    s = get_settings()
    webpush(subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}}, data=payload,
            vapid_private_key=s.vapid_private_key, vapid_claims={"sub": s.vapid_subject}, ttl=86400, timeout=10)


PUSH_FRESH = "30 minutes"  # older notes stay in the bell but don't pop up (say, after push keys are first added or the server was down)


def send_pushes(db: Connection, send=None) -> int:
    """Send each new note once to every browser its person signed up. Dead sign-ups (the browser says gone) are removed.
    Does nothing, and leaves the notes waiting, while the server has no push keys.
    The batch is claimed and committed first, then sent outside any transaction (sends can be slow and must not hold locks);
    a note whose send failed for another reason (busy, timeout) is put back to be tried again on the next round."""
    s = get_settings()
    if send is None:
        if not (s.vapid_private_key and s.vapid_public_key):
            return 0
        send = _web_push
    # claim a batch (skip locked: two servers never send the same note)
    rows = db.execute(
        f"""update public.notifications set pushed_at = now() where id in (
              select id from public.notifications where pushed_at is null and created_at > now() - interval '{PUSH_FRESH}'
              order by id limit 200 for update skip locked)
            returning id, user_id, kind, body, event_id"""
    ).fetchall()
    subs_by_user: dict = {}
    if rows:
        for sub in db.execute(
            "select id, user_id, endpoint, p256dh, auth from public.push_subscriptions where user_id = any(%s)",
            (list({n["user_id"] for n in rows}),),
        ).fetchall():
            subs_by_user.setdefault(sub["user_id"], []).append(sub)
    db.commit()  # the claim is saved and every lock let go before anything is sent

    sent, gone, retry = 0, set(), set()
    for n in rows:
        payload = json.dumps({"title": PUSH_TITLES.get(n["kind"], "PB&J"), "body": n["body"], "url": push_url(n["kind"], n["event_id"]),
                              "tag": f"n{n['id']}"})
        for sub in subs_by_user.get(n["user_id"], []):
            if sub["id"] in gone:
                continue
            try:
                send(sub, payload)
                sent += 1
            except Exception as err:  # noqa: BLE001  (the library raises its own error type; we only look at the answer)
                status = getattr(getattr(err, "response", None), "status_code", None)
                if status in (404, 410):
                    gone.add(sub["id"])
                else:
                    retry.add(n["id"])  # same tag, so a browser that already got it just shows it once
                    log.warning("push failed (%s): %s", status, type(err).__name__)
    if gone:
        db.execute("delete from public.push_subscriptions where id = any(%s)", (list(gone),))
    if retry:
        db.execute("update public.notifications set pushed_at = null where id = any(%s)", (list(retry),))
    db.commit()
    return sent
