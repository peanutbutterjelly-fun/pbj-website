"""Quick questions and private doubts (app/api/routes/chat_talk.py), against a real throwaway Postgres.
What matters: only the right people can write, and nobody sees another member's doubt, note or choice."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, as_person, event, person, token  # noqa: E402,F401  (api is a fixture)


@pytest.fixture(autouse=True)
def tidy_up(pg):
    """The database is shared by every test file: take these people (and their events and chats) away again, so they
    don't show up as busy hosts in the suggestion tests."""
    yield
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("delete from auth.users where email like 'ct%%@x.com'")


def setup(api, tag, **kw):
    """A host, two people going, an outsider, and their chat."""
    c, pg = api
    host, a, b, out = (person(pg, f"ct{tag}{n}") for n in ("host", "ana", "ben", "out"))
    eid = event(pg, host, **kw)
    for who in (a, b):
        assert c.put(f"/api/events/{eid}/ticket", json={}, headers=token(who)).status_code == 200
    chat = c.get("/api/me/chats", headers=token(host)).json()[0]["id"]
    return c, pg, host, a, b, out, chat, eid


def read(c, chat, who):
    return c.get(f"/api/chats/{chat}", headers=token(who)).json()


def ask(c, chat, host, **kw):
    return c.post(f"/api/chats/{chat}/questions", json={"text": "Veg or not?", "options": ["Veg", "Non-veg"], "allow_note": True, **kw}, headers=token(host))


def test_a_question_reaches_the_chat_and_counts_stay_hidden_until_you_answer(api):
    c, _, host, a, b, out, chat, _ = setup(api, "q1")
    qid = ask(c, chat, host).json()["id"]
    seen = read(c, chat, a)
    assert seen["messages"][-1]["question_id"] == qid and "Veg or not?" in seen["messages"][-1]["body"]
    assert seen["questions"][0]["counts"] is None and seen["questions"][0]["answers"] is None
    url = f"/api/chats/{chat}/questions/{qid}/answer"
    assert c.put(url, json={"choice": 0, "note": "No onion"}, headers=token(a)).status_code == 204
    assert c.put(url, json={"choice": 1}, headers=token(b)).status_code == 204
    assert c.put(url, json={"choice": 1, "note": "Changed"}, headers=token(a)).status_code == 204  # changing your mind replaces it
    mine = read(c, chat, a)["questions"][0]
    assert mine["counts"] == [0, 2] and mine["mine"] == {"choice": 1, "note": "Changed"} and mine["answers"] is None
    assert "Changed" not in str(read(c, chat, b))  # another member's note never reaches you
    hosts = read(c, chat, host)["questions"][0]["answers"]
    assert {x["note"] for x in hosts} == {"", "Changed"}


def test_who_can_ask_answer_and_close(api):
    c, _, host, a, _, out, chat, _ = setup(api, "q2")
    assert ask(c, chat, a).status_code == 403
    assert ask(c, chat, out).status_code == 404
    qid = ask(c, chat, host).json()["id"]
    assert ask(c, chat, host).status_code == 409  # one open at a time
    url = f"/api/chats/{chat}/questions/{qid}"
    assert c.put(url + "/answer", json={"choice": 2}, headers=token(a)).status_code == 422
    assert c.put(url + "/answer", json={"choice": 0}, headers=token(host)).status_code == 403
    assert c.put(url + "/answer", json={"choice": 0}, headers=token(out)).status_code == 404
    assert c.post(url + "/close", headers=token(a)).status_code == 403
    assert c.post(url + "/close", headers=token(host)).status_code == 204
    assert c.put(url + "/answer", json={"choice": 0}, headers=token(a)).status_code == 409
    assert read(c, chat, a)["questions"][0]["counts"] == [0, 0]  # closed: everyone sees the counts
    assert ask(c, chat, host).status_code == 201  # and another can be asked


def test_junk_questions_are_refused(api):
    c, _, host, *_, chat, _ = setup(api, "q3")
    for bad in ({"text": "   "}, {"options": ["One"]}, {"options": ["a", " "]}, {"options": ["a", "b" * 41]}, {"text": "x" * 141}):
        assert ask(c, chat, host, **bad).status_code == 422, bad


def test_a_doubt_is_private_and_answering_it_posts_an_update(api):
    c, _, host, a, b, out, chat, _ = setup(api, "d1")
    url = f"/api/chats/{chat}/doubts"
    one = c.post(url, json={"text": "  Where do we meet?  "}, headers=token(a)).json()["id"]
    assert c.post(url, json={"text": "Hi"}, headers=token(host)).status_code == 403
    assert c.post(url, json={"text": "Hi"}, headers=token(out)).status_code == 404
    assert c.post(url, json={"text": "   "}, headers=token(a)).status_code == 422
    assert read(c, chat, b)["doubts"] == [] and "Where do we meet" not in str(read(c, chat, b))
    seen = read(c, chat, host)["doubts"][0]
    assert seen["text"] == "Where do we meet?" and seen["handle"] == "ctd1ana" and seen["status"] == "sent"
    two = c.post(url, json={"text": "Parking?"}, headers=token(a)).json()["id"]
    assert c.post(f"{url}/{two}/dismiss", headers=token(a)).status_code == 403
    assert c.post(f"{url}/{two}/dismiss", headers=token(host)).status_code == 204
    assert c.post(f"/api/chats/{chat}/updates", json={"body": "Meet at the gate.", "answers": [one, two]}, headers=token(host)).status_code == 201
    mine = read(c, chat, a)
    assert [d["status"] for d in mine["doubts"]] == ["answered", "sent"]  # nobody is told theirs was set aside
    assert mine["messages"][-1]["from_doubts"] is True
    assert [d["status"] for d in read(c, chat, host)["doubts"]] == ["answered", "dismissed"]
    assert c.post(url, json={"text": "Third"}, headers=token(a)).status_code == 201
    assert c.post(url, json={"text": "Fourth"}, headers=token(a)).status_code == 429


def test_a_new_doubt_rings_the_hosts_bell_once_until_seen(api):
    c, pg, host, a, b, _, chat, _ = setup(api, "n1")
    url = f"/api/chats/{chat}/doubts"

    def bell():
        return [n for n in c.get("/api/me/notifications", headers=token(host)).json()["notifications"] if n["kind"] == "doubt"]

    c.post(url, json={"text": "Secret question"}, headers=token(a))
    c.post(url, json={"text": "Another"}, headers=token(b))
    assert len(bell()) == 1 and "Secret question" not in str(bell())
    assert [n for n in c.get("/api/me/notifications", headers=token(a)).json()["notifications"] if n["kind"] == "doubt"] == []
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.notifications set read_at = now() where user_id = %s", (host,))
    c.post(url, json={"text": "Later one"}, headers=token(a))
    assert len(bell()) == 2


def test_a_finished_chat_takes_nothing_more(api):
    c, pg, host, a, _, _, chat, event_id = setup(api, "f1")
    assert c.post(f"/api/chats/{chat}/updates", json={"body": "Still open"}, headers=token(host)).status_code == 201
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set starts_on = current_date - 30, ends_on = current_date - 30 where id = %s", (event_id,))
    assert c.post(f"/api/chats/{chat}/updates", json={"body": "Too late"}, headers=token(host)).status_code == 409
    assert c.post(f"/api/chats/{chat}/doubts", json={"text": "Too late"}, headers=token(a)).status_code == 409
    assert c.post(f"/api/chats/{chat}/questions", json={"text": "Late?", "options": ["a", "b"]}, headers=token(host)).status_code == 409


def test_a_host_cannot_touch_another_chats_doubts_or_questions(api):
    c, _, host, a, _, _, chat, _ = setup(api, "d2")
    _, _, host2, _, _, _, chat2, _ = setup(api, "d3")
    did = c.post(f"/api/chats/{chat}/doubts", json={"text": "Mine"}, headers=token(a)).json()["id"]
    qid = ask(c, chat, host).json()["id"]
    assert c.post(f"/api/chats/{chat2}/doubts/{did}/dismiss", headers=token(host2)).status_code == 404
    assert c.post(f"/api/chats/{chat2}/questions/{qid}/close", headers=token(host2)).status_code == 404
    assert c.post(f"/api/chats/{chat2}/updates", json={"body": "x", "answers": [did]}, headers=token(host2)).status_code == 201
    assert read(c, chat, host)["doubts"][0]["status"] == "sent"


def test_nothing_more_can_be_sent_once_the_chat_has_closed_or_the_event_is_cancelled(api):
    c, pg, host, a, _, _, chat, eid = setup(api, "c1")
    qid = ask(c, chat, host).json()["id"]
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set status = 'cancelled' where id = %s", (eid,))
    for r in (c.post(f"/api/chats/{chat}/doubts", json={"text": "?"}, headers=token(a)),
              c.put(f"/api/chats/{chat}/questions/{qid}/answer", json={"choice": 0}, headers=token(a))):
        assert r.status_code == 409


def test_the_website_cannot_read_these_tables_directly(api):
    _, pg, host, a, *_ = setup(api, "r1")
    for table in ("chat_questions", "chat_answers", "chat_doubts"):
        with psycopg.connect(pg) as conn:
            as_person(conn, a)
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(f"select 1 from public.{table}")
