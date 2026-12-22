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
    cid = say(c, eid, asha, "What should I bring?").json()["id"]
    with psycopg.connect(pg, autocommit=True) as conn:
        rows = conn.execute("select kind, body, event_id from public.notifications where user_id = %s and kind = 'comment'", (host,)).fetchall()
    assert len(rows) == 1 and rows[0][2] == eid
    assert "asha_c4" in rows[0][1] and "What should I bring?" in rows[0][1]
    note = next(n for n in c.get("/api/me/notifications", headers=token(host)).json()["notifications"] if n["kind"] == "comment")
    assert note["comment_id"] == cid and note["event_id"] == eid  # the bell note says which comment, so the page can scroll to it
    assert c.delete(f"/api/comments/{cid}", headers=token(host)).status_code == 204
    note = next(n for n in c.get("/api/me/notifications", headers=token(host)).json()["notifications"] if n["kind"] == "comment")
    assert note["comment_id"] is None  # taken down: nothing to scroll to


def test_focus_brings_an_old_comment_along(api):
    c, pg = api
    host, asha = person(pg, "host_cf"), person(pg, "asha_cf")
    eid = event(pg, host)
    old = say(c, eid, asha, "the very first question").json()["id"]
    with psycopg.connect(pg, autocommit=True) as conn:  # 120 newer ones push it off the page (writing via the API is rate-limited)
        conn.execute("insert into public.event_comments (event_id, user_id, body) select %s, %s, 'later ' || g from generate_series(1, 120) g", (eid, asha))
    got = c.get(f"/api/events/{eid}/comments").json()
    assert got["count"] == 121 and len(got["comments"]) == 100 and all(x["id"] != old for x in got["comments"])
    got = c.get(f"/api/events/{eid}/comments?focus={old}").json()
    assert len(got["comments"]) == 101 and got["comments"][-1]["id"] == old  # along at the end: still newest first
    fresh = got["comments"][0]["id"]
    assert [x["id"] for x in c.get(f"/api/events/{eid}/comments?focus={fresh}").json()["comments"]].count(fresh) == 1  # already on the page: no double
    assert len(c.get(f"/api/events/{eid}/comments?focus=999999999").json()["comments"]) == 100  # a gone or foreign id is ignored
    other = event(pg, person(pg, "host_cfb"))
    say(c, other, asha, "different event")
    assert all(x["id"] != old for x in c.get(f"/api/events/{other}/comments?focus={old}").json()["comments"])


def test_a_flood_is_stopped(api):
    c, pg = api
    host, asha = person(pg, "host_c5"), person(pg, "asha_c5")
    eid = event(pg, host)
    codes = [say(c, eid, asha, f"c{i}").status_code for i in range(22)]
    assert codes.count(201) == 20 and codes[-1] == 429


def reply(c, eid, who, parent, text="Good question!"):
    return c.post(f"/api/events/{eid}/comments", json={"body": text, "parent_id": parent}, headers=token(who))


def test_anyone_replies_to_a_comment_one_level_deep(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_c9"), person(pg, "asha_c9"), person(pg, "ravi_c9")
    eid = event(pg, host)
    a = say(c, eid, asha, "Is parking easy?").json()
    assert a["parent_id"] is None and a["by_host"] is False
    first = reply(c, eid, ravi, a["id"], "I drove, it was fine")  # anyone signed in may reply
    assert first.status_code == 201 and first.json()["parent_id"] == a["id"]
    r = reply(c, eid, host, a["id"], "Yes, lots of space").json()
    assert r["parent_id"] == a["id"] and r["by_host"] is True
    deeper = reply(c, eid, asha, r["id"], "Thanks!").json()  # a reply to a reply lands in the same thread
    assert deeper["parent_id"] == a["id"]
    assert c.post(f"/api/events/{eid}/comments", json={"body": "hi", "parent_id": a["id"]}).status_code == 401
    assert reply(c, eid, host, 999999).status_code == 404
    other = event(pg, host)
    assert reply(c, other, host, a["id"]).status_code == 404  # the parent must be on this event
    got = c.get(f"/api/events/{eid}/comments", headers=token(ravi)).json()
    assert got["count"] == 4 and all(x["can_reply"] for x in got["comments"])
    assert c.get(f"/api/events/{eid}/comments").json()["comments"][0]["can_reply"] is False  # not signed in
    assert c.delete(f"/api/comments/{a['id']}", headers=token(asha)).status_code == 204  # the parent goes: its replies go with it
    assert c.get(f"/api/events/{eid}/comments").json()["count"] == 0


def notes(pg, uid, like="%"):
    with psycopg.connect(pg, autocommit=True) as conn:
        return [r[0] for r in conn.execute("select body from public.notifications where user_id = %s and kind = 'comment' and body like %s order by id", (uid, like)).fetchall()]


def test_the_person_answered_hears_about_a_reply(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_c10"), person(pg, "asha_c10"), person(pg, "ravi_c10")
    eid = event(pg, host)
    a = say(c, eid, asha, "What should I bring?").json()
    reply(c, eid, ravi, a["id"], "A jacket")  # a guest answers
    assert len(notes(pg, asha, "%replied to your comment%")) == 1 and "ravi_c10" in notes(pg, asha)[0]
    reply(c, eid, host, a["id"], "Just yourself")  # the host answers: the note says so
    assert any("(the host) replied to your comment" in n and "Just yourself" in n for n in notes(pg, asha))
    reply(c, eid, asha, a["id"], "Thanks")  # answering your own thread tells you nothing
    assert len(notes(pg, asha)) == 2 and len(notes(pg, ravi)) == 0
    own = say(c, eid, host, "See you all there!").json()
    reply(c, eid, host, own["id"], "Doors at 7")  # the host answering themselves tells nobody
    assert len(notes(pg, host, "%Doors at 7%")) == 0
    reply(c, eid, ravi, own["id"], "On my way")  # the host is answered: one note, not two
    assert len(notes(pg, host, "%On my way%")) == 1 and "replied to your comment" in notes(pg, host, "%On my way%")[0]
    reply(c, eid, ravi, a["id"], "Me again")  # someone else's thread: the host hears about it as a reply on their event
    assert len(notes(pg, host, "%Me again%")) == 1


# ---- comments on posts ----

def test_comments_on_a_shared_sample_post(api):
    c, pg = api
    asha, ravi = person(pg, "asha_c6"), person(pg, "ravi_c6")
    r = c.post("/api/posts/post:t1/comments", json={"body": "Save me a mug!"}, headers=token(asha))
    assert r.status_code == 201 and r.json()["mine"] is True
    c.post("/api/posts/post:t1/comments", json={"body": "Same"}, headers=token(ravi))
    got = c.get("/api/posts/post:t1/comments").json()  # no login needed to read; everyone sees the same ones
    assert got["count"] == 2 and [x["body"] for x in got["comments"]] == ["Same", "Save me a mug!"]
    assert c.get("/api/comment-counts?ids=post:t1,post:t2").json() == {"post:t1": 2}
    assert c.post("/api/posts/post:t1/comments", json={"body": "hi"}).status_code == 401
    rr = c.post("/api/posts/post:t1/comments", json={"body": "x", "parent_id": r.json()["id"]}, headers=token(ravi))  # anyone can reply on a sample post too
    assert rr.status_code == 201 and rr.json()["parent_id"] == r.json()["id"]
    assert c.post("/api/posts/post:t2/comments", json={"body": "x", "parent_id": r.json()["id"]}, headers=token(ravi)).status_code == 404  # not across posts
    assert c.post("/api/posts/post:t1/comments", json={"body": "  "}, headers=token(asha)).status_code == 422
    assert c.delete(f"/api/comments/{r.json()['id']}", headers=token(ravi)).status_code == 403  # only your own (no host here)
    assert c.delete(f"/api/comments/{r.json()['id']}", headers=token(asha)).status_code == 204


def test_your_own_post_is_only_yours(api):
    c, pg = api
    asha, ravi = person(pg, "asha_c7"), person(pg, "ravi_c7")
    key = f"mine:{asha}:p1abc"
    assert c.post(f"/api/posts/{key}/comments", json={"body": "note to self"}, headers=token(asha)).status_code == 201
    assert c.get(f"/api/posts/{key}/comments", headers=token(asha)).json()["count"] == 1
    assert c.get(f"/api/posts/{key}/comments", headers=token(ravi)).status_code == 404  # not someone else's
    assert c.post(f"/api/posts/{key}/comments", json={"body": "hi"}, headers=token(ravi)).status_code == 404
    assert c.get(f"/api/posts/{key}/comments").status_code == 404
    assert c.get(f"/api/comment-counts?ids={key}", headers=token(asha)).json() == {key: 1}
    assert c.get(f"/api/comment-counts?ids={key}", headers=token(ravi)).json() == {}
    assert c.post("/api/posts/not-a-key/comments", json={"body": "x"}, headers=token(asha)).status_code == 422


def test_events_and_posts_dont_mix(api):
    c, pg = api
    host, asha = person(pg, "host_c8"), person(pg, "asha_c8")
    eid = event(pg, host)
    say(c, eid, asha, "about the event")
    c.post("/api/posts/post:t9/comments", json={"body": "about the post"}, headers=token(asha))
    assert [x["body"] for x in c.get(f"/api/events/{eid}/comments").json()["comments"]] == ["about the event"]
    assert [x["body"] for x in c.get("/api/posts/post:t9/comments").json()["comments"]] == ["about the post"]
    assert c.get(f"/api/comment-counts?ids={eid},post:t9").json() == {eid: 1, "post:t9": 1}
