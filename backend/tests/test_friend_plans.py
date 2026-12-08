"""Friends activity: followers hear when someone saves or books an event they saved or booked too."""

import pytest

psycopg = pytest.importorskip("psycopg")

from tests.test_events_chats import api, event, person, token  # noqa: E402,F401
from tests.test_plan_requests import ask  # noqa: E402


def follow(c, fan, handle):
    assert c.put(f"/api/people/{handle}/follow", headers=token(fan)).status_code == 204


def save(c, who, eid):
    assert c.put(f"/api/events/{eid}/reaction", json={"kind": "like"}, headers=token(who)).status_code == 200


def book(c, who, eid):
    assert ask(c, eid, who).json()["status"] == "going"


def change(c, who, **fields):
    assert c.patch("/api/me", json=fields, headers=token(who)).status_code == 200


def notes(c, who):
    return [n["body"] for n in c.get("/api/me/notifications", headers=token(who)).json()["notifications"]]


def test_only_for_events_you_saved_or_booked_one_note_each(api):
    c, pg = api
    host, asha, saver, booker, other = (person(pg, n) for n in ("host_fp1", "asha_fp1", "sav_fp1", "book_fp1", "oth_fp1"))
    for fan in (saver, booker, other):
        follow(c, fan, "asha_fp1")
    first, second = event(pg, host), event(pg, host)
    save(c, saver, first), save(c, saver, second)
    book(c, booker, first)
    save(c, asha, first), save(c, asha, first)
    book(c, asha, first)  # saved, then booked: still one note
    assert notes(c, saver) == ["asha_fp1 saved Clay and Chai Night too"]
    assert notes(c, booker) == ["asha_fp1 saved Clay and Chai Night too"]
    assert notes(c, other) == []  # follows, but neither saved nor booked it
    book(c, asha, second)
    assert notes(c, saver) == ["asha_fp1 is going to Clay and Chai Night too", "asha_fp1 saved Clay and Chai Night too"]


def test_what_is_never_shared(api):
    c, pg = api
    host, asha, fan = (person(pg, n) for n in ("host_fp2", "asha_fp2", "fan_fp2"))
    follow(c, fan, "asha_fp2")

    def shared(eid):
        save(c, fan, eid), save(c, asha, eid), ask(c, eid, asha)
        return notes(c, fan)

    assert shared(event(pg, host, kind="guestlist")) == []  # a Sponty plan
    women = event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("""update public.events set data = data || '{"womenOnly": true}' where id = %s""", (women,))
    assert shared(women) == []
    change(c, asha, public_profile=False)
    assert shared(event(pg, host)) == []
    change(c, asha, public_profile=True, attended_visibility="private")
    assert shared(event(pg, host)) == []
    change(c, asha, attended_visibility="followers")
    change(c, fan, notify_friends=False)
    assert shared(event(pg, host)) == []
    change(c, fan, notify_friends=True)
    assert len(shared(event(pg, host))) == 1  # and with nothing in the way it does arrive


def test_saying_you_went_tells_no_one(api):
    c, pg = api
    host, asha, fan = (person(pg, n) for n in ("host_fp3", "asha_fp3", "fan_fp3"))
    follow(c, fan, "asha_fp3")
    eid = event(pg, host, start=-1)
    save(c, fan, eid)
    assert c.put(f"/api/events/{eid}/attendance", json={"mood": "loved", "note": ""}, headers=token(asha)).status_code == 200
    assert notes(c, fan) == []
