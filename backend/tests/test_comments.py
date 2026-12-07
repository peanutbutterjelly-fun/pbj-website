"""Comments on events (app/api/routes/comments.py), against a real throwaway Postgres with every migration applied.
What matters: only people who may see an event can read or write its comments, only the writer or the host takes one down,
and the host (never the writer themselves) gets a note."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, event, person, token  # noqa: E402,F401  (api is a fixture)


def hide(pg, eid):
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set hidden_at = now(), hidden_reason = 'test' where id = %s", (eid,))


def say(c, eid, who, text="Looks great!"):
    return c.post(f"/api/events/{eid}/comments", json={"body": text}, headers=token(who))


def test_write_read_and_count(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_c1"), person(pg, "asha_c1"), person(pg, "ravi_c1")
    eid = event(pg, host)
    r = say(c, eid, asha, "  Is parking easy?  ")
    assert r.status_code == 201 and r.json()["body"] == "Is parking easy?" and r.json()["mine"] is True
    say(c, eid, ravi, "Count me in")
    got = c.get(f"/api/events/{eid}/comments").json()  # no login needed to read
    assert got["count"] == 2 and [x["body"] for x in got["comments"]] == ["Count me in", "Is parking easy?"]  # newest first
    assert got["comments"][1]["by"]["handle"] == "asha_c1" and not any(x["mine"] or x["can_delete"] for x in got["comments"])
    mine = c.get(f"/api/events/{eid}/comments", headers=token(asha)).json()["comments"]
    assert [x["mine"] for x in mine] == [False, True] and [x["can_delete"] for x in mine] == [False, True]
    assert c.get(f"/api/comment-counts?ids={eid},nothing-here").json() == {eid: 2}
    many = ",".join([eid] + [f"mine:{'0' * 36}:p{i:02d}-" + "x" * 25 for i in range(49)])  # a full page of long keys still works
    assert len(many) > 3500 and c.get(f"/api/comment-counts?ids={many}").json() == {eid: 2}


def test_who_may_comment(api):
    c, pg = api
    host, asha = person(pg, "host_c2"), person(pg, "asha_c2")
    eid = event(pg, host)
    assert c.post(f"/api/events/{eid}/comments", json={"body": "hi"}).status_code == 401  # needs a login
    assert say(c, eid, asha, "   ").status_code == 422  # not empty
    assert say(c, eid, asha, "x" * 501).status_code == 422  # not an essay
    assert say(c, "nope-nope", asha).status_code == 404
    draft = event(pg, host, status="draft")
    assert say(c, draft, asha).status_code == 404  # a draft isn't public
    assert say(c, draft, host, "note to self").status_code == 201  # but the host can see their own
    hid = event(pg, host)
    say(c, hid, asha)
    hide(pg, hid)  # staff took it down: comments go with it
    assert say(c, hid, asha).status_code == 404
    assert c.get(f"/api/events/{hid}/comments").status_code == 404
    assert c.get(f"/api/comment-counts?ids={hid}").json() == {}


def test_taking_a_comment_down(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_c3"), person(pg, "asha_c3"), person(pg, "ravi_c3")
    eid = event(pg, host)
    a, b, d = (say(c, eid, w, t).json()["id"] for w, t in [(asha, "one"), (ravi, "two"), (asha, "three")])
    assert c.delete(f"/api/comments/{a}", headers=token(ravi)).status_code == 403  # not someone else's
    assert c.delete(f"/api/comments/{a}").status_code == 401
    assert c.delete(f"/api/comments/{a}", headers=token(asha)).status_code == 204  # your own
    assert c.delete(f"/api/comments/{b}", headers=token(host)).status_code == 204  # the host can clear any on their event
    assert c.delete(f"/api/comments/{b}", headers=token(host)).status_code == 404
    assert [x["body"] for x in c.get(f"/api/events/{eid}/comments").json()["comments"]] == ["three"]
    assert c.delete(f"/api/comments/{d}", headers=token(person(pg, "other_c3"))).status_code == 403


def test_the_host_is_told_once_per_comment_but_not_about_their_own(api):
    c, pg = api
    host, asha = person(pg, "host_c4"), person(pg, "asha_c4")
    eid = event(pg, host)
    say(c, eid, host, "Doors at 7")
    say(c, eid, asha, "What should I bring?")
    with psycopg.connect(pg, autocommit=True) as conn:
        rows = conn.execute("select kind, body, event_id from public.notifications where user_id = %s and kind = 'comment'", (host,)).fetchall()
    assert len(rows) == 1 and rows[0][2] == eid
    assert "asha_c4" in rows[0][1] and "What should I bring?" in rows[0][1]


def test_a_flood_is_stopped(api):
    c, pg = api
    host, asha = person(pg, "host_c5"), person(pg, "asha_c5")
    eid = event(pg, host)
    codes = [say(c, eid, asha, f"c{i}").status_code for i in range(22)]
    assert codes.count(201) == 20 and codes[-1] == 429
