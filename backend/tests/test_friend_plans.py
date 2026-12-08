"""Friends activity: a friend (both follow each other) hears when someone shows they're going to an event the friend is going to.

Following needs no approval, so a one-way follower hears nothing; saves and reactions are private and never told; a booking
only counts once the person chose "show me in who's going" (off by default)."""

import pytest

psycopg = pytest.importorskip("psycopg")

from psycopg.rows import dict_row  # noqa: E402

from app.notifier import friend_planning  # noqa: E402
from tests.test_events_chats import api, event, person, token  # noqa: E402,F401
from tests.test_plan_requests import ask  # noqa: E402


def follow(c, fan, handle):
    assert c.put(f"/api/people/{handle}/follow", headers=token(fan)).status_code == 204


def friends(c, a, a_handle, b, b_handle):
    follow(c, a, b_handle), follow(c, b, a_handle)


def save(c, who, eid):
    assert c.put(f"/api/events/{eid}/reaction", json={"kind": "like"}, headers=token(who)).status_code == 200


def book(c, who, eid):
    r = ask(c, eid, who).json()
    assert r["status"] == "going"
    return r["chat_id"]


def show(c, who, chat_id, on=True):
    assert c.put(f"/api/chats/{chat_id}/hidden", json={"hidden": not on}, headers=token(who)).status_code == 200


def change(c, who, **fields):
    assert c.patch("/api/me", json=fields, headers=token(who)).status_code == 200


def notes(c, who):
    return [n["body"] for n in c.get("/api/me/notifications", headers=token(who)).json()["notifications"]]


def test_a_friend_going_too_hears_once_they_choose_to_show(api):
    c, pg = api
    host, asha, ravi = (person(pg, n) for n in ("host_fp1", "asha_fp1", "ravi_fp1"))
    friends(c, asha, "asha_fp1", ravi, "ravi_fp1")
    eid = event(pg, host)
    book(c, ravi, eid)
    chat = book(c, asha, eid)
    assert notes(c, ravi) == []  # booked, but hidden from "who's going" (the default)
    show(c, asha, chat)
    show(c, asha, chat, on=False), show(c, asha, chat)  # hiding and showing again doesn't re-send
    assert notes(c, ravi) == ["asha_fp1 is going to Clay and Chai Night too"]
    assert notes(c, asha) == []


def test_a_one_way_follower_or_a_friend_not_going_hears_nothing(api):
    c, pg = api
    host, asha, stranger, saver = (person(pg, n) for n in ("host_fp2", "asha_fp2", "str_fp2", "sav_fp2"))
    follow(c, stranger, "asha_fp2")  # follows her, she doesn't follow back
    friends(c, asha, "asha_fp2", saver, "sav_fp2")
    eid = event(pg, host)
    book(c, stranger, eid)
    save(c, saver, eid)  # a friend who only saved it
    show(c, asha, book(c, asha, eid))
    assert notes(c, stranger) == [] and notes(c, saver) == []


def test_saves_and_reactions_are_never_told(api):
    c, pg = api
    host, asha, ravi = (person(pg, n) for n in ("host_fp3", "asha_fp3", "ravi_fp3"))
    friends(c, asha, "asha_fp3", ravi, "ravi_fp3")
    eid = event(pg, host)
    book(c, ravi, eid)
    save(c, asha, eid)
    made = c.post("/api/me/lists", json={"name": "Weekend"}, headers=token(asha)).json()
    assert c.put(f"/api/me/lists/{made['id']}/events/{eid}", headers=token(asha)).status_code == 204
    assert notes(c, ravi) == []


def test_what_is_never_shared(api):
    c, pg = api
    host, asha, fan = (person(pg, n) for n in ("host_fp4", "asha_fp4", "fan_fp4"))
    friends(c, asha, "asha_fp4", fan, "fan_fp4")

    def shared(eid):
        book(c, fan, eid)
        show(c, asha, book(c, asha, eid))
        return notes(c, fan)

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


def test_a_sponty_plan_is_never_shared(api):
    c, pg = api
    host, asha, fan = (person(pg, n) for n in ("host_fp5", "asha_fp5", "fan_fp5"))
    friends(c, asha, "asha_fp5", fan, "fan_fp5")
    plan = event(pg, host, kind="guestlist")
    for who in (fan, asha):
        assert ask(c, plan, who).json()["status"] == "requested"
    with psycopg.connect(pg, autocommit=True, row_factory=dict_row) as conn:  # both let in, and Asha shows her name
        conn.execute("update public.tickets set status = 'going', hidden_from_going = (user_id <> %s) where event_id = %s", (asha, plan))
        assert friend_planning(conn, asha, plan) == 0
    assert [n for n in notes(c, fan) if "is going to" in n] == []


def test_saying_you_went_tells_no_one(api):
    c, pg = api
    host, asha, fan = (person(pg, n) for n in ("host_fp6", "asha_fp6", "fan_fp6"))
    friends(c, asha, "asha_fp6", fan, "fan_fp6")
    eid = event(pg, host, start=-1)
    assert c.put(f"/api/events/{eid}/attendance", json={"mood": "loved", "note": ""}, headers=token(asha)).status_code == 200
    assert notes(c, fan) == []
