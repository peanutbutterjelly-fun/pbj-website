"""Sponty plans follow the owner's rules: "I'm in" is a request the planner decides (never let in by itself), unless the
planner switches on auto-approve ("first come, first served"); a full plan has a waiting list; people are told what
happens (notifications); the host checks guests in at the door. Real (throwaway) Postgres with every migration."""

import pytest

psycopg = pytest.importorskip("psycopg")

from tests.test_events_chats import api, as_person, event, guests, person, token  # noqa: E402,F401  (api is a fixture)


def ask(c, eid, who):
    return c.put(f"/api/events/{eid}/ticket", headers=token(who))


def kinds(c, who):
    return [n["kind"] for n in c.get("/api/me/notifications", headers=token(who)).json()["notifications"]]


def by_handle(c, host, eid):
    return {g["handle"]: g for g in guests(c, host, eid)}


def test_im_in_is_a_request_and_a_full_plan_has_a_waiting_list(api):
    c, pg = api
    host, a, b, w1, w2 = (person(pg, n) for n in ("planner1", "pr1a", "pr1b", "pr1w", "pr1x"))
    eid = event(pg, host, kind="guestlist", qty=1)
    assert ask(c, eid, a).json()["status"] == "requested"  # never let in by itself
    assert kinds(c, host) == ["requested"]  # the planner hears about it
    ta = by_handle(c, host, eid)["pr1a"]["ticket_id"]
    c.post(f"/api/events/{eid}/guests/{ta}/accept", headers=token(host))
    assert kinds(c, a) == ["accepted"]
    # full: later asks join the waiting list, in order
    assert ask(c, eid, w1).json() == {"status": "waitlist", "chat_id": None}
    assert ask(c, eid, w2).json()["status"] == "waitlist"
    assert ask(c, eid, w1).json()["status"] == "waitlist"  # safe to repeat, keeps the place
    assert c.get(f"/api/events/{eid}/rsvp", headers=token(w2)).json()["me"]["waitlist_position"] == 2
    seen = c.get(f"/api/events/{eid}/guests", headers=token(host)).json()
    assert seen["waiting"] == 2 and [g["status"] for g in seen["guests"]] == ["waitlist", "waitlist", "going"]
    assert [t["status"] for t in c.get("/api/me/tickets", headers=token(w1)).json()] == ["waitlist"]
    # a spot frees: the front of the line becomes a request (the planner still decides), and is told
    c.delete(f"/api/events/{eid}/ticket", headers=token(a))
    g = by_handle(c, host, eid)
    assert g["pr1w"]["status"] == "requested" and g["pr1x"]["status"] == "waitlist"
    assert kinds(c, w1) == ["spot_open"]
    # a non-Sponty event stays "full" (no waiting list)
    open_eid = event(pg, host, qty=1)
    ask(c, open_eid, a)
    assert ask(c, open_eid, b).status_code == 409


def test_auto_approve_is_first_come_first_served(api):
    c, pg = api
    host, a, b, w = (person(pg, n) for n in ("planner2", "pr2a", "pr2b", "pr2w"))
    eid = event(pg, host, kind="guestlist", qty=2)
    ask(c, eid, a), ask(c, eid, b), ask(c, eid, w)  # all requests while it's off
    assert c.put(f"/api/events/{eid}/auto-approve", json={"on": True}, headers=token(host)).json() == {"auto_approve": True}
    g = by_handle(c, host, eid)  # oldest first fill the spots; the rest wait in line
    assert (g["pr2a"]["status"], g["pr2b"]["status"], g["pr2w"]["status"]) == ("going", "going", "waitlist")
    assert kinds(c, a) == ["accepted"] and kinds(c, w) == ["waitlisted"]
    state = c.get(f"/api/events/{eid}/rsvp").json()
    assert state["auto_approve"] is True and state["approval"] is False and state["waiting"] == 1
    # a spot frees: the next in line is let straight in and joins the chat
    c.delete(f"/api/events/{eid}/ticket", headers=token(a))
    assert by_handle(c, host, eid)["pr2w"]["status"] == "going" and kinds(c, w)[0] == "accepted"
    chat = c.get("/api/me/tickets", headers=token(w)).json()[0]["chat_id"]
    assert chat and c.get(f"/api/chats/{chat}", headers=token(w)).status_code == 200
    # a new ask with a spot open is let in at once; the planner hears "joined"
    c.delete(f"/api/events/{eid}/ticket", headers=token(b))
    late = person(pg, "pr2late")
    assert ask(c, eid, late).json()["status"] == "going" and "joined" in kinds(c, host)
    # switching it off goes back to requests
    c.delete(f"/api/events/{eid}/ticket", headers=token(late))
    c.put(f"/api/events/{eid}/auto-approve", json={"on": False}, headers=token(host))
    assert ask(c, eid, a).json()["status"] == "requested"


def test_only_the_host_switches_auto_approve_decides_or_checks_in(api):
    c, pg = api
    host, fan, other = person(pg, "planner3"), person(pg, "pr3fan"), person(pg, "pr3other")
    eid = event(pg, host, kind="guestlist", qty=1)
    ask(c, eid, fan)
    ticket = guests(c, host, eid)[0]["ticket_id"]
    for who in (fan, other):
        assert c.put(f"/api/events/{eid}/auto-approve", json={"on": True}, headers=token(who)).status_code == 404
        for action in ("accept", "decline", "remove", "check-in"):
            assert c.post(f"/api/events/{eid}/guests/{ticket}/{action}", headers=token(who)).status_code == 404
        assert c.delete(f"/api/events/{eid}/guests/{ticket}/check-in", headers=token(who)).status_code == 404
        assert c.post(f"/api/events/{eid}/check-in", json={"code": "ABCDEF12"}, headers=token(who)).status_code == 404
    assert c.put(f"/api/events/{eid}/auto-approve", json={"on": True}).status_code == 401
    assert guests(c, host, eid)[0]["status"] == "requested" and c.get(f"/api/events/{eid}/rsvp").json()["auto_approve"] is False
    # auto-approve only makes sense for a Sponty plan
    assert c.put(f"/api/events/{event(pg, host)}/auto-approve", json={"on": True}, headers=token(host)).status_code == 409


def test_the_host_checks_people_in_by_tick_or_code(api):
    c, pg = api
    host, a, b, waiting = (person(pg, n) for n in ("planner4", "pr4a", "pr4b", "pr4w"))
    eid = event(pg, host, qty=2)
    ask(c, eid, a), ask(c, eid, b)
    mine_a = c.get("/api/me/tickets", headers=token(a)).json()[0]
    assert mine_a["event_type"] == "open"  # an ordinary event: the website shows its door ticket (not for a "guestlist" plan)
    code_a = mine_a["code"]
    g = by_handle(c, host, eid)
    assert g["pr4a"]["code"] == code_a and len(code_a) == 8
    # by tick, and untick
    tb = g["pr4b"]["ticket_id"]
    first = c.post(f"/api/events/{eid}/guests/{tb}/check-in", headers=token(host)).json()["checked_in_at"]
    assert first and c.post(f"/api/events/{eid}/guests/{tb}/check-in", headers=token(host)).json()["checked_in_at"] == first
    assert c.delete(f"/api/events/{eid}/guests/{tb}/check-in", headers=token(host)).json()["checked_in_at"] is None
    # by code (dashes, spaces and lower case are fine), and it says when someone is already in
    typed = f"{code_a[:4].lower()}-{code_a[4:]} "
    r = c.post(f"/api/events/{eid}/check-in", json={"code": typed}, headers=token(host)).json()
    assert r["handle"] == "pr4a" and r["already"] is False and r["checked_in_at"]
    assert c.post(f"/api/events/{eid}/check-in", json={"code": code_a}, headers=token(host)).json()["already"] is True
    assert c.get(f"/api/events/{eid}/guests", headers=token(host)).json()["checked_in"] == 1
    state = c.get(f"/api/events/{eid}/rsvp").json()  # anyone can read the count, and it is only a number
    assert state["checked_in"] == 1 and "guests" not in state
    assert c.post(f"/api/events/{eid}/check-in", json={"code": "00000000"}, headers=token(host)).status_code == 404
    assert c.post(f"/api/events/{eid}/check-in", json={"code": "NOT-A-CODE"}, headers=token(host)).status_code == 422
    # a code from another event doesn't work here; people not going can't be checked in
    plan = event(pg, host, kind="guestlist", qty=1)
    ask(c, plan, waiting)
    assert c.post(f"/api/events/{plan}/check-in", json={"code": code_a}, headers=token(host)).status_code == 404
    req = guests(c, host, plan)[0]["ticket_id"]
    assert c.post(f"/api/events/{plan}/guests/{req}/check-in", headers=token(host)).status_code == 404


def test_declines_and_removals_are_told_and_a_removal_frees_the_spot(api):
    c, pg = api
    host, a, w, no = (person(pg, n) for n in ("planner5", "pr5a", "pr5w", "pr5no"))
    eid = event(pg, host, kind="guestlist", qty=1)
    c.put(f"/api/events/{eid}/auto-approve", json={"on": True}, headers=token(host))
    ask(c, eid, a), ask(c, eid, w), ask(c, eid, no)
    g = by_handle(c, host, eid)
    assert c.post(f"/api/events/{eid}/guests/{g['pr5no']['ticket_id']}/decline", headers=token(host)).status_code == 200  # off the waiting list
    assert kinds(c, no) == ["declined"] and ask(c, eid, no).status_code == 403
    assert c.post(f"/api/events/{eid}/guests/{g['pr5a']['ticket_id']}/remove", headers=token(host)).status_code == 200
    assert kinds(c, a) == ["removed"]  # (let straight in when asking: the answer was on screen, no notification)
    assert by_handle(c, host, eid)["pr5w"]["status"] == "going"  # the freed spot went to the waiting list
    # the host can also let someone in straight from the waiting list
    plan = event(pg, host, kind="guestlist", qty=1)
    ask(c, plan, a), c.post(f"/api/events/{plan}/guests/{guests(c, host, plan)[0]['ticket_id']}/accept", headers=token(host))
    ask(c, plan, w)
    tw = by_handle(c, host, plan)["pr5w"]
    assert tw["status"] == "waitlist"
    c.delete(f"/api/events/{plan}/ticket", headers=token(a))  # without auto-approve: w becomes a request
    assert c.post(f"/api/events/{plan}/guests/{tw['ticket_id']}/accept", headers=token(host)).status_code == 200


def test_nobody_reads_another_persons_notifications(api):
    c, pg = api
    host, fan, other = person(pg, "planner6"), person(pg, "pr6fan"), person(pg, "pr6other")
    eid = event(pg, host, kind="guestlist", qty=3)
    ask(c, eid, fan)
    c.post(f"/api/events/{eid}/guests/{guests(c, host, eid)[0]['ticket_id']}/accept", headers=token(host))
    mine = c.get("/api/me/notifications", headers=token(fan)).json()
    assert mine["unread"] == 1 and mine["notifications"][0]["event_title"] == "Clay and Chai Night"
    their_id = mine["notifications"][0]["id"]
    assert c.get("/api/me/notifications", headers=token(other)).json() == {"unread": 0, "notifications": []}
    assert c.get("/api/me/notifications").status_code == 401
    # marking someone else's as read does nothing to theirs
    assert c.post("/api/me/notifications/read", json={"ids": [their_id]}, headers=token(other)).json() == {"unread": 0}
    assert c.get("/api/me/notifications", headers=token(fan)).json()["unread"] == 1
    assert c.post("/api/me/notifications/read", headers=token(fan)).json() == {"unread": 0}
    # the website (straight to Supabase) can read only its own, and can't write at all
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, other)
        assert conn.execute("select count(*) from public.notifications").fetchone()[0] == 0
        as_person(conn, fan)
        assert conn.execute("select count(*) from public.notifications").fetchone()[0] == 1
        for sql in ("update public.notifications set read_at = null",
                    "delete from public.notifications",
                    f"insert into public.notifications (user_id, kind, body) values ('{fan}', 'accepted', 'fake')"):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(sql)
        # nor can a host switch on auto-approve for someone else's plan straight through Supabase
        as_person(conn, other)
        assert conn.execute("update public.events set auto_approve = true where id = %s", (eid,)).rowcount == 0


def test_older_notifications_come_a_page_at_a_time(api):
    c, pg = api
    me, other = person(pg, "pager1"), person(pg, "pager2")
    with psycopg.connect(pg, autocommit=True) as conn:
        for who, n in ((me, 5), (other, 2)):
            for i in range(n):
                conn.execute("insert into public.notifications (user_id, kind, body) values (%s, 'accepted', %s)", (who, f"note {i}"))
    read = lambda q: c.get(f"/api/me/notifications{q}", headers=token(me)).json()  # noqa: E731
    first = read("?limit=2")
    assert [n["body"] for n in first["notifications"]] == ["note 4", "note 3"] and first["unread"] == 5
    second = read(f"?limit=2&before={first['notifications'][-1]['id']}")
    assert [n["body"] for n in second["notifications"]] == ["note 2", "note 1"] and second["unread"] == 5
    last = read(f"?limit=2&before={second['notifications'][-1]['id']}")
    assert [n["body"] for n in last["notifications"]] == ["note 0"]  # never anyone else's
    assert c.get("/api/me/notifications?before=0", headers=token(me)).status_code == 422
    assert c.get(f"/api/me/notifications?before={2**63}", headers=token(me)).status_code == 422  # too big for the database


def test_a_join_request_note_says_who_asked(api):
    """The bell shows the asker's picture: a requested note carries their handle and photo; a note nobody did (accepted,
    which the planner's own click caused) carries none, so the website falls back to its little emoji tile."""
    c, pg = api
    host, fan = person(pg, "planner9"), person(pg, "pr9fan")
    photo = f"https://x.supabase.co/storage/v1/object/public/images/{fan}/profile/me.jpg"  # avatars live on our own storage
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set avatar_url = %s where id = %s", (photo, fan))
    eid = event(pg, host, kind="guestlist", qty=3)
    ask(c, eid, fan)
    note = c.get("/api/me/notifications", headers=token(host)).json()["notifications"][0]
    assert note["kind"] == "requested"
    assert note["actor_handle"] == "pr9fan" and note["actor_avatar"] == photo
    c.post(f"/api/events/{eid}/guests/{guests(c, host, eid)[0]['ticket_id']}/accept", headers=token(host))
    note = c.get("/api/me/notifications", headers=token(fan)).json()["notifications"][0]
    assert note["kind"] == "accepted" and note["actor_handle"] is None and note["actor_avatar"] is None
    # a note about an event also carries the event's first photo, so the bell can show the event
    assert note["event_photo"] is None  # this event has no photos yet
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("""update public.events set data = data || '{"images": ["https://x.co/cover.jpg", "https://x.co/second.jpg"]}'::jsonb where id = %s""", (eid,))
    note = c.get("/api/me/notifications", headers=token(fan)).json()["notifications"][0]
    assert note["event_photo"] == "https://x.co/cover.jpg"


def test_ask_cancel_ask_cannot_flood_the_planners_bell(api):
    """Looping "I'm in" and "give back" on a plan used to add a bell note every round, without limit."""
    c, pg = api
    host, fan = person(pg, "planner10"), person(pg, "pr10fan")
    eid = event(pg, host, kind="guestlist", qty=3)
    for _ in range(5):
        ask(c, eid, fan)
        c.delete(f"/api/events/{eid}/ticket", headers=token(fan))
    ask(c, eid, fan)
    assert kinds(c, host) == ["requested"]  # one note, not eleven

def test_a_finished_plans_guest_list_is_only_a_record(api):
    c, pg = api
    host, going, waiting = (person(pg, n) for n in ("planner11", "pr11a", "pr11b"))
    eid = event(pg, host, kind="guestlist", qty=3)
    ask(c, eid, going), ask(c, eid, waiting)
    ids = by_handle(c, host, eid)
    base = f"/api/events/{eid}/guests"
    c.post(f"{base}/{ids['pr11a']['ticket_id']}/accept", headers=token(host))
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set starts_on = current_date - 5, ends_on = current_date - 5 where id = %s", (eid,))
    for who, action in (("pr11b", "accept"), ("pr11b", "decline"), ("pr11a", "remove"), ("pr11a", "check-in")):
        assert c.post(f"{base}/{ids[who]['ticket_id']}/{action}", headers=token(host)).status_code == 409, action
    assert c.delete(f"{base}/{ids['pr11a']['ticket_id']}/check-in", headers=token(host)).status_code == 409
    assert c.put(f"/api/events/{eid}/auto-approve", json={"on": True}, headers=token(host)).status_code == 409
    for who in (going, waiting):  # guests can't quietly drop off the record either
        assert c.delete(f"/api/events/{eid}/ticket", headers=token(who)).status_code == 409
    after = by_handle(c, host, eid)
    assert (after["pr11a"]["status"], after["pr11b"]["status"]) == ("going", "requested")


def test_a_plans_guest_gets_no_door_code(api):
    """A Sponty plan's door is name-only: the event page must not hand its guests a QR ticket."""
    c, pg = api
    host, fan = person(pg, "planner12"), person(pg, "pr12fan")
    eid = event(pg, host, kind="guestlist", qty=3)
    ask(c, eid, fan)
    c.post(f"/api/events/{eid}/guests/{guests(c, host, eid)[0]['ticket_id']}/accept", headers=token(host))
    me = c.get(f"/api/events/{eid}/rsvp", headers=token(fan)).json()["me"]
    assert me["ticket"] == "going" and me["code"] is None


def test_auto_approve_lets_many_in_at_once(api):
    c, pg = api
    host = person(pg, "planner_many")
    people = [person(pg, f"pr9_{i}") for i in range(6)]
    eid = event(pg, host, kind="guestlist", qty=4)
    for p in people:
        ask(c, eid, p)
    c.put(f"/api/events/{eid}/auto-approve", json={"on": True}, headers=token(host))
    g = by_handle(c, host, eid)
    assert [g[f"pr9_{i}"]["status"] for i in range(6)] == ["going"] * 4 + ["waitlist"] * 2  # oldest first
    assert all(g[f"pr9_{i}"]["decided_at"] for i in range(4))
    assert [kinds(c, p) for p in people] == [["accepted"]] * 4 + [["waitlisted"]] * 2
    chats = [c.get("/api/me/tickets", headers=token(p)).json()[0]["chat_id"] for p in people]
    assert len(set(chats[:4])) == 1 and chats[0] and chats[4:] == [None, None]
    assert c.get(f"/api/chats/{chats[0]}", headers=token(host)).json()["members"] == 5
