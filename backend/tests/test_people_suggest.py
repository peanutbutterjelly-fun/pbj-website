"""People to follow and the Friends tab (app/api/routes/activity.py), against a real throwaway Postgres with every migration applied.
What matters: suggestions are real public people, never you or someone you already follow, and hosts of events you liked come
first; the Friends tab shows what the people you follow did, and keeps private things private."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from app.api.routes import activity  # noqa: E402
from tests.test_events_chats import api, day, event, person, token  # noqa: E402,F401  (api is a fixture)


def handles(c, who=None):
    got = c.get("/api/suggested-people?limit=20", headers=token(who) if who else None).json()["people"]
    return [p["handle"] for p in got], {p["handle"]: p["reason"] for p in got}


def test_suggestions_follow_your_taste(api):
    c, pg = api
    me, host, buddy, hidden, followed = (person(pg, n) for n in ("me_sug1", "host_sug1", "buddy_sug1", "hidden_sug1", "followed_sug1"))
    liked = event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("insert into public.reactions (user_id, event_id, kind) values (%s, %s, 'love'), (%s, %s, 'like')", (me, liked, buddy, liked))
        conn.execute("insert into public.follows (follower_id, followee_id) values (%s, %s), (%s, %s)", (me, followed, buddy, hidden))
        conn.execute("update public.profiles set public_profile = false where id = %s", (hidden,))
    order, why = handles(c, me)
    assert order[0] == "host_sug1" and why["host_sug1"] == "Hosts events you like"  # the host of what you loved comes first
    assert why["buddy_sug1"] == "Likes the same events"
    assert "me_sug1" not in order and "followed_sug1" not in order  # never yourself or someone you follow
    assert "hidden_sug1" not in order  # a private profile is never suggested


def test_trending_without_signing_in(api):
    c, pg = api
    host, fan = person(pg, "host_sug2"), person(pg, "fan_sug2")
    busy = event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("insert into public.tickets (event_id, user_id, status) values (%s, %s, 'going')", (busy, fan))
    order, why = handles(c)
    assert "host_sug2" in order and why["host_sug2"] in ("Trending in Mumbai", "Active this week")


def test_friends_feed(api):
    c, pg = api
    me, friend, stranger = person(pg, "me_fr1"), person(pg, "friend_fr1"), person(pg, "stranger_fr1")
    coming, done, theirs = event(pg, friend), event(pg, friend, start=-3), event(pg, stranger)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("insert into public.follows (follower_id, followee_id) values (%s, %s)", (me, friend))
        conn.execute("insert into public.attendances (user_id, event_id, mood, note) values (%s, %s, 'loved', 'So good')", (friend, done))
        conn.execute("insert into public.event_comments (event_id, user_id, body) values (%s, %s, 'See you there')", (theirs, friend))
    items = c.get("/api/me/friends-feed", headers=token(me)).json()["items"]
    kinds = {(i["kind"], i["event_id"]) for i in items}
    assert ("hosting", coming) in kinds and ("went", done) in kinds and ("comment", theirs) in kinds
    assert ("hosting", done) not in kinds  # a finished event isn't "hosting" any more
    assert all(i["handle"] == "friend_fr1" for i in items)  # only people you follow

    # "Events I went to: only me" keeps their I went out of the feed
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set attended_visibility = 'private' where id = %s", (friend,))
    items = c.get("/api/me/friends-feed", headers=token(me)).json()["items"]
    assert not any(i["kind"] == "went" for i in items)
    assert c.get("/api/me/friends-feed").status_code == 401  # needs a login


def test_signed_out_suggestions_are_kept_for_a_minute(api):
    c, pg = api
    host = person(pg, "host_sug9")
    busy = event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("insert into public.tickets (event_id, user_id, status) values (%s, %s, 'going')", (busy, person(pg, "fan_sug9")))
    activity._signed_out.clear()
    first = c.get("/api/suggested-people?limit=20").json()
    top = first["people"][0]["handle"]
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set public_profile = false where handle = %s", (top,))
        assert c.get("/api/suggested-people?limit=20").json() == first
        assert top not in handles(c, person(pg, "me_sug9"))[0]  # signed-in answers are always fresh
        activity._signed_out.clear()
        assert top not in handles(c)[0]
        conn.execute("update public.profiles set public_profile = true where handle = %s", (top,))
    activity._signed_out.clear()


def test_kept_suggestions_expire_and_follow_profile_changes(api, monkeypatch):
    c, pg = api
    host = person(pg, "host_sug10")
    busy = event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("insert into public.tickets (event_id, user_id, status) values (%s, %s, 'going')", (busy, person(pg, "fan_sug10")))
        clock = [1000.0]
        monkeypatch.setattr(activity, "monotonic", lambda: clock[0])
        activity._signed_out.clear()
        first = c.get("/api/suggested-people?limit=20").json()
        top = first["people"][0]["handle"]
        conn.execute("update public.profiles set public_profile = false where handle = %s", (top,))
        clock[0] += 59
        assert c.get("/api/suggested-people?limit=20").json() == first
        clock[0] += 2
        assert top not in handles(c)[0]  # a minute on, it is read again
        conn.execute("update public.profiles set public_profile = true where handle = %s", (top,))
    # changing your own profile drops what was kept straight away
    assert c.patch("/api/me", json={"public_profile": False}, headers=token(host)).status_code == 200
    assert activity._signed_out == {}
