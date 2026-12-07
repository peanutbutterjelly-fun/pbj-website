"""New-event alerts, reminders and friends activity (app/notifier.py), against a real throwaway Postgres.
What matters: only people with the switch on get a note, only the right people, and never twice."""

import json
from datetime import datetime, timedelta, timezone

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402
from psycopg.rows import dict_row  # noqa: E402

from app import notifier  # noqa: E402
from tests.test_events_chats import api, event, person, token  # noqa: E402,F401  (api is a fixture)


def notes(pg, uid, kind=None):
    with psycopg.connect(pg, autocommit=True, row_factory=dict_row) as conn:
        return conn.execute("select kind, body, event_id from public.notifications where user_id = %s and (%s::text is null or kind = %s) order by id",
                            (uid, kind, kind)).fetchall()


def jobs(pg):
    with psycopg.connect(pg, autocommit=True, row_factory=dict_row) as conn:
        return notifier.run_jobs(conn)


def switch(pg, uid, **flags):
    with psycopg.connect(pg, autocommit=True) as conn:
        for name, value in flags.items():
            conn.execute(f"update public.profiles set {name} = %s where id = %s", (value, uid))


def test_a_new_event_is_announced_once_to_members_with_alerts_on(api):
    c, pg = api
    host, fan, quiet, elsewhere = person(pg, "host_n1"), person(pg, "fan_n1"), person(pg, "quiet_n1"), person(pg, "far_n1")
    switch(pg, quiet, notify_event_alerts=False)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set city = 'Pune' where id = %s", (elsewhere,))
    eid = event(pg, host, status="draft")
    jobs(pg)
    assert [n for n in notes(pg, fan, "event_alert") if n["event_id"] == eid] == []  # a draft isn't announced
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set status = 'published' where id = %s", (eid,))
    jobs(pg); jobs(pg)  # the second round must not repeat it
    mine = lambda who: [(n["event_id"], n["body"]) for n in notes(pg, who, "event_alert") if n["event_id"] == eid]
    assert mine(fan) == [(eid, "New in Mumbai: Clay and Chai Night")]  # once, though the job ran twice
    assert mine(host) == []  # not to its own host
    assert mine(quiet) == []  # switch off
    assert mine(elsewhere) == []  # another city


def test_plans_and_past_events_are_not_announced(api):
    c, pg = api
    host, fan = person(pg, "host_n2"), person(pg, "fan_n2")
    plan, old = event(pg, host, kind="guestlist"), event(pg, host, start=-3)
    jobs(pg)
    assert [n for n in notes(pg, fan, "event_alert") if n["event_id"] in (plan, old)] == []


def ist_day(offset):
    return (datetime.now(timezone(timedelta(hours=5, minutes=30))) + timedelta(days=offset)).date().isoformat()


def going(c, fan, eid):
    assert c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["status"] == "going"


def test_reminders_the_day_before_once_and_only_with_the_switch(api):
    c, pg = api
    host, fan, quiet = person(pg, "host_n3"), person(pg, "fan_n3"), person(pg, "quiet_n3")
    switch(pg, quiet, notify_reminders=False)
    tomorrow, later = event(pg, host, start=1), event(pg, host, start=5)
    for who in (fan, quiet):
        going(c, who, tomorrow); going(c, who, later)
    with psycopg.connect(pg, autocommit=True) as conn:  # the helper writes dates in the computer's day; pin them to Mumbai's
        conn.execute("update public.events set starts_on = %s, ends_on = %s where id = %s", (ist_day(1), ist_day(1), tomorrow))
    jobs(pg); jobs(pg)
    got = [n for n in notes(pg, fan, "reminder") if n["event_id"] in (tomorrow, later)]
    assert [(n["event_id"], n["body"]) for n in got if n["event_id"] == tomorrow] == [(tomorrow, "Tomorrow: Clay and Chai Night")]
    assert all(n["event_id"] != later for n in got)  # not yet
    assert [n for n in notes(pg, quiet, "reminder") if n["event_id"] == tomorrow] == []


def test_a_follower_hears_when_someone_says_they_went(api):
    c, pg = api
    host, asha, ravi, quiet, stranger = (person(pg, n) for n in ("host_n4", "asha_n4", "ravi_n4", "quiet_n4", "stranger_n4"))
    switch(pg, quiet, notify_friends=False)
    for fan in (ravi, quiet):
        assert c.put("/api/people/asha_n4/follow", headers=token(fan)).status_code == 204
    eid = event(pg, host, start=-1)
    assert c.put(f"/api/events/{eid}/attendance", json={"mood": "loved", "note": ""}, headers=token(asha)).status_code == 200
    c.put(f"/api/events/{eid}/attendance", json={"mood": "good", "note": "edited"}, headers=token(asha))  # editing doesn't re-send
    assert [n["body"] for n in notes(pg, ravi, "friend_activity")] == ["asha_n4 went to Clay and Chai Night"]
    assert notes(pg, quiet, "friend_activity") == []  # switch off
    assert notes(pg, stranger, "friend_activity") == []  # doesn't follow
    assert notes(pg, asha, "friend_activity") == []


def test_a_private_attended_list_tells_no_one(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_n5"), person(pg, "asha_n5"), person(pg, "ravi_n5")
    c.put("/api/people/asha_n5/follow", headers=token(ravi))
    assert c.patch("/api/me", json={"attended_visibility": "private"}, headers=token(asha)).status_code == 200
    eid = event(pg, host, start=-1)
    c.put(f"/api/events/{eid}/attendance", json={"mood": "loved", "note": ""}, headers=token(asha))
    assert notes(pg, ravi, "friend_activity") == []


def test_a_private_profile_tells_no_one(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_n6"), person(pg, "asha_n6"), person(pg, "ravi_n6")
    c.put("/api/people/asha_n6/follow", headers=token(ravi))
    assert c.patch("/api/me", json={"attended_visibility": "public", "public_profile": False}, headers=token(asha)).status_code == 200
    eid = event(pg, host, start=-1)
    c.put(f"/api/events/{eid}/attendance", json={"mood": "loved", "note": ""}, headers=token(asha))
    assert notes(pg, ravi, "friend_activity") == []


def test_the_switches_save_to_the_account(api):
    c, pg = api
    me = person(pg, "me_n6")
    assert c.get("/api/me", headers=token(me)).json()["notify_reminders"] is True
    r = c.patch("/api/me", json={"notify_reminders": False, "notify_friends": False}, headers=token(me)).json()
    assert (r["notify_reminders"], r["notify_friends"], r["notify_event_alerts"]) == (False, False, True)
    assert c.patch("/api/me", json={"notify_reminders": None}, headers=token(me)).json()["notify_reminders"] is False  # null is ignored
