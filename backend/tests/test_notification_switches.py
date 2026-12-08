"""The "Comments" and "Join requests" switches (Settings → Notifications), against a real throwaway Postgres."""

import pytest

pytest.importorskip("psycopg")

from tests.test_events_chats import api, event, person, token  # noqa: E402,F401  (api is a fixture)
from tests.test_plan_requests import ask, kinds  # noqa: E402


def switch_off(c, who, name):
    r = c.patch("/api/me", json={name: False}, headers=token(who))
    assert r.status_code == 200 and r.json()[name] is False


def test_comments_switch(api):
    c, pg = api
    host, asha = person(pg, "host_s1"), person(pg, "asha_s1")
    eid = event(pg, host)
    say = lambda: c.post(f"/api/events/{eid}/comments", json={"body": "hi"}, headers=token(asha))  # noqa: E731
    say()
    assert kinds(c, host) == ["comment"]  # on to begin with
    switch_off(c, host, "notify_comments")
    assert say().status_code == 201  # the comment is still posted
    assert kinds(c, host) == ["comment"]


def test_join_requests_switch(api):
    c, pg = api
    host, asha = person(pg, "host_s2"), person(pg, "asha_s2")
    switch_off(c, host, "notify_requests")
    eid = event(pg, host, kind="guestlist")
    assert ask(c, eid, asha).json()["status"] == "requested"  # the request itself still arrives
    assert kinds(c, host) == []
    [guest] = c.get(f"/api/events/{eid}/guests", headers=token(host)).json()["guests"]
    assert c.post(f"/api/events/{eid}/guests/{guest['ticket_id']}/accept", headers=token(host)).status_code == 200
    assert kinds(c, asha) == ["accepted"]  # news about your own spot has no switch
