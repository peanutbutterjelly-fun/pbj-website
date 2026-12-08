"""Notifications that nobody asked for in the moment: new-event alerts, reminders and friends activity.

Every note goes into public.notifications (the bell and Messages read it) and only if the person's Settings switch is on.
Each note has a dedupe key, so running a job twice never sends twice. No emails or pop-ups: in-app only.

  - event alerts      announce_new_events(): events by real hosts that went live and haven't been announced, to members in the
                      event's city (at most 3 per host a day).
  - reminders         send_reminders(): the day before, and the morning of, an event someone is going to.
  - friends activity  friend_went(): when someone says they went, to their followers (only as far as their privacy choice allows).
                      friend_planning(): when they save or book a coming event.

run_jobs() runs the first two; app/main.py calls it every few minutes while the server is up.
"""

from uuid import UUID

from psycopg import Connection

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


def friend_planning(db: Connection, user_id: UUID, event_id: str, did: str) -> int:
    """Someone saved or booked a coming event (`did`: "saved" or "is going to"): tell their followers, once per event.

    Never for a private profile or a private attended list, and never for Sponty plans or women-only events: those
    would tell people where someone is going to be.
    """
    return db.execute(
        """insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
           select f.follower_id, e.id, 'friend_activity',
                  left(coalesce(nullif(btrim(me.full_name), ''), me.handle, 'Someone') || ' ' || %s || ' ' || (e.data->>'title'), 300),
                  'friendplan:' || me.id || ':' || e.id
           from public.follows f
           join public.profiles me on me.id = f.followee_id
           join public.profiles fan on fan.id = f.follower_id
           join public.events e on e.id = %s
           where f.followee_id = %s and me.public_profile and me.attended_visibility <> 'private' and fan.notify_friends
             and e.status in ('published', 'coming', 'soldout') and e.hidden_at is null and coalesce(e.data->>'title', '') <> ''
             and coalesce(e.ends_on, e.starts_on) >= (now() at time zone 'Asia/Kolkata')::date
             and coalesce(e.data->>'type', '') <> 'guestlist' and coalesce(e.data->>'womenOnly', '') <> 'true'
             and f.follower_id is distinct from e.host_id
           on conflict do nothing""",
        (did, event_id, user_id),
    ).rowcount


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

