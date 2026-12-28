"""Follows, Love / Like / Curious, saved lists, "I went" and recaps (app/api/routes/activity.py), run against a real (throwaway)
Postgres with every migration applied. The checks that matter: people only change their own things, only see what they may,
and only the host writes a recap."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, as_person, event, person, set_status, token  # noqa: E402,F401  (api is a fixture)

PHOTOS = "https://test.supabase.co/storage/v1/object/public/images"


def hide(pg, eid):
    """Staff take an event off the site (the back office does this)."""
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set hidden_at = now(), hidden_reason = 'test' where id = %s", (eid,))


# ---- follows ----

def test_following_someone_and_the_counts(api):
    c, pg = api
    asha, ravi = person(pg, "asha_f"), person(pg, "ravi_f")
    assert c.put("/api/people/ravi_f/follow", headers=token(asha)).status_code == 204
    assert c.put("/api/people/RAVI_F/follow", headers=token(asha)).status_code == 204  # again (and any capitals) is fine
    assert c.get("/api/people/ravi_f/follows").json() == {"followers": 1, "following": 0, "you_follow": False}  # no login
    assert c.get("/api/people/ravi_f/follows", headers=token(asha)).json()["you_follow"] is True
    assert [p["handle"] for p in c.get("/api/me/following", headers=token(asha)).json()] == ["ravi_f"]
    assert c.delete("/api/people/ravi_f/follow", headers=token(asha)).status_code == 204
    assert c.get("/api/people/ravi_f/follows").json()["followers"] == 0


def test_follow_rules(api):
    c, pg = api
    asha = person(pg, "asha_g")
    assert c.put("/api/people/asha_g/follow", headers=token(asha)).status_code == 422  # not yourself
    assert c.put("/api/people/nobody_here/follow", headers=token(asha)).status_code == 404
    assert c.put("/api/people/asha_g/follow").status_code == 401  # needs a login


# ---- Love / Like / Curious ----

def test_reacting_to_an_event(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_r"), person(pg, "asha_r"), person(pg, "ravi_r")
    eid = event(pg, host)
    assert c.put(f"/api/events/{eid}/reaction", json={"kind": "love"}, headers=token(asha)).json()["kind"] == "love"
    assert c.put(f"/api/events/{eid}/reaction", json={"kind": "curious"}, headers=token(asha)).json()["kind"] == "curious"  # replaces
    assert c.put(f"/api/events/{eid}/reaction", json={"kind": "meh"}, headers=token(asha)).status_code == 422
    assert [r["kind"] for r in c.get("/api/me/reactions", headers=token(asha)).json()] == ["curious"]
    assert c.get("/api/me/reactions", headers=token(ravi)).json() == []  # nobody sees someone else's
    assert c.delete(f"/api/events/{eid}/reaction", headers=token(asha)).status_code == 204
    assert c.get("/api/me/reactions", headers=token(asha)).json() == []


def test_drafts_and_hidden_events_are_off_limits_to_others(api):
    c, pg = api
    host, asha = person(pg, "host_d"), person(pg, "asha_d")
    draft, hidden = event(pg, host, status="draft"), event(pg, host)
    hide(pg, hidden)
    for eid in (draft, hidden, "enosuchevent"):
        assert c.put(f"/api/events/{eid}/reaction", json={"kind": "like"}, headers=token(asha)).status_code == 404
    assert c.put(f"/api/events/{draft}/reaction", json={"kind": "like"}, headers=token(host)).status_code == 200  # the host's own


# ---- saved lists ----

def test_lists_belong_to_their_owner(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_l"), person(pg, "asha_l"), person(pg, "ravi_l")
    eid = event(pg, host)
    lst = c.post("/api/me/lists", json={"name": "  Weekend   plans "}, headers=token(asha)).json()
    assert lst["name"] == "Weekend plans"
    assert c.post("/api/me/lists", json={"name": "Weekend plans"}, headers=token(asha)).status_code == 409
    assert c.post("/api/me/lists", json={"name": "   "}, headers=token(asha)).status_code == 422
    assert c.put(f"/api/me/lists/{lst['id']}/events/{eid}", headers=token(asha)).status_code == 204
    assert c.get("/api/me/lists", headers=token(asha)).json()[0]["events"] == [eid]
    # someone else can't read, fill, rename or delete it
    assert c.get("/api/me/lists", headers=token(ravi)).json() == []
    assert c.put(f"/api/me/lists/{lst['id']}/events/{eid}", headers=token(ravi)).status_code == 404
    assert c.patch(f"/api/me/lists/{lst['id']}", json={"name": "Mine now"}, headers=token(ravi)).status_code == 404
    assert c.delete(f"/api/me/lists/{lst['id']}", headers=token(ravi)).status_code == 404
    assert c.patch(f"/api/me/lists/{lst['id']}", json={"name": "Sundays"}, headers=token(asha)).json()["name"] == "Sundays"
    assert c.delete(f"/api/me/lists/{lst['id']}/events/{eid}", headers=token(asha)).status_code == 204
    assert c.delete(f"/api/me/lists/{lst['id']}", headers=token(asha)).status_code == 204
    assert c.get("/api/me/lists", headers=token(asha)).json() == []


# ---- "I went" ----

def test_i_went_only_once_it_started(api):
    c, pg = api
    host, asha = person(pg, "host_w"), person(pg, "asha_w")
    upcoming, past = event(pg, host, start=5), event(pg, host, start=-2)
    assert c.put(f"/api/events/{upcoming}/attendance", json={"mood": "loved"}, headers=token(asha)).status_code == 409
    r = c.put(f"/api/events/{past}/attendance", json={"mood": "loved", "note": "  Best night  "}, headers=token(asha)).json()
    assert r["mood"] == "loved" and r["note"] == "Best night"
    assert c.put(f"/api/events/{past}/attendance", json={"note": "x" * 281}, headers=token(asha)).status_code == 422
    assert [a["event_id"] for a in c.get("/api/me/attendances", headers=token(asha)).json()] == [past]
    # the event page shows how many members said they went: a bare number, even for someone whose list is private
    assert c.get(f"/api/events/{past}/rsvp").json()["said_went"] == 1
    assert c.patch("/api/me", json={"attended_visibility": "private"}, headers=token(asha)).status_code == 200
    state = c.get(f"/api/events/{past}/rsvp").json()
    assert state["said_went"] == 1 and "asha_w" not in str(state)
    assert c.get(f"/api/events/{upcoming}/rsvp").json()["said_went"] == 0


def test_no_i_went_for_a_cancelled_event(api):
    c, pg = api
    host, asha, ravi, fan = person(pg, "host_cw"), person(pg, "asha_cw"), person(pg, "ravi_cw"), person(pg, "fan_cw")
    past = event(pg, host, start=-2)
    assert c.put(f"/api/events/{past}/attendance", json={"mood": "good"}, headers=token(asha)).status_code == 200
    set_status(pg, host, past, "cancelled")
    c.put("/api/people/ravi_cw/follow", headers=token(fan))
    assert c.put(f"/api/events/{past}/attendance", json={"mood": "loved"}, headers=token(ravi)).status_code == 409
    with psycopg.connect(pg) as conn:  # so the people who follow them hear nothing about it
        assert conn.execute("select count(*) from public.notifications where user_id = %s and kind = 'friend_activity'", (fan,)).fetchone()[0] == 0
    assert c.get(f"/api/events/{past}/rsvp").json()["said_went"] == 0  # an earlier "I went" isn't counted either


def test_who_sees_the_events_someone_went_to(api):
    c, pg = api
    host, asha, friend, stranger = person(pg, "host_v"), person(pg, "asha_v"), person(pg, "friend_v"), person(pg, "stranger_v")
    past = event(pg, host, start=-3)
    c.put(f"/api/events/{past}/attendance", json={"mood": "good"}, headers=token(asha))
    c.put("/api/people/asha_v/follow", headers=token(friend))
    seen = lambda who: c.get("/api/people/asha_v/attended", headers=token(who) if who else {}).json()["visible"]  # noqa: E731
    # default: followers only
    assert seen(asha) and seen(friend) and not seen(stranger) and not seen(None)
    assert c.patch("/api/me", json={"attended_visibility": "private"}, headers=token(asha)).status_code == 200
    assert seen(asha) and not seen(friend)
    assert c.patch("/api/me", json={"attended_visibility": "public"}, headers=token(asha)).status_code == 200
    assert seen(None) and seen(stranger)
    assert c.patch("/api/me", json={"attended_visibility": None}, headers=token(asha)).status_code == 422
    assert c.patch("/api/me", json={"attended_visibility": "everyone"}, headers=token(asha)).status_code == 422
    # an event staff hid drops out of the list
    hide(pg, past)
    assert c.get("/api/people/asha_v/attended").json()["events"] == []


# ---- recaps ----

def test_only_the_host_writes_the_recap(api):
    c, pg = api
    host, asha = person(pg, "host_c"), person(pg, "asha_c")
    past, upcoming = event(pg, host, start=-1), event(pg, host, start=4)
    good = f"{PHOTOS}/{host}/events/m1-ab12.jpg"
    assert c.put(f"/api/events/{past}/recap", json={"body": "What a night"}, headers=token(asha)).status_code == 403
    assert c.put(f"/api/events/{upcoming}/recap", json={"body": "Early"}, headers=token(host)).status_code == 409
    for bad in [f"{PHOTOS}/{asha}/events/a.jpg", f"{PHOTOS}/{host}/profile/a.jpg", "https://evil.example/a.jpg",
                f"{PHOTOS}/{host}/events/a.jpg\"><script>", f"{PHOTOS}/{host}/events/%2e%2e"]:
        assert c.put(f"/api/events/{past}/recap", json={"body": "Hi", "photos": [bad]}, headers=token(host)).status_code == 422, bad
    assert c.put(f"/api/events/{past}/recap", json={"body": "   "}, headers=token(host)).status_code == 422
    r = c.put(f"/api/events/{past}/recap", json={"body": "What a night", "photos": [good]}, headers=token(host)).json()
    assert r["photos"] == [good]
    assert c.get(f"/api/events/{past}/recap").json()["body"] == "What a night"  # anyone can read a listed event's recap
    assert c.delete(f"/api/events/{past}/recap", headers=token(asha)).status_code == 403
    assert c.delete(f"/api/events/{past}/recap", headers=token(host)).status_code == 204
    assert c.get(f"/api/events/{past}/recap").status_code == 404


def test_a_drafts_recap_stays_with_its_host(api):
    c, pg = api
    host, asha = person(pg, "host_x"), person(pg, "asha_x")
    past = event(pg, host, start=-1)
    c.put(f"/api/events/{past}/recap", json={"body": "Notes"}, headers=token(host))
    set_status(pg, host, past, "draft")
    assert c.get(f"/api/events/{past}/recap").status_code == 404
    assert c.get(f"/api/events/{past}/recap", headers=token(asha)).status_code == 404
    assert c.get(f"/api/events/{past}/recap", headers=token(host)).status_code == 200


# ---- "Public profile" off ----

def test_a_private_profile_shows_only_name_photo_and_bio(api):
    c, pg = api
    asha, ravi = person(pg, "asha_pp"), person(pg, "ravi_pp")
    with psycopg.connect(pg, autocommit=True) as conn:  # no photos here: their addresses carry the account id
        conn.execute("update public.profiles set avatar_url = null where id = any(%s)", (list((asha, ravi)),))
    c.patch("/api/me", json={"about": "Potter and plant person", "instagram": "asha.pots", "attended_visibility": "public"}, headers=token(asha))
    c.put("/api/people/asha_pp/follow", headers=token(ravi))
    seen = c.get("/api/people/asha_pp").json()
    assert seen["private"] is False and seen["about"] == "Potter and plant person" and seen["instagram"] == "asha.pots"
    assert c.patch("/api/me", json={"public_profile": False}, headers=token(asha)).json()["public_profile"] is False
    for who in ({}, token(ravi)):  # signed out, and even someone who follows them
        stub = c.get("/api/people/asha_pp", headers=who).json()
        assert stub == {"handle": "asha_pp", "full_name": "asha_pp", "avatar_url": None, "about": "Potter and plant person", "private": True}
        assert c.get("/api/people/asha_pp/follows", headers=who).json() == {"private": True, "followers": None, "following": None, "you_follow": False}
        assert c.get("/api/people/asha_pp/attended", headers=who).json() == {"visible": False, "events": []}
    mine = c.get("/api/people/asha_pp", headers=token(asha)).json()
    assert mine["private"] is False and mine["about"] == "Potter and plant person"  # the owner sees everything
    assert c.get("/api/people/asha_pp/follows", headers=token(asha)).json()["followers"] == 1
    c.patch("/api/me", json={"public_profile": True}, headers=token(asha))
    assert c.get("/api/people/asha_pp").json()["private"] is False


def test_who_follows_whom_lists(api):
    c, pg = api
    asha, ravi, meera = person(pg, "asha_fl"), person(pg, "ravi_fl"), person(pg, "meera_fl")
    c.put("/api/people/asha_fl/follow", headers=token(ravi))
    c.put("/api/people/asha_fl/follow", headers=token(meera))
    c.put("/api/people/ravi_fl/follow", headers=token(asha))
    handles = lambda r: [p["handle"] for p in r["people"]]
    assert handles(c.get("/api/people/asha_fl/followers").json()) == ["meera_fl", "ravi_fl"]  # newest first, no login needed
    assert handles(c.get("/api/people/asha_fl/following").json()) == ["ravi_fl"]
    assert set(c.get("/api/people/asha_fl/followers").json()["people"][0]) == {"handle", "full_name", "avatar_url", "badge"}  # nothing private leaks
    assert c.get("/api/people/nobody_fl/followers").status_code == 404
    c.patch("/api/me", json={"public_profile": False}, headers=token(meera))  # a private member is left out of others' lists
    assert handles(c.get("/api/people/asha_fl/followers").json()) == ["ravi_fl"]
    assert [set(p) for p in c.get("/api/people/asha_fl/followers", headers=token(meera)).json()["people"]] == [
        {"handle", "full_name", "avatar_url"}, {"handle", "full_name", "avatar_url", "badge"}]  # they still see themselves, without a badge
    c.patch("/api/me", json={"public_profile": False}, headers=token(asha))
    for who in ({}, token(ravi)):  # a private profile shows nobody, even to a follower
        assert c.get("/api/people/asha_fl/followers", headers=who).json() == {"private": True, "people": []}
        assert c.get("/api/people/asha_fl/following", headers=who).json() == {"private": True, "people": []}
    assert len(c.get("/api/people/asha_fl/followers", headers=token(asha)).json()["people"]) == 2  # the owner sees their own


def test_public_lists_do_not_give_away_a_private_members_follows(api):
    """Meera is private: adding up public people's lists must not rebuild who she follows or who follows her."""
    c, pg = api
    asha, ravi, meera, kabir = person(pg, "asha_fx"), person(pg, "ravi_fx"), person(pg, "meera_fx"), person(pg, "kabir_fx")
    c.put("/api/people/asha_fx/follow", headers=token(meera))  # meera follows asha and ravi
    c.put("/api/people/ravi_fx/follow", headers=token(meera))
    c.put("/api/people/meera_fx/follow", headers=token(asha))  # asha follows meera
    c.put("/api/people/asha_fx/follow", headers=token(ravi))
    c.patch("/api/me", json={"public_profile": False}, headers=token(meera))
    handles = lambda path, who: [p["handle"] for p in c.get(path, headers=who).json()["people"]]
    for who in ({}, token(kabir)):  # signed out, and a third person
        assert handles("/api/people/asha_fx/followers", who) == ["ravi_fx"]
        assert handles("/api/people/ravi_fx/followers", who) == []
        assert handles("/api/people/asha_fx/following", who) == []
        assert c.get("/api/people/meera_fx/followers", headers=who).json() == {"private": True, "people": []}
    assert handles("/api/people/asha_fx/following", token(meera)) == ["meera_fx"]  # meera still sees herself
    assert handles("/api/people/asha_fx/followers", token(asha)) == ["ravi_fx", "meera_fx"]  # and asha her own list
    c.patch("/api/me", json={"public_profile": True}, headers=token(meera))
    assert handles("/api/people/asha_fx/followers", {}) == ["ravi_fx", "meera_fx"]  # public again: back in the lists


def test_the_database_keeps_a_private_profile_private(api):
    """Signed-in people can read some tables straight from Supabase, so the database rules must hide what the server hides."""
    c, pg = api
    host, asha, ravi, meera, stranger = (person(pg, n) for n in ("host_db", "asha_db", "ravi_db", "meera_db", "stranger_db"))
    past = event(pg, host, start=-3)
    c.patch("/api/me", json={"attended_visibility": "public"}, headers=token(asha))
    c.put(f"/api/events/{past}/attendance", json={"mood": "good", "note": "secret note"}, headers=token(asha))
    c.put("/api/people/asha_db/follow", headers=token(ravi))  # ravi follows asha
    c.put("/api/people/meera_db/follow", headers=token(asha))  # asha follows meera
    c.put("/api/people/meera_db/follow", headers=token(ravi))  # ravi follows meera (both public)

    def read(who):
        with psycopg.connect(pg, autocommit=True) as conn:
            try:
                as_person(conn, who)
                notes = conn.execute("select note from public.attendances where user_id = %s", (asha,)).fetchall()
                rows = conn.execute("select 1 from public.follows where %s in (follower_id, followee_id)", (asha,)).fetchall()
                public_pair = conn.execute("select count(*) from public.follows where follower_id = %s and followee_id = %s", (ravi, meera)).fetchone()[0]
                return notes, len(rows), public_pair
            finally:
                conn.execute("reset role")

    assert read(stranger) == ([("secret note",)], 2, 1)  # public profile: as before
    c.patch("/api/me", json={"public_profile": False}, headers=token(asha))
    assert read(stranger) == ([], 0, 1)  # private: no "I went" notes, no follower or following rows
    assert read(ravi)[:2] == ([], 1)  # a follower sees only their own row
    assert read(asha) == ([("secret note",)], 2, 1)  # the owner sees everything


def test_signed_out_visitors_cannot_call_the_privacy_checks(api):
    c, pg = api
    asha = person(pg, "asha_fn")
    for fn in ("is_public_profile", "can_see_attended"):
        with psycopg.connect(pg, autocommit=True) as conn:
            conn.execute("set role anon")
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(f"select public.{fn}(%s)", (asha,))
        with psycopg.connect(pg, autocommit=True) as conn:  # signed in, they still work (the database rules need them)
            as_person(conn, person(pg, f"reader_{fn}"))
            assert conn.execute(f"select public.{fn}(%s)", (asha,)).fetchone()[0] in (True, False)


def test_hidden_event_recap_is_not_readable_from_the_website(api):
    """The website reads recaps straight from the database; hiding an event must hide its recap there too."""
    c, pg = api
    host, fan = person(pg, "rcphost1"), person(pg, "rcpfan1")
    eid = event(pg, host, start=-3)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("insert into public.event_recaps (event_id, body) values (%s, 'What a night')", (eid,))
        as_person(conn, fan)
        assert conn.execute("select count(*) from public.event_recaps where event_id = %s", (eid,)).fetchone()[0] == 1
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set hidden_at = now() where id = %s", (eid,))
        as_person(conn, fan)
        assert conn.execute("select count(*) from public.event_recaps where event_id = %s", (eid,)).fetchone()[0] == 0
        as_person(conn, host)  # the host keeps their own recap
        assert conn.execute("select count(*) from public.event_recaps where event_id = %s", (eid,)).fetchone()[0] == 1
