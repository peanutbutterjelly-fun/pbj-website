"""Followers hear when someone saves or books a coming event, against a real throwaway Postgres."""

import pytest

psycopg = pytest.importorskip("psycopg")

from tests.test_events_chats import api, event, person, token  # noqa: E402,F401
from tests.test_plan_requests import ask  # noqa: E402


def follow(c, fan, handle):
    assert c.put(f"/api/people/{handle}/follow", headers=token(fan)).status_code == 204


def save(c, who, eid):
    assert c.put(f"/api/events/{eid}/reaction", json={"kind": "like"}, headers=token(who)).status_code == 200


def notes(c, who):
    return [n["body"] for n in c.get("/api/me/notifications", headers=token(who)).json()["notifications"]]


def test_one_note_per_friend_per_event(api):
    c, pg = api
    host, asha, fan = (person(pg, n) for n in ("host_fp1", "asha_fp1", "fan_fp1"))
    follow(c, fan, "asha_fp1")
    eid, booked = event(pg, host), event(pg, host)
    save(c, asha, eid), save(c, asha, eid)
    ask(c, eid, asha)  # saved, then booked: still one note
    assert notes(c, fan) == ["asha_fp1 saved Clay and Chai Night"]
    ask(c, booked, asha)
    assert notes(c, fan)[0] == "asha_fp1 is going to Clay and Chai Night"


def test_private_people_and_plans_are_never_shared(api):
    c, pg = api
    host, asha, fan = (person(pg, n) for n in ("host_fp2", "asha_fp2", "fan_fp2"))
    follow(c, fan, "asha_fp2")
    plan = event(pg, host, kind="guestlist")
    save(c, asha, plan), ask(c, plan, asha)
    assert notes(c, fan) == []
    c.patch("/api/me", json={"public_profile": False}, headers=token(asha))
    eid = event(pg, host)
    save(c, asha, eid), ask(c, eid, asha)
    assert notes(c, fan) == []
