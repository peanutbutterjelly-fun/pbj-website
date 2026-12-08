"""News about events you saved, against a real throwaway Postgres."""

import pytest

psycopg = pytest.importorskip("psycopg")
from psycopg.rows import dict_row  # noqa: E402

from app.notifier import send_saved_news  # noqa: E402
from tests.test_events_chats import api, event, person, set_status, token  # noqa: E402,F401
from tests.test_plan_requests import ask  # noqa: E402


def save(c, who, eid):
    assert c.put(f"/api/events/{eid}/reaction", json={"kind": "love"}, headers=token(who)).status_code == 200


def run(pg):
    with psycopg.connect(pg, row_factory=dict_row) as conn:
        send_saved_news(conn)


def notes(c, who):
    return [(n["kind"], n["body"]) for n in c.get("/api/me/notifications", headers=token(who)).json()["notifications"]]


def test_few_spots_then_sold_out_once_each(api):
    c, pg = api
    host, fan, a, b = (person(pg, n) for n in ("host_sv1", "fan_sv1", "a_sv1", "b_sv1"))
    eid = event(pg, host, qty=2)
    save(c, fan, eid)
    save(c, a, eid)  # saved it too, but books: no saved-event news for them
    run(pg)
    assert notes(c, fan) == []  # plenty of room: nothing to say
    assert ask(c, eid, a).json()["status"] == "going"
    run(pg), run(pg)
    assert notes(c, fan) == [("saved_low", "Only 1 spot left: Clay and Chai Night")]
    ask(c, eid, b)
    run(pg), run(pg)
    assert [k for k, _ in notes(c, fan)] == ["saved_soldout", "saved_low"]
    assert notes(c, a) == []  # holds a spot


def test_ended_and_cancelled_and_the_switch(api):
    c, pg = api
    host, fan, off = (person(pg, n) for n in ("host_sv2", "fan_sv2", "off_sv2"))
    c.patch("/api/me", json={"notify_reminders": False}, headers=token(off))
    over, gone = event(pg, host, start=-1), event(pg, host)
    for who in (fan, off):
        save(c, who, over), save(c, who, gone)
    set_status(pg, host, gone, "cancelled")
    run(pg), run(pg)
    assert sorted(k for k, _ in notes(c, fan)) == ["cancelled", "saved_ended"]
    assert notes(c, off) == []


def test_every_way_of_saving_counts_and_a_paid_event_sells_out(api):
    c, pg = api
    host, liker, curious, lister = (person(pg, n) for n in ("host_sv3", "like_sv3", "cur_sv3", "list_sv3"))
    eid = event(pg, host, tickets=[{"id": "t1", "name": "Entry", "paid": True, "qty": "10", "enabled": True, "status": "Live"}])
    for who, kind in ((liker, "like"), (curious, "curious")):
        assert c.put(f"/api/events/{eid}/reaction", json={"kind": kind}, headers=token(who)).status_code == 200
    made = c.post("/api/me/lists", json={"name": "Weekend"}, headers=token(lister)).json()
    assert c.put(f"/api/me/lists/{made['id']}/events/{eid}", headers=token(lister)).status_code == 204
    run(pg)
    assert notes(c, liker) == []
    set_status(pg, host, eid, "soldout")
    run(pg)
    for who in (liker, curious, lister):
        assert [k for k, _ in notes(c, who)] == ["saved_soldout"]
