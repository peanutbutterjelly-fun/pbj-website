"""A host's rating, gallery and reviews on their profile (app/api/routes/host_pages.py), against a real throwaway Postgres.
What matters: only real guests' answers count, never the host's own; private people and private guests stay private."""

import json

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, as_person, day, event, person, token  # noqa: E402,F401  (api is a fixture)

PHOTO = "https://test.supabase.co/storage/v1/object/public/images/x/events/a.jpg"


def went(pg, who, eid, mood, note=None, ticket=True):
    """Says "I went", by default as a real guest holding a ticket."""
    with psycopg.connect(pg, autocommit=True) as conn:
        if ticket:
            # dated before the event, so these old tickets don't count as fresh activity in other tests (trending, people to follow)
            conn.execute("insert into public.tickets (event_id, user_id, status, created_at) values (%s, %s, 'going', now() - interval '90 days')"
                         " on conflict do nothing", (eid, who))
        conn.execute("insert into public.attendances (user_id, event_id, mood, note) values (%s, %s, %s, %s)", (who, eid, mood, note))


def past_event(pg, host, **kw):
    return event(pg, host, start=-5, end=-4, **kw)


def test_the_rating_is_the_average_of_guests_answers(api):
    c, pg = api
    host = person(pg, "hp_host1")
    a, b, d = person(pg, "hp_a1"), person(pg, "hp_b1"), person(pg, "hp_d1")
    e1, e2 = past_event(pg, host), past_event(pg, host)
    assert c.get("/api/people/hp_host1/card").json() == {"private": False, "account_type": "person", "rating": None, "ratings": 0, "events_hosted": 2}
    went(pg, a, e1, "loved")
    went(pg, b, e1, "good")
    went(pg, d, e2, "loved")
    went(pg, host, e2, "meh")  # the host's own answer never counts
    card = c.get("/api/people/HP_HOST1/card").json()  # no login, any capitals
    assert card["rating"] == 4.7 and card["ratings"] == 3 and card["events_hosted"] == 2
    assert c.get("/api/people/nobody_here/card").status_code == 404


def test_only_listed_events_count(api):
    c, pg = api
    host, fan = person(pg, "hp_host2"), person(pg, "hp_fan2")
    drafted, cancelled, upcoming = past_event(pg, host, status="draft"), past_event(pg, host, status="cancelled"), event(pg, host, start=4)
    hidden = past_event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set hidden_at = now(), hidden_reason = 'test' where id = %s", (hidden,))
    for eid in (drafted, cancelled, hidden):
        went(pg, fan, eid, "meh")
    card = c.get("/api/people/hp_host2/card").json()
    assert card["rating"] is None and card["ratings"] == 0 and card["events_hosted"] == 0  # the upcoming one hasn't happened yet
    assert upcoming  # (listed, but not hosted yet)


def test_reviews_show_who_said_it_only_when_they_allow_it(api):
    c, pg = api
    host = person(pg, "hp_host3")
    open_guest, shy_guest = person(pg, "hp_open3"), person(pg, "hp_shy3")
    eid = past_event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set attended_visibility = 'public' where id = %s", (open_guest,))
    went(pg, open_guest, eid, "loved", "Best night out.")
    went(pg, shy_guest, eid, "okay", "Met my ex here, awkward.")
    r = c.get("/api/people/hp_host3/reviews").json()
    assert r["rating"] == 4.0 and r["ratings"] == 2 and r["next"] is None
    by = {x["stars"]: x for x in r["reviews"]}
    assert by[5]["handle"] == "hp_open3" and by[5]["note"] == "Best night out." and by[5]["event_title"] == "Clay and Chai Night"
    assert by[3]["handle"] is None and by[3]["full_name"] is None and by[3]["avatar_url"] is None  # "A guest"
    assert "hp_shy3" not in json.dumps(r)
    assert by[3]["note"] is None and "awkward" not in json.dumps(r)  # a private attended list keeps its notes private


def test_only_ticket_holders_move_the_rating(api):
    c, pg = api
    host, real, stranger = person(pg, "hp_host10"), person(pg, "hp_real10"), person(pg, "hp_troll10")
    eid = past_event(pg, host)
    went(pg, real, eid, "loved")
    went(pg, stranger, eid, "meh", "Terrible.", ticket=False)  # "I went" is open to anyone, so this must not count
    card = c.get("/api/people/hp_host10/card").json()
    assert card["rating"] == 5.0 and card["ratings"] == 1
    assert "Terrible" not in json.dumps(c.get("/api/people/hp_host10/reviews").json())


def test_reviews_come_in_pages(api):
    c, pg = api
    host = person(pg, "hp_host4")
    eid = past_event(pg, host)
    for i in range(23):
        went(pg, person(pg, f"hp_g4_{i}"), eid, "good")
    first = c.get("/api/people/hp_host4/reviews").json()
    assert len(first["reviews"]) == 20 and first["next"]
    second = c.get("/api/people/hp_host4/reviews", params={"before": first["next"]}).json()
    assert len(second["reviews"]) == 3 and second["next"] is None
    assert not {r["created_at"] for r in first["reviews"]} & {r["created_at"] for r in second["reviews"]}


def test_a_junk_page_marker_is_refused_not_a_server_error(api):
    c, pg = api
    person(pg, "hp_host9")
    assert c.get("/api/people/hp_host9/reviews", params={"before": "abc"}).status_code == 422


def test_a_private_profile_shows_nothing_to_others(api):
    c, pg = api
    host, fan = person(pg, "hp_host5"), person(pg, "hp_fan5")
    eid = past_event(pg, host)
    went(pg, fan, eid, "loved")
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set public_profile = false where id = %s", (host,))
    for part in ("card", "gallery", "reviews"):
        assert c.get(f"/api/people/hp_host5/{part}").json()["private"] is True
    assert c.get("/api/people/hp_host5/card", headers=token(host)).json()["rating"] == 5.0  # they still see their own


def test_the_gallery_leads_with_recap_photos(api):
    c, pg = api
    host = person(pg, "hp_host6")
    first = past_event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set data = jsonb_set(data, '{images}', %s::jsonb) where id = %s",
                     (json.dumps(["https://img.example/cover.jpg", "http://insecure.example/x.jpg", PHOTO]), first))
        conn.execute("insert into public.event_recaps (event_id, body, photos) values (%s, 'Lovely night.', %s)", (first, [PHOTO]))
    upcoming = event(pg, host, start=6)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set data = jsonb_set(data, '{images}', %s::jsonb) where id = %s", (json.dumps(["https://img.example/future.jpg"]), upcoming))
    urls = [p["url"] for p in c.get("/api/people/hp_host6/gallery").json()["photos"]]
    assert urls == [PHOTO, "https://img.example/cover.jpg"]  # recap first, no repeats, no http, nothing from events still to come
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("delete from public.event_recaps where event_id = %s", (first,))  # other tests count recaps in this shared database


def test_hiding_a_photo_removes_it_from_the_public_gallery_only(api):
    c, pg = api
    host, other = person(pg, "hp_host7"), person(pg, "hp_other7")
    eid = past_event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set data = jsonb_set(data, '{images}', %s::jsonb) where id = %s",
                     (json.dumps(["https://img.example/a.jpg", "https://img.example/b.jpg"]), eid))
    mine = c.get("/api/me/gallery", headers=token(host)).json()["photos"]
    assert [p["url"] for p in mine] == ["https://img.example/a.jpg", "https://img.example/b.jpg"] and not any(p["hidden"] for p in mine)
    assert c.put("/api/me/gallery/hidden", json={"url": "https://img.example/a.jpg"}, headers=token(host)).status_code == 204
    assert c.put("/api/me/gallery/hidden", json={"url": "https://img.example/a.jpg"}, headers=token(host)).status_code == 204  # again is fine
    assert [p["url"] for p in c.get("/api/people/hp_host7/gallery").json()["photos"]] == ["https://img.example/b.jpg"]  # everyone else
    mine = c.get("/api/me/gallery", headers=token(host)).json()["photos"]
    assert {p["url"]: p["hidden"] for p in mine} == {"https://img.example/a.jpg": True, "https://img.example/b.jpg": False}  # you still see it, marked
    assert c.request("DELETE", "/api/me/gallery/hidden", json={"url": "https://img.example/a.jpg"}, headers=token(host)).status_code == 204
    assert len(c.get("/api/people/hp_host7/gallery").json()["photos"]) == 2


def test_hiding_a_photo_lets_the_next_one_in(api):
    c, pg = api
    host = person(pg, "hp_host11")
    eid = past_event(pg, host)
    many = [f"https://img.example/p{i}.jpg" for i in range(62)]
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set data = jsonb_set(data, '{images}', %s::jsonb) where id = %s", (json.dumps(many), eid))
    assert [p["url"] for p in c.get("/api/people/hp_host11/gallery").json()["photos"]] == many[:60]
    assert c.put("/api/me/gallery/hidden", json={"url": many[0]}, headers=token(host)).status_code == 204
    assert c.put("/api/me/gallery/hidden", json={"url": many[61]}, headers=token(host)).status_code == 204  # past the first 60: still yours to hide
    assert [p["url"] for p in c.get("/api/people/hp_host11/gallery").json()["photos"]] == many[1:61]


def test_hiding_rules(api):
    c, pg = api
    host, other = person(pg, "hp_host8"), person(pg, "hp_other8")
    past_event(pg, host)
    assert c.put("/api/me/gallery/hidden", json={"url": "https://img.example/nope.jpg"}, headers=token(host)).status_code == 404  # not in your Gallery
    assert c.put("/api/me/gallery/hidden", json={"url": "https://img.example/a.jpg"}).status_code == 401  # needs a login
    assert c.get("/api/me/gallery").status_code == 401
    assert c.get("/api/me/gallery", headers=token(other)).json() == {"photos": []}  # someone who hosts nothing



def test_anyone_can_pick_a_profile_type_and_it_shows_publicly(api):
    c, pg = api
    who = person(pg, "hp_venue1")
    assert c.get("/api/people/hp_venue1").json()["account_type"] == "person"  # the default
    assert c.patch("/api/me", json={"account_type": "venue"}, headers=token(who)).json()["account_type"] == "venue"  # no approval
    assert c.get("/api/people/hp_venue1").json()["account_type"] == "venue"
    assert c.get("/api/people/hp_venue1/card").json()["account_type"] == "venue"
    assert c.patch("/api/me", json={"account_type": "admin"}, headers=token(who)).status_code == 422
    assert c.patch("/api/me", json={"account_type": None}, headers=token(who)).status_code == 422


def test_the_hosted_list_keeps_finished_events(api):
    c, pg = api
    host = person(pg, "hp_host20")
    done, coming, draft = past_event(pg, host), event(pg, host, start=4), past_event(pg, host, status="draft")
    r = c.get("/api/people/HP_HOST20/hosted").json()  # no login, any capitals
    assert r["events"] == [coming, done] and draft not in r["events"] and r["host"]["handle"] == "hp_host20"
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set public_profile = false where id = %s", (host,))
    assert c.get("/api/people/hp_host20/hosted").json() == {"private": True, "events": []}
