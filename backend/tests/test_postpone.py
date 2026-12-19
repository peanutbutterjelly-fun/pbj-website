"""Postponing an event: guests are told, bookings pause, and a new date asks each guest whether they can still come."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, event, person, token  # noqa: E402,F401  (api is a fixture)


@pytest.fixture(autouse=True)
def tidy_up(pg):
    yield
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("delete from auth.users where email like 'pp%%@x.com'")


def test_postpone_then_a_new_date(api):
    c, pg = api
    host, ana, ben = (person(pg, f"pp{n}") for n in ("host", "ana", "ben"))
    eid = event(pg, host)
    url = f"/api/events/{eid}"
    assert c.put(url + "/ticket", json={}, headers=token(ana)).status_code == 200

    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("""update public.events set starts_on = null, ends_on = null, data = data || '{"postponed": true}' where id = %s""", (eid,))
    state = c.get(url + "/rsvp", headers=token(ana)).json()
    assert not state["open"] and not state["me"]["ask_date"]
    assert c.put(url + "/ticket", json={}, headers=token(ben)).status_code == 409
    told = c.get("/api/me/notifications", headers=token(ana)).json()["notifications"]
    assert any("postponed" in n["body"] for n in told)

    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set starts_on = current_date + 30, ends_on = current_date + 30, data = data - 'postponed' where id = %s", (eid,))
    assert c.get(url + "/rsvp", headers=token(ana)).json()["me"]["ask_date"]
    assert c.get(url + "/rsvp", headers=token(host)).json()["me"]["date_replies"] == {"yes": 0, "waiting": 1}
    assert c.post(url + "/still-coming", headers=token(ben)).status_code == 404
    assert c.post(url + "/still-coming", headers=token(ana)).status_code == 200
    assert not c.get(url + "/rsvp", headers=token(ana)).json()["me"]["ask_date"]
    assert c.get(url + "/rsvp", headers=token(host)).json()["me"]["date_replies"] == {"yes": 1, "waiting": 0}
