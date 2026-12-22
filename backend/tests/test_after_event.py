"""After an event: the host sees how it went, keeps the guest list, and can thank the people who came, once."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, event, person, token  # noqa: E402,F401  (api is a fixture)


@pytest.fixture(autouse=True)
def tidy_up(pg):
    yield
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("delete from auth.users where email like 'ae%%@x.com'")


def test_recap_list_and_one_thank_you(api):
    c, pg = api
    host, ana, ben = (person(pg, f"ae{n}") for n in ("host", "ana", "ben"))
    eid = event(pg, host)
    url = f"/api/events/{eid}"
    for who in (ana, ben):
        assert c.put(url + "/ticket", json={}, headers=token(who)).status_code == 200
    assert c.get(url + "/after", headers=token(host)).status_code == 409  # not over yet
    assert c.post(url + "/thanks", json={"body": "Thanks!"}, headers=token(host)).status_code == 409

    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set starts_on = current_date - 2, ends_on = current_date - 2 where id = %s", (eid,))
        conn.execute("update public.tickets set checked_in_at = now() where event_id = %s and user_id = %s", (eid, ana_id(conn, "aeana")))

    assert c.get(url + "/after", headers=token(ana)).status_code == 404  # only the host
    r = c.get(url + "/after", headers=token(host)).json()
    assert (r["had_spot"], r["came"], r["reach"], r["can_thank"]) == (2, 1, 1, True)

    people = c.get(url + "/guest-list", headers=token(host)).json()["people"]
    assert len(people) == 2 and "@x.com" not in str(people)
    assert c.get(url + "/guest-list", headers=token(ben)).status_code == 404

    assert c.post(url + "/thanks", json={"body": "   "}, headers=token(host)).status_code == 422
    assert c.post(url + "/thanks", json={"body": "Thanks for coming!"}, headers=token(host)).json() == {"people": 1}
    assert c.post(url + "/thanks", json={"body": "Again"}, headers=token(host)).status_code == 409

    def told(who):
        return [n for n in c.get("/api/me/notifications", headers=token(who)).json()["notifications"] if "Thanks for coming" in n["body"]]
    assert len(told(ana)) == 1 and not told(ben)  # Ben didn't turn up
    with psycopg.connect(pg) as conn:  # and can't read it in the chat either
        assert conn.execute("select count(*) from public.messages m join public.chats c on c.id = m.chat_id where c.event_id = %s and m.body = 'Thanks for coming!'", (eid,)).fetchone()[0] == 0


def ana_id(conn, name):
    return conn.execute("select id from auth.users where email = %s", (f"{name}@x.com",)).fetchone()[0]
