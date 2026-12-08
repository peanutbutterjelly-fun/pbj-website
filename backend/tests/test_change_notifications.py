"""Cancellations and new dates reach the bell of everyone holding a spot, against a real throwaway Postgres."""

import pytest

psycopg = pytest.importorskip("psycopg")

from tests.test_events_chats import api, as_person, day, event, person, set_status, token  # noqa: E402,F401
from tests.test_plan_requests import ask  # noqa: E402


def bell(c, who):
    return c.get("/api/me/notifications", headers=token(who)).json()["notifications"]


def run(pg, host, sql, *args):
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, host)
        conn.execute(sql, args)


def booked(api, name, status="published"):
    c, pg = api
    host, guest, other = person(pg, f"host_{name}"), person(pg, f"guest_{name}"), person(pg, f"other_{name}")
    eid = event(pg, host)
    assert ask(c, eid, guest).json()["status"] == "going"
    if status != "published":
        set_status(pg, host, eid, status)
    return c, pg, host, guest, other, eid


def test_new_date_reaches_people_with_a_spot_only(api):
    c, pg, host, guest, other, eid = booked(api, "chg1")
    run(pg, host, "update public.events set starts_on = %s, ends_on = %s where id = %s", day(9), day(9), eid)
    [note] = bell(c, guest)
    assert note["kind"] == "changed" and note["body"].startswith("The host changed the date or time")
    assert bell(c, other) == [] and bell(c, host) == []


def test_cancelling_reaches_the_bell_once(api):
    c, pg, host, guest, _, eid = booked(api, "chg2")
    set_status(pg, host, eid, "cancelled")
    set_status(pg, host, eid, "cancelled")
    assert [n["kind"] for n in bell(c, guest)] == ["cancelled"]
    run(pg, host, "delete from public.events where id = %s", eid)  # deleting it afterwards says nothing new
    assert bell(c, guest) == []  # the old note leaves with the event


def test_deleting_a_coming_event_tells_them(api):
    c, pg, host, guest, _, eid = booked(api, "chg3", status="coming")
    run(pg, host, "delete from public.events where id = %s", eid)
    [note] = bell(c, guest)
    assert note["kind"] == "cancelled" and "Clay and Chai Night" in note["body"] and note["event_id"] is None


def test_requests_and_the_waiting_list_hear_too(api):
    c, pg = api
    host, asking, waiting, late = (person(pg, n) for n in ("host_chg4", "ask_chg4", "wait_chg4", "late_chg4"))
    eid = event(pg, host, kind="guestlist", qty=1)
    assert ask(c, eid, asking).json()["status"] == "requested"
    [g] = c.get(f"/api/events/{eid}/guests", headers=token(host)).json()["guests"]
    c.post(f"/api/events/{eid}/guests/{g['ticket_id']}/accept", headers=token(host))
    assert ask(c, eid, waiting).json()["status"] == "waitlist"
    other = event(pg, host, kind="guestlist")
    assert ask(c, other, late).json()["status"] == "requested"
    set_status(pg, host, eid, "cancelled")
    set_status(pg, host, other, "cancelled")
    for who in (asking, waiting, late):
        assert bell(c, who)[0]["kind"] == "cancelled"


def staff(pg, sql, *args):
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute(sql, args)


def test_many_changes_in_an_hour_ring_once(api):
    c, pg, host, guest, _, eid = booked(api, "chg5")
    for d in (9, 10, 11):
        run(pg, host, "update public.events set starts_on = %s, ends_on = %s where id = %s", day(d), day(d), eid)
    assert [n["kind"] for n in bell(c, guest)] == ["changed"]


def test_cancel_bring_back_cancel_rings_once(api):
    c, pg, host, guest, _, eid = booked(api, "chg6")
    set_status(pg, host, eid, "cancelled")
    staff(pg, "update public.events set status = 'published' where id = %s", eid)
    set_status(pg, host, eid, "cancelled")
    assert [n["kind"] for n in bell(c, guest)] == ["cancelled"]


def test_a_finished_or_hidden_event_rings_nobody(api):
    c, pg = api
    host, past_guest, hidden_guest = (person(pg, n) for n in ("host_chg7", "past_chg7", "hid_chg7"))
    past, hidden = event(pg, host), event(pg, host)
    assert ask(c, past, past_guest).json()["status"] == "going"
    assert ask(c, hidden, hidden_guest).json()["status"] == "going"
    staff(pg, "update public.events set starts_on = %s, ends_on = %s where id = %s", day(-3), day(-3), past)
    staff(pg, "update public.events set hidden_at = now() where id = %s", hidden)
    staff(pg, "update public.events set starts_on = %s, ends_on = %s where id = %s", day(12), day(12), hidden)
    set_status(pg, host, past, "cancelled")
    staff(pg, "update public.events set status = 'cancelled' where id = %s", hidden)
    assert [n for n in bell(c, past_guest) if n["kind"] == "cancelled"] == []
    assert bell(c, hidden_guest) == []
