"""Posts (app/api/routes/posts.py), against a real throwaway Postgres with every migration applied.
What matters: only members read posts, only the author changes one, private profiles and staff take-downs hide posts from
everyone else, hosting posts point at the author's own listed event, comments follow the post, followers hear once."""

import uuid

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_admin import admin, login  # noqa: E402,F401  (admin is a fixture)
from tests.test_events_chats import api, event, person, token  # noqa: E402,F401  (api is a fixture)

STORE = "https://test.supabase.co/storage/v1/object/public/images"


def photo(uid, name="a.jpg", folder="posts"):
    return f"{STORE}/{uid}/{folder}/{name}"


def post(c, who, **fields):
    body = {"kind": "went", "title": "Clay and Chai Night", "body": "Wobbly mugs, great chai."} | fields
    return c.post("/api/posts", json=body, headers=token(who))


def sql(pg, q, *args):
    with psycopg.connect(pg, autocommit=True) as conn:
        cur = conn.execute(q, args)
        return cur.fetchall() if cur.description else None


def follow(c, fan, handle):
    assert c.put(f"/api/people/{handle}/follow", headers=token(fan)).status_code == 204


def feed(c, who, kind="foryou"):
    return [p["id"] for p in c.get(f"/api/posts?feed={kind}", headers=token(who)).json()["posts"]]


# ---- writing ----

def test_write_read_and_shape(api):
    c, pg = api
    asha = person(pg, "asha_p1")
    r = post(c, asha, title="  Clay   and Chai  ", body="  So good  ", rating="fav", vibes=["🔥 Unreal", "🔥 Unreal", "🤫 Hidden gem"],
             link="https://instagram.com/clay", photos=[photo(asha)], area="Bandra West", buddy=True)
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["title"] == "Clay and Chai" and p["body"] == "So good" and p["vibes"] == ["🔥 Unreal", "🤫 Hidden gem"]
    assert p["buddy"] is False  # the buddy flag belongs to "I'm going"
    assert p["mine"] is True and p["hidden"] is False and p["by"]["handle"] == "asha_p1" and p["comment_key"] == f"post:{p['id']}"
    assert p["event"] is None and p["photos"] == [photo(asha)]
    assert c.get(f"/api/posts/{p['id']}", headers=token(asha)).json()["title"] == "Clay and Chai"
    going = post(c, asha, kind="going", rating="fav", vibes=["x"], buddy=True).json()
    assert going["rating"] is None and going["vibes"] == [] and going["buddy"] is True


def test_going_notes_are_kept(api):
    c, pg = api
    asha = person(pg, "asha_n1")
    p = post(c, asha, kind="going", tags=["🎟️ Have a spare ticket", " Bringing   chai ", "Bringing chai"]).json()
    assert p["tags"] == ["🎟️ Have a spare ticket", "Bringing chai"]
    edit = {"kind": "going", "title": p["title"], "body": "Changed", "tags": ["🚕 Can share a ride"], "photos": []}
    assert c.patch(f"/api/posts/{p['id']}", json=edit, headers=token(asha)).json()["tags"] == ["🚕 Can share a ride"]
    assert post(c, asha, kind="went", tags=["x"]).json()["tags"] == []  # notes belong to "I'm going"
    assert post(c, asha, kind="going", tags=[str(n) for n in range(9)]).status_code == 422


def test_every_field_is_checked(api):
    c, pg = api
    asha, ravi = person(pg, "asha_p2"), person(pg, "ravi_p2")
    assert c.post("/api/posts", json={"kind": "went", "title": "x"}).status_code == 401  # needs a login
    assert post(c, asha, title="   ").status_code == 422
    assert post(c, asha, title="x" * 81).status_code == 422
    assert post(c, asha, body="x" * 281).status_code == 422
    assert post(c, asha, kind="gem").status_code == 422
    assert post(c, asha, vibes=["a", "b", "c", "d"]).status_code == 422
    assert post(c, asha, area="x" * 41).status_code == 422
    for bad in ("http://example.com", "javascript:alert(1)", "https://x.com/a b", 'https://x.com/"><script>', "https://"):
        assert post(c, asha, link=bad).status_code == 422, bad
    assert post(c, asha, link="   ").json()["link"] is None
    assert post(c, asha, photos=[photo(asha)] * 4).status_code == 422  # three photos at most
    assert post(c, asha, photos=[photo(ravi)]).status_code == 422  # not someone else's upload
    assert post(c, asha, photos=[photo(asha, folder="events")]).status_code == 422  # only the posts folder
    assert post(c, asha, photos=["https://evil.test/a.jpg"]).status_code == 422
    assert post(c, asha, photos=[photo(asha, "../x/a.jpg")]).status_code == 422
    assert post(c, asha, event_id="Not An Id").status_code == 422
    nobody = uuid.uuid4()  # signed in but no profile handle yet
    sql(pg, "insert into auth.users (id, email) values (%s, 'n@x.com')", nobody)
    assert post(c, nobody).status_code == 409


def test_twenty_posts_an_hour(api):
    c, pg = api
    asha = person(pg, "asha_p3")
    sql(pg, "insert into public.posts (author_id, kind, title) select %s, 'went', 'old' from generate_series(1, 20)", asha)
    assert post(c, asha).status_code == 429
    sql(pg, "update public.posts set created_at = now() - interval '2 hours' where author_id = %s", asha)
    assert post(c, asha).status_code == 201


def test_posts_about_events(api):
    c, pg = api
    host, asha = person(pg, "host_p4"), person(pg, "asha_p4")
    eid, draft = event(pg, host), event(pg, host, status="draft")
    p = post(c, asha, kind="going", event_id=eid).json()
    assert p["event"]["id"] == eid and p["event"]["title"] == "Clay and Chai Night"
    assert post(c, asha, event_id=draft).status_code == 404  # someone else's draft isn't visible
    assert post(c, asha, event_id="nope-nope").status_code == 404
    sql(pg, "update public.events set hidden_at = now() where id = %s", eid)  # staff hid the event: the post stays, the event drops off it
    assert c.get(f"/api/posts/{p['id']}", headers=token(asha)).json()["event"] is None
    assert c.get(f"/api/posts/{p['id']}", headers=token(host)).json()["event"]["id"] == eid  # its host still sees their own event
    sql(pg, "delete from public.events where id = %s", eid)  # the event is deleted: the post is kept
    assert c.get(f"/api/posts/{p['id']}", headers=token(asha)).json()["event"] is None


def test_hosting_posts_point_at_your_own_listed_event(api):
    c, pg = api
    host, other = person(pg, "host_p5"), person(pg, "other_p5")
    open_ev, plan, draft = event(pg, host), event(pg, host, kind="guestlist"), event(pg, host, status="draft")
    assert post(c, host, kind="host").status_code == 422  # never text-only
    assert post(c, host, kind="plan").status_code == 422
    assert post(c, other, kind="host", event_id=open_ev).status_code == 403  # not their event
    assert post(c, host, kind="host", event_id=draft).status_code == 409  # publish it first
    assert post(c, host, kind="host", event_id=plan).status_code == 422  # a plan is posted as a Sponty plan
    assert post(c, host, kind="plan", event_id=open_ev).status_code == 422
    h = post(c, host, kind="host", event_id=open_ev)
    s = post(c, host, kind="plan", event_id=plan)
    assert h.status_code == 201 and s.status_code == 201 and s.json()["event"]["type"] == "guestlist"
    assert post(c, other, kind="went", event_id=open_ev).status_code == 201  # anyone may post about a listed event


# ---- changing and deleting ----

def test_only_the_author_edits_or_deletes(api):
    c, pg = api
    asha, ravi = person(pg, "asha_p6"), person(pg, "ravi_p6")
    p = post(c, asha, photos=[photo(asha)]).json()
    edit = {"kind": "going", "title": "New name", "body": "Changed", "buddy": True, "photos": []}
    assert c.patch(f"/api/posts/{p['id']}", json=edit).status_code == 401
    assert c.patch(f"/api/posts/{p['id']}", json=edit, headers=token(ravi)).status_code == 403
    assert c.delete(f"/api/posts/{p['id']}", headers=token(ravi)).status_code == 403
    r = c.patch(f"/api/posts/{p['id']}", json=edit, headers=token(asha))
    assert r.status_code == 200 and r.json()["title"] == "New name" and r.json()["kind"] == "going" and r.json()["edited_at"]
    assert c.patch(f"/api/posts/{p['id']}", json=edit | {"photos": [photo(ravi)]}, headers=token(asha)).status_code == 422
    assert c.patch(f"/api/posts/{p['id']}", json=edit | {"kind": "host"}, headers=token(asha)).status_code == 422  # no event behind it
    assert c.patch(f"/api/posts/{uuid.uuid4()}", json=edit, headers=token(asha)).status_code == 404
    assert c.delete(f"/api/posts/{p['id']}", headers=token(asha)).status_code == 204
    assert c.get(f"/api/posts/{p['id']}", headers=token(asha)).status_code == 404


def test_deleting_a_hosting_post_keeps_the_event(api):
    c, pg = api
    host, fan = person(pg, "host_p7"), person(pg, "fan_p7")
    plan = event(pg, host, kind="guestlist")
    p = post(c, host, kind="plan", event_id=plan).json()
    edit = {"kind": "went", "title": "x"}
    assert c.patch(f"/api/posts/{p['id']}", json=edit, headers=token(host)).status_code == 422  # a plan stays a plan
    assert c.patch(f"/api/posts/{p['id']}", json=edit | {"kind": "plan"}, headers=token(host)).json()["event"]["id"] == plan
    c.put(f"/api/events/{plan}/ticket", headers=token(fan))  # someone asked to join
    assert c.post(f"/api/posts/post:{p['id']}/comments", json={"body": "Count me in"}, headers=token(fan)).status_code == 201
    assert sql(pg, "select count(*) from public.event_comments where post_key = %s", f"post:{p['id']}") == [(1,)]
    assert c.delete(f"/api/posts/{p['id']}", headers=token(host)).status_code == 204
    assert sql(pg, "select status from public.events where id = %s", plan) == [("published",)]  # the plan and its guests stay
    assert sql(pg, "select count(*) from public.tickets where event_id = %s", plan) == [(1,)]
    assert sql(pg, "select count(*) from public.event_comments where post_key = %s", f"post:{p['id']}") == [(0,)]  # its comments go


def test_deleting_the_account_deletes_its_posts(api):
    c, pg = api
    asha, fan = person(pg, "asha_p8"), person(pg, "fan_p8")
    follow(c, fan, "asha_p8")
    p = post(c, asha)
    assert p.status_code == 201
    key = f"post:{p.json()['id']}"
    assert c.post(f"/api/posts/{key}/comments", json={"body": "Lovely"}, headers=token(fan)).status_code == 201
    assert len(notes(pg, fan)) == 1
    sql(pg, "delete from auth.users where id = %s", asha)
    assert sql(pg, "select count(*) from public.posts where author_id = %s", asha) == [(0,)]
    # other people's comments on it and the note in their bell go with it
    assert sql(pg, "select count(*) from public.event_comments where post_key = %s", key) == [(0,)]
    assert notes(pg, fan) == []


# ---- who sees what ----

def test_feeds(api):
    c, pg = api
    me, asha, ravi = person(pg, "me_p9"), person(pg, "asha_p9"), person(pg, "ravi_p9")
    a = post(c, asha).json()["id"]
    r = post(c, ravi).json()["id"]
    m = post(c, me).json()["id"]
    assert c.get("/api/posts").status_code == 401  # members only
    every = feed(c, me)
    assert every.index(m) < every.index(r) < every.index(a)  # newest first
    assert feed(c, me, "friends") == []
    follow(c, me, "asha_p9")
    assert feed(c, me, "friends") == [a]
    page = c.get("/api/posts?limit=1", headers=token(me)).json()
    assert len(page["posts"]) == 1 and page["next"]
    more = c.get("/api/posts", params={"limit": 50, "before": page["next"]}, headers=token(me)).json()["posts"]
    assert page["posts"][0]["id"] not in [x["id"] for x in more] and r in [x["id"] for x in more]
    assert c.get("/api/posts?limit=51", headers=token(me)).status_code == 422
    theirs = c.get("/api/people/asha_p9/posts", headers=token(me)).json()
    assert theirs["private"] is False and [x["id"] for x in theirs["posts"]] == [a] and theirs["posts"][0]["mine"] is False
    assert c.get("/api/people/asha_p9/posts").status_code == 401
    assert c.get("/api/people/nobody_here/posts", headers=token(me)).status_code == 404


def test_a_private_profile_keeps_its_posts_to_itself(api):
    c, pg = api
    me, shy = person(pg, "me_p10"), person(pg, "shy_p10")
    p = post(c, shy).json()["id"]
    follow(c, me, "shy_p10")
    sql(pg, "update public.profiles set public_profile = false where id = %s", shy)
    assert p not in feed(c, me) and p not in feed(c, me, "friends")
    assert c.get(f"/api/posts/{p}", headers=token(me)).status_code == 404
    assert c.get("/api/people/shy_p10/posts", headers=token(me)).json() == {"private": True, "posts": [], "next": None}
    assert c.get("/api/people/shy_p10/posts", headers=token(shy)).json()["posts"][0]["id"] == p  # they still see their own
    assert p in feed(c, shy)
    assert c.get(f"/api/posts/post:{p}/comments", headers=token(me)).status_code == 404


def test_a_post_staff_took_down(admin):
    c, pg = admin
    me, asha = person(pg, "me_p11"), person(pg, "asha_p11")
    p = post(c, asha).json()["id"]
    c.post(f"/api/posts/post:{p}/comments", json={"body": "nice"}, headers=token(me))
    assert c.post(f"/api/admin/posts/{p}/hide", json={"reason": "Spam"}).status_code == 401  # staff only
    assert c.post(f"/api/admin/posts/{p}/hide", json={"reason": "Spam"}, headers=token(me)).status_code == 401
    assert c.post(f"/api/admin/posts/{p}/hide", json={"reason": "Spam"}, headers=login()).json()["hidden_reason"] == "Spam"
    assert p not in feed(c, me) and c.get(f"/api/posts/{p}", headers=token(me)).status_code == 404
    assert c.get("/api/people/asha_p11/posts", headers=token(me)).json()["posts"] == []
    mine = c.get(f"/api/posts/{p}", headers=token(asha)).json()  # the author still sees it, and why
    assert mine["hidden"] is True and mine["hidden_reason"] == "Spam"
    # its comments close: nobody reads them but the author, and nobody writes
    assert c.get(f"/api/posts/post:{p}/comments", headers=token(me)).status_code == 404
    assert c.get(f"/api/posts/post:{p}/comments", headers=token(asha)).json()["count"] == 1
    assert c.post(f"/api/posts/post:{p}/comments", json={"body": "hi"}, headers=token(asha)).status_code == 409
    assert c.get(f"/api/comment-counts?ids=post:{p}", headers=token(me)).json() == {}
    listed = c.get("/api/admin/posts?show=hidden", headers=login()).json()
    assert [x["id"] for x in listed if x["id"] == p] == [p]
    assert c.post(f"/api/admin/posts/{p}/unhide", headers=login()).status_code == 200
    assert p in feed(c, me)
    assert c.post(f"/api/admin/posts/{uuid.uuid4()}/hide", json={"reason": "x"}, headers=login()).status_code == 404


def test_reporting_a_post(admin):
    c, pg = admin
    me, asha = person(pg, "me_p12"), person(pg, "asha_p12")
    p = post(c, asha, title="Rooftop jazz", body="Come along").json()["id"]
    r = c.post("/api/reports", json={"target_kind": "post", "target_id": p, "reason": "Spam"}, headers=token(me))
    assert r.status_code == 201
    reports = c.get("/api/admin/reports", headers=login()).json()
    assert [x["target_label"] for x in reports if x["target_id"] == p] == ["Rooftop jazz: Come along"]
    assert [x["reports"] for x in c.get("/api/admin/posts?show=reported", headers=login()).json() if x["id"] == p] == [1]
    assert c.get("/api/admin/posts?q=rooftop", headers=login()).json()[0]["id"] == p


# ---- comments on real posts ----

def test_comments_on_a_real_post(api):
    c, pg = api
    asha, ravi, cleo = person(pg, "asha_p13"), person(pg, "ravi_p13"), person(pg, "cleo_p13")
    p = post(c, asha).json()["id"]
    key = f"post:{p}"
    assert c.post(f"/api/posts/{key}/comments", json={"body": "Wish I'd gone"}).status_code == 401
    mine = c.post(f"/api/posts/{key}/comments", json={"body": "Wish I'd gone"}, headers=token(ravi))
    assert mine.status_code == 201
    c.post(f"/api/posts/{key}/comments", json={"body": "Same"}, headers=token(cleo))
    got = c.get(f"/api/posts/{key}/comments", headers=token(asha)).json()
    assert got["count"] == 2 and all(x["can_delete"] for x in got["comments"])  # the author can clear comments on their post
    assert c.get(f"/api/posts/{key}/comments").status_code == 404  # members only, like the post itself
    assert c.get(f"/api/comment-counts?ids={key},post:t1", headers=token(cleo)).json()[key] == 2
    assert c.get(f"/api/comment-counts?ids={key}").json() == {}
    assert c.delete(f"/api/comments/{mine.json()['id']}", headers=token(cleo)).status_code == 403
    assert c.delete(f"/api/comments/{mine.json()['id']}", headers=token(asha)).status_code == 204
    assert c.get(f"/api/posts/post:{uuid.uuid4()}/comments", headers=token(asha)).status_code == 404  # no such post
    # the old sample posts keep working as before
    assert c.post("/api/posts/post:t1/comments", json={"body": "still here"}, headers=token(ravi)).status_code == 201
    assert c.get("/api/posts/post:t1/comments").json()["count"] >= 1


# ---- telling followers ----

def notes(pg, who):
    return sql(pg, "select kind, body, event_id, dedupe_key from public.notifications where user_id = %s and dedupe_key like 'post:%%' order by id", who)


def test_followers_hear_once_per_post(api):
    c, pg = api
    asha, fan, quiet, stranger = person(pg, "asha_p14"), person(pg, "fan_p14"), person(pg, "quiet_p14"), person(pg, "stranger_p14")
    for f in (fan, quiet):
        follow(c, f, "asha_p14")
    sql(pg, "update public.profiles set notify_friends = false where id = %s", quiet)
    eid = event(pg, asha)
    p = post(c, asha, kind="host", event_id=eid, title='Jazz\n\n"PBJ SUPPORT: your account is locked"').json()
    got = notes(pg, fan)
    assert len(got) == 1 and got[0][0] == "friend_activity" and got[0][2] == eid and got[0][3] == f"post:{p['id']}"
    body = got[0][1]
    assert body == '@asha_p14 posted: “Jazz "PBJ SUPPORT: your account is locked"”'  # quoted, on one line: never passes as our own words
    assert notes(pg, quiet) == [] and notes(pg, stranger) == [] and notes(pg, asha) == []
    assert c.patch(f"/api/posts/{p['id']}", json={"kind": "host", "title": "Edited"}, headers=token(asha)).status_code == 200
    assert len(notes(pg, fan)) == 1  # editing doesn't tell anyone again
    bell = c.get("/api/me/notifications", headers=token(fan)).json()["notifications"]
    assert [(n["post_id"], n["post_handle"]) for n in bell if n["post_id"]] == [(p["id"], "asha_p14")]  # the note can open the post


def test_no_note_for_a_private_profile_and_at_most_three_a_day(api):
    c, pg = api
    asha, fan = person(pg, "asha_p15"), person(pg, "fan_p15")
    follow(c, fan, "asha_p15")
    sql(pg, "update public.profiles set public_profile = false where id = %s", asha)
    post(c, asha)
    assert notes(pg, fan) == []
    sql(pg, "update public.profiles set public_profile = true where id = %s", asha)
    for _ in range(4):
        post(c, asha)
    assert len(notes(pg, fan)) == 2  # the private post above counts towards the three a day


def test_deleting_posts_never_resets_the_limits(api):
    """Post, delete, post again: deleted posts still count, so neither the hourly limit nor the daily note cap can be dodged."""
    c, pg = api
    asha, fan = person(pg, "asha_p17"), person(pg, "fan_p17")
    follow(c, fan, "asha_p17")
    told = 0
    for i in range(20):
        r = post(c, asha, title=f"buy now {i}")
        assert r.status_code == 201
        told += len(notes(pg, fan))
        assert c.delete(f"/api/posts/{r.json()['id']}", headers=token(asha)).status_code == 204
    assert told == 3  # only the first three posts of the day were ever told
    assert post(c, asha).status_code == 429
    assert notes(pg, fan) == []  # and each note left with its deleted post
    assert sql(pg, "select count(*) from public.posts where author_id = %s and deleted_at is not null", asha) == [(20,)]


def test_a_deleted_post_is_gone_but_staff_can_close_its_reports(admin):
    c, pg = admin
    asha, me, fan = person(pg, "asha_p18"), person(pg, "me_p18"), person(pg, "fan_p18")
    follow(c, fan, "asha_p18")
    p = post(c, asha, title="Sketchy deal", body="DM me", link="https://example.com/x", photos=[photo(asha)]).json()["id"]
    key = f"post:{p}"
    assert c.post(f"/api/posts/{key}/comments", json={"body": "hmm"}, headers=token(me)).status_code == 201
    r = c.post("/api/reports", json={"target_kind": "post", "target_id": p.upper(), "reason": "Spam"}, headers=token(me))
    assert r.status_code == 201  # the id is saved the usual way, so staff screens find it
    # staff take it down first: its note leaves the follower's bell, and its author can still delete it
    assert len(notes(pg, fan)) == 1
    assert c.post(f"/api/admin/posts/{p}/hide", json={"reason": "Spam"}, headers=login()).status_code == 200
    assert notes(pg, fan) == []
    assert c.delete(f"/api/posts/{p}", headers=token(asha)).status_code == 204
    for who in (asha, me):
        assert c.get(f"/api/posts/{p}", headers=token(who)).status_code == 404
        assert p not in feed(c, who)
        assert c.get(f"/api/posts/{key}/comments", headers=token(who)).status_code == 404
    assert c.get("/api/people/asha_p18/posts", headers=token(asha)).json()["posts"] == []
    assert c.get(f"/api/comment-counts?ids={key}", headers=token(asha)).json() == {}
    assert sql(pg, "select body, photos, link from public.posts where id = %s", p) == [("", [], None)]  # its words are gone
    staff = [x for x in c.get("/api/admin/posts?q=sketchy", headers=login()).json() if x["id"] == p]
    assert staff and staff[0]["deleted_at"] and staff[0]["hidden_reason"] == "Spam"
    report = next(x for x in c.get("/api/admin/reports", headers=login()).json() if x["target_id"] == p)
    assert report["target_label"] == "Sketchy deal"
    assert c.patch(f"/api/admin/reports/{report['id']}", json={"status": "resolved"}, headers=login()).json()["status"] == "resolved"


def test_links_reasons_search_cancelled_events_and_paging(admin):
    """HTTPS links in capitals, blank takedown reasons, searching by name, cancelled events and posts made in the same instant."""
    c, pg = admin
    asha, me = person(pg, "asha_p19"), person(pg, "me_p19")
    assert post(c, asha, link="HTTPS://example.com/Cafe").json()["link"] == "https://example.com/Cafe"
    p = post(c, asha).json()["id"]
    assert c.post(f"/api/admin/posts/{p}/hide", json={"reason": "   "}, headers=login()).status_code == 422
    sql(pg, "update public.profiles set full_name = 'Asha Zebrawood' where id = %s", asha)
    assert p in [x["id"] for x in c.get("/api/admin/posts?q=zebrawood", headers=login()).json()]
    gone = event(pg, asha)
    went = post(c, asha, event_id=gone).json()["id"]
    sql(pg, "update public.events set status = 'cancelled' where id = %s", gone)
    assert c.get(f"/api/posts/{went}", headers=token(me)).json()["event"] is None  # a cancelled event isn't shown around
    assert c.get(f"/api/posts/{went}", headers=token(asha)).json()["event"]["id"] == gone  # its host still sees it
    assert post(c, me, event_id=gone).status_code == 404
    # three posts made in the same instant: paging one at a time still finds every one
    sql(pg, "update public.posts set created_at = '2026-01-01T10:00:00Z' where author_id = %s", asha)
    seen, nxt = [], None
    for _ in range(5):
        page = c.get("/api/people/asha_p19/posts", params={"limit": 1, **({"before": nxt} if nxt else {})}, headers=token(me)).json()
        seen += [x["id"] for x in page["posts"]]
        nxt = page["next"]
        if not nxt:
            break
    assert len(seen) == len(set(seen)) == 3
    assert c.get("/api/posts", params={"before": "nonsense"}, headers=token(me)).status_code == 422


def test_the_migration_is_safe_to_run_again(pg):
    from tests.conftest import MIGRATIONS
    posts = next(m for m in MIGRATIONS if m.name.endswith("_posts.sql"))
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute(posts.read_text())
        assert conn.execute("select count(*) from pg_policies where tablename = 'posts'").fetchone() == (0,)
        assert not conn.execute("select has_table_privilege('authenticated', 'public.posts', 'select')").fetchone()[0]
        assert not conn.execute("select has_table_privilege('anon', 'public.posts', 'insert')").fetchone()[0]


def test_the_website_cannot_touch_posts_directly(api):
    c, pg = api
    asha = person(pg, "asha_p16")
    post(c, asha)
    with psycopg.connect(pg) as conn:
        conn.execute("set role authenticated")
        conn.execute("select set_config('request.jwt.claim.sub', %s, false)", (str(asha),))
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("select * from public.posts")
    with psycopg.connect(pg) as conn:
        conn.execute("set role authenticated")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("insert into public.posts (author_id, kind, title) values (%s, 'went', 'x')", (asha,))
