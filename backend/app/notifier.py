"""Notifications that nobody asked for in the moment: new-event alerts, reminders, news on saved events and friends activity.

Every note goes into public.notifications (the bell and Messages read it) and only if the person's Settings switch is on.
Each note has a dedupe key, so running a job twice never sends twice. No emails or pop-ups: in-app only.

  - event alerts      announce_new_events(): events by real hosts that went live and haven't been announced, to members in the
                      event's city (at most 3 per host a day).
  - saved events      send_saved_news(): few spots left, sold out, cancelled or over, for events someone saved but didn't
                      book. Under the Reminders switch.
  - reminders         send_reminders(): the day before, and the morning of, an event someone is going to.
  - friends activity  friend_planning(): someone shows they're going to an event a friend (mutual follow) is going to too.
                      friend_posted(): someone you follow shared a post (called once, when the post is written).

run_jobs() runs the first three; app/main.py calls it every few minutes while the server is up.
"""

from uuid import UUID

from psycopg import Connection

from app import payments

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


# Love / Like / Curious and the saved lists (the "Going" list among them) all count as saving
SAVERS = """(select user_id from public.reactions where event_id = e.id
             union select l.user_id from public.saved_items i join public.saved_lists l on l.id = i.list_id where i.event_id = e.id)"""
FEW_SPOTS = 5  # "only a few left" from this many, or a fifth of a smaller event


def saved_news(ev: dict, cap: int | None) -> tuple[str, str] | None:
    """What to tell savers about this event right now, as (kind, words before the title), or None."""
    left = None if cap is None else cap - ev["going"]
    if ev["status"] == "cancelled":
        return ("cancelled", "An event you saved was cancelled: ") if ev["upcoming"] else None
    if not ev["upcoming"]:
        return "saved_ended", "An event you saved has ended: "
    if ev["status"] == "soldout" or (left is not None and left <= 0):
        return "saved_soldout", "Sold out: "
    if ev["status"] == "published" and left is not None and left < cap and left <= min(FEW_SPOTS, -(-cap // 5)):
        return "saved_low", f"Only {left} {'spot' if left == 1 else 'spots'} left: "
    return None


SAVED_NEWS_EVENT = f"""select e.id, e.host_id, e.status, e.data->'tickets' as tickets,
                          coalesce(e.ends_on, e.starts_on) >= {TODAY} as upcoming,
                          (select count(*) from public.tickets t where t.event_id = e.id and t.status = 'going') as going
                   from public.events e"""


def send_saved_news(db: Connection) -> int:
    """One note of each kind, once, to people who saved an event and hold no spot in it.

    News that was already true when this shipped (saved_news_old) is never told: events that existed then are looked at
    once, on the first run, and whatever their news was is written down as old.
    """
    from app.api.routes.events import spots  # here, so the two modules can import each other

    for ev in db.execute(f"{SAVED_NEWS_EVENT} where exists (select 1 from public.saved_news_old o where o.event_id = e.id and o.kind = '*')").fetchall():
        news = saved_news(ev, spots(ev["tickets"]))
        if news:
            db.execute("insert into public.saved_news_old (event_id, kind) values (%s, %s) on conflict do nothing", (ev["id"], news[0]))
        db.execute("delete from public.saved_news_old where event_id = %s and kind = '*'", (ev["id"],))

    events = db.execute(
        f"""{SAVED_NEWS_EVENT}
            where e.status in ('published', 'coming', 'soldout', 'cancelled') and e.hidden_at is null
              and btrim(coalesce(e.data->>'title', '')) <> ''
              and coalesce(e.ends_on, e.starts_on) >= {TODAY} - 2  -- long-finished events say nothing
              and (exists (select 1 from public.reactions r where r.event_id = e.id)
                   or exists (select 1 from public.saved_items i where i.event_id = e.id))"""
    ).fetchall()
    sent = 0
    for ev in events:
        news = saved_news(ev, spots(ev["tickets"]))
        if not news:
            continue
        kind, words = news
        # The title is the host's own words: quoted, on one line and cut to 80 characters (public.host_words)
        sent += db.execute(
            f"""insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
                select p.id, e.id, %s, left(%s || public.host_words(e.data->>'title'), 300), %s || ':' || e.id
                from public.events e
                join public.profiles p on p.id in {SAVERS}
                where e.id = %s and p.notify_reminders and p.id is distinct from e.host_id
                  and not exists (select 1 from public.saved_news_old o where o.event_id = e.id and o.kind = %s)
                  and not exists (select 1 from public.tickets t where t.event_id = e.id and t.user_id = p.id
                                  and t.status in ('going', 'approved', 'requested', 'waitlist'))
                on conflict do nothing""",
            (kind, words, "saved_cancelled" if kind == "cancelled" else kind, ev["id"], kind),
        ).rowcount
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


def friend_planning(db: Connection, user_id: UUID, event_id: str) -> int:
    """Someone is going to a coming event and shows their name in its "who's going": tell their friends who are going too,
    once per friend per event.

    Following needs no approval, so a friend here is a mutual follow (both follow each other), and only a booking the
    person chose to show counts ("show me in who's going" is off by default). Saves and reactions are private and never
    told. Never for a private profile or a private attended list, and never for Sponty plans or women-only events.
    """
    return db.execute(
        """insert into public.notifications (user_id, event_id, kind, body, dedupe_key, actor_id)
           select f.follower_id, e.id, 'friend_activity',
                  left(coalesce(nullif(btrim(me.full_name), ''), me.handle, 'Someone') || ' is going to ' || (e.data->>'title') || ' too', 300),
                  'friendplan:' || me.id || ':' || e.id, me.id
           from public.follows f
           join public.follows back on back.follower_id = f.followee_id and back.followee_id = f.follower_id
           join public.profiles me on me.id = f.followee_id
           join public.profiles fan on fan.id = f.follower_id
           join public.events e on e.id = %s
           join public.tickets mine on mine.event_id = e.id and mine.user_id = me.id
           where f.followee_id = %s and me.public_profile and me.attended_visibility <> 'private' and fan.notify_friends
             and mine.status = 'going' and not mine.hidden_from_going
             and e.status in ('published', 'coming', 'soldout') and e.hidden_at is null and coalesce(e.data->>'title', '') <> ''
             and coalesce(e.ends_on, e.starts_on) >= (now() at time zone 'Asia/Kolkata')::date
             and coalesce(e.data->>'type', '') <> 'guestlist' and coalesce(e.data->>'womenOnly', '') <> 'true'
             and exists (select 1 from public.tickets t where t.event_id = e.id and t.user_id = f.follower_id and t.status = 'going')
           on conflict do nothing""",
        (event_id, user_id),
    ).rowcount


POSTS_TOLD_DAILY = 3  # a member's followers hear about at most this many of their posts in any 24 hours


def friend_posted(db: Connection, post_id: UUID) -> int:
    """Tell the people who follow someone that they posted (the Friends switch in Settings), once per post.

    Never for a private profile (their posts are theirs alone) or a post staff took down, and at most POSTS_TOLD_DAILY posts
    per person a day, so posting a lot can't flood anyone's bell (deleted posts still count: posts.py keeps their empty rows,
    and takes one post at a time per person so the count can't be raced). The post's name is the author's own words: quoted, on one
    line and cut to 80 characters (public.host_words); the author is named by their handle, which is letters and digits only.
    """
    return db.execute(
        """insert into public.notifications (user_id, event_id, kind, body, dedupe_key, actor_id)
           select f.follower_id, ev.id, 'friend_activity', left('@' || me.handle || ' posted: ' || public.host_words(p.title), 300), 'post:' || p.id, me.id
           from public.posts p
           join public.profiles me on me.id = p.author_id
           join public.follows f on f.followee_id = p.author_id
           join public.profiles fan on fan.id = f.follower_id
           left join public.events ev on ev.id = p.event_id and ev.status in ('published', 'coming', 'soldout') and ev.hidden_at is null
           where p.id = %s and p.hidden_at is null and me.public_profile and me.handle is not null and fan.notify_friends
             and (select count(*) from public.posts o where o.author_id = p.author_id and o.id <> p.id
                  and o.created_at > now() - interval '24 hours') < %s
           on conflict do nothing""",
        (post_id, POSTS_TOLD_DAILY),
    ).rowcount


def remind_to_pay(db: Connection) -> int:
    """One nudge to an accepted guest whose payment deadline is within 6 hours (only once payments work)."""
    if not payments.enabled():
        return 0
    return db.execute(
        """insert into public.notifications (user_id, event_id, kind, body, dedupe_key)
           select t.user_id, e.id, 'accepted', left('Still want your spot? Pay soon for ' || public.host_words(e.data->>'title'), 300),
                  'pay:' || t.id || ':' || extract(epoch from t.pay_by)::bigint
           from public.tickets t join public.events e on e.id = t.event_id
           where t.status = 'approved' and t.pay_by between now() and now() + interval '6 hours'
             and e.status in ('published', 'coming', 'soldout') and e.hidden_at is null
             and coalesce(e.ends_on, e.starts_on) >= (now() at time zone 'Asia/Kolkata')::date
             and coalesce(e.data->>'postponed', '') <> 'true'
           on conflict do nothing""").rowcount


def run_jobs(db: Connection) -> dict:
    """Each job is saved as soon as it finishes: its row locks are let go before the next one starts, and a job that fails
    doesn't undo the ones before it."""
    from app.api.routes.events import expire_holds  # here, so the two modules can import each other

    done = {}
    for name, job in (("event_alerts", announce_new_events), ("reminders", send_reminders), ("saved", send_saved_news),
                      ("lapsed", expire_holds), ("refunds", payments.send_refunds), ("pay_reminders", remind_to_pay)):
        done[name] = job(db)
        db.commit()
    return done

