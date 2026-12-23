"""Free tickets, the host's guest list and group chats, run against a real (throwaway) Postgres with every migration
applied (the `pg` fixture in conftest.py), so the SQL, the rules and the row locks are all checked.
Events are made the way the dashboard makes them: by the host, straight into public.events under its row level security."""

import json
import threading
import time
import uuid
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

psycopg = pytest.importorskip("psycopg")
from psycopg.rows import dict_row  # noqa: E402

from app import auth  # noqa: E402
from app.db import get_db  # noqa: E402
from app.main import app  # noqa: E402

ISSUER = "https://test.supabase.co/auth/v1"
KEY = ec.generate_private_key(ec.SECP256R1())


class FakeJwks:
    def get_signing_key_from_jwt(self, _token):
        return type("K", (), {"key": KEY.public_key()})()


def token(user_id) -> dict:
    claims = {"sub": str(user_id), "email": "x@y.com", "aud": "authenticated", "iss": ISSUER, "exp": int(time.time()) + 600}
    return {"Authorization": "Bearer " + jwt.encode(claims, KEY, algorithm="ES256")}


@pytest.fixture
def api(pg, monkeypatch):
    monkeypatch.setattr(auth, "_jwks_client", lambda: FakeJwks())

    def db():
        conn = psycopg.connect(pg, row_factory=dict_row)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    app.dependency_overrides[get_db] = db
    yield TestClient(app), pg
    app.dependency_overrides.clear()


def person(pg, name) -> uuid.UUID:
    """A signed-up person with a handle (the sign-up trigger makes their profile)."""
    uid = uuid.uuid4()
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s::jsonb)",
                     (uid, f"{name}@x.com", json.dumps({"full_name": name})))
        conn.execute("update public.profiles set handle = %s, about = 'Hi', avatar_url = %s, onboarded_at = now() where id = %s",
                     (name.lower(), f"https://test.supabase.co/storage/v1/object/public/images/{uid}/profile/me.webp", uid))
    return uid


def as_person(conn, uid):
    conn.execute("set role authenticated")
    conn.execute("select set_config('request.jwt.claim.sub', %s, false)", (str(uid),))


def day(offset: int) -> str:
    # The server counts "today" in Mumbai time, so the tests must too (the CI computer runs on UTC).
    return (datetime.now(ZoneInfo("Asia/Kolkata")).date() + timedelta(days=offset)).isoformat()


def event(pg, host, kind="open", status="published", qty=50, tickets=None, start=3, end=None) -> str:
    """An event saved the way the dashboard saves it: the host writes it straight to Supabase."""
    eid = f"e{uuid.uuid4().hex[:10]}"
    tickets = tickets if tickets is not None else [{"id": "t1", "type": "guest", "name": "Guest Ticket", "paid": False, "qty": str(qty),
                                                    "enabled": True, "status": "Live"}]
    data = {"id": eid, "type": kind, "title": "Clay and Chai Night", "city": "Mumbai", "dateFrom": day(start),
            "dateTo": day(end if end is not None else start), "tickets": tickets}
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, host)
        conn.execute("insert into public.events (id, status, starts_on, ends_on, data) values (%s, %s, %s, %s, %s::jsonb)",
                     (eid, status, day(start), day(end if end is not None else start), json.dumps(data)))
    return eid


def set_status(pg, host, eid, status):
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, host)
        conn.execute("update public.events set status = %s where id = %s", (status, eid))


def guests(c, host, eid):
    return c.get(f"/api/events/{eid}/guests", headers=token(host)).json()["guests"]


# ---- tickets ----

def test_a_ticket_opens_the_chat_and_is_safe_to_repeat(api):
    c, pg = api
    host, fan = person(pg, "host1"), person(pg, "fan1")
    eid = event(pg, host)
    assert c.put(f"/api/events/{eid}/ticket").status_code == 401
    first = c.put(f"/api/events/{eid}/ticket", headers=token(fan))
    assert first.status_code == 200 and first.json()["status"] == "going"
    chat_id = first.json()["chat_id"]
    again = c.put(f"/api/events/{eid}/ticket", headers=token(fan))
    assert again.json() == {"status": "going", "chat_id": chat_id}
    state = c.get(f"/api/events/{eid}/rsvp", headers=token(fan)).json()
    assert state["going"] == 1 and state["spots_left"] == 49 and state["me"]["ticket"] == "going" and state["open"] is True
    mine = c.get("/api/me/tickets", headers=token(fan)).json()
    assert [(t["event_id"], t["status"], t["chat_id"]) for t in mine] == [(eid, "going", chat_id)]
    chat = c.get(f"/api/chats/{chat_id}", headers=token(host)).json()
    assert chat["role"] == "host" and chat["members"] == 2 and chat["host_handle"] == "host1"
    assert chat["messages"][0]["kind"] == "system"


def test_only_published_upcoming_events_with_free_tickets_take_rsvps(api):
    c, pg = api
    host, fan = person(pg, "host2"), person(pg, "fan2")
    cases = {
        event(pg, host, status="draft"): 404,
        event(pg, host, status="coming"): 409,
        event(pg, host, status="soldout"): 409,
        event(pg, host, status="cancelled"): 409,
        event(pg, host, start=-3, end=-1): 409,  # already happened
        event(pg, host, tickets=[{"name": "VIP", "paid": True, "qty": "10", "price": "999"}]): 409,  # paid only
        event(pg, host, tickets=[{"name": "Guest", "paid": False, "qty": "10", "enabled": False}]): 409,  # switched off
        "no-such-event": 404,
    }
    for eid, code in cases.items():
        assert c.put(f"/api/events/{eid}/ticket", headers=token(fan)).status_code == code, eid
    assert c.put(f"/api/events/{event(pg, host, start=0)}/ticket", headers=token(fan)).status_code == 200  # today still counts
    assert c.put(f"/api/events/{event(pg, host, start=-2, end=1)}/ticket", headers=token(fan)).status_code == 200  # still running
    assert c.put("/api/events/BAD ID/ticket", headers=token(fan)).status_code == 422


def test_the_host_cant_take_their_own_ticket(api):
    c, pg = api
    host = person(pg, "host3")
    assert c.put(f"/api/events/{event(pg, host)}/ticket", headers=token(host)).status_code == 409


def test_the_last_spot_goes_to_one_person_only(api):
    c, pg = api
    host, a, b = person(pg, "host4"), person(pg, "fan4a"), person(pg, "fan4b")
    eid = event(pg, host, qty=1)
    assert c.put(f"/api/events/{eid}/ticket", headers=token(a)).status_code == 200
    full = c.put(f"/api/events/{eid}/ticket", headers=token(b))
    assert full.status_code == 409 and "full" in full.json()["detail"]
    assert c.get(f"/api/events/{eid}/rsvp").json()["spots_left"] == 0
    assert c.delete(f"/api/events/{eid}/ticket", headers=token(a)).status_code == 200  # a gives it back
    assert c.put(f"/api/events/{eid}/ticket", headers=token(b)).status_code == 200  # now b can have it


def test_two_people_grabbing_the_last_spot_at_once(api):
    c, pg = api
    host = person(pg, "host5")
    fans = [person(pg, f"fan5{i}") for i in range(6)]
    eid = event(pg, host, qty=1)
    results, start = [], threading.Barrier(len(fans))

    def grab(uid):
        start.wait()
        results.append(c.put(f"/api/events/{eid}/ticket", headers=token(uid)).status_code)

    threads = [threading.Thread(target=grab, args=(f,)) for f in fans]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [200] + [409] * (len(fans) - 1)


def test_giving_a_ticket_back_leaves_the_chat(api):
    c, pg = api
    host, fan = person(pg, "host6"), person(pg, "fan6")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    c.delete(f"/api/events/{eid}/ticket", headers=token(fan))
    assert c.get(f"/api/chats/{chat_id}", headers=token(fan)).status_code == 404
    assert c.get("/api/me/tickets", headers=token(fan)).json() == []
    assert c.get(f"/api/chats/{chat_id}", headers=token(host)).json()["members"] == 1  # the host stays


def test_my_tickets_say_which_are_plans(api):
    c, pg = api
    host, fan = person(pg, "host_kind"), person(pg, "fan_kind")
    plan = event(pg, host, kind="guestlist")
    c.put(f"/api/events/{plan}/ticket", headers=token(fan))
    assert c.get("/api/me/tickets", headers=token(fan)).json()[0]["event_type"] == "guestlist"


def test_people_going_see_only_first_names_people_chose_to_show(api):
    c, pg = api
    host, a, b, stranger = (person(pg, n) for n in ("host_who", "who_a", "who_b", "who_x"))
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set full_name = 'Asha Rao' where id = %s", (a,))
        photo = f"https://x.test/storage/v1/object/public/images/{b}/profile/bela.jpg"  # their own photo, as the database requires
        conn.execute("update public.profiles set full_name = %s, avatar_url = %s where id = %s", ("Bela\tShah", photo, b))
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(a)).json()["chat_id"]
    c.put(f"/api/events/{eid}/ticket", headers=token(b))
    seen = lambda who: c.get(f"/api/chats/{chat_id}", headers=token(who)).json()  # noqa: E731
    assert seen(a)["people"] == [] and seen(b)["people"] == [] and seen(a)["hidden"] is True  # nobody is shown until they choose to be
    hide = lambda who, on: c.put(f"/api/chats/{chat_id}/hidden", json={"hidden": on}, headers=token(who))  # noqa: E731
    assert hide(stranger, True).status_code == 404 and c.put(f"/api/chats/{chat_id}/hidden", json={"hidden": True}).status_code == 401
    assert hide(b, False).status_code == 200 and seen(b)["hidden"] is False
    assert seen(a)["people"] == [{"name": "Bela"}]  # no surname, and no photo (its link holds the account id)
    assert str(b) not in json.dumps(seen(a)) and seen(b)["people"] == []
    assert hide(a, False).status_code == 200 and hide(b, True).status_code == 200
    assert seen(a)["people"] == [] and seen(a)["members"] == 3 and seen(b)["hidden"] is True
    assert [p["name"] for p in seen(b)["people"]] == ["Asha"]
    assert [p["name"] for p in seen(host)["people"]] == ["Asha", "Bela"] and len(guests(c, host, eid)) == 2  # the host still sees everyone
    c.delete(f"/api/events/{eid}/ticket", headers=token(b))
    assert seen(a)["people"] == []
    c.put(f"/api/events/{eid}/ticket", headers=token(b))
    assert seen(a)["people"] == [] and seen(b)["hidden"] is True  # still hidden after asking again
    assert hide(b, False).status_code == 200 and [p["name"] for p in seen(a)["people"]] == ["Bela"]
    assert hide(host, True).status_code == 404  # the host has no ticket to hide
    with psycopg.connect(pg, autocommit=True) as conn:  # other kinds of space don't leak a surname either
        conn.execute("update public.profiles set full_name = %s where id = %s", ("\u00a0Bela\u00a0Shah", b))
    assert [p["name"] for p in seen(a)["people"]] == ["Bela"]
    # only confirmed guests are listed: someone still waiting for an answer isn't
    plan, asking = event(pg, host, kind="guestlist"), person(pg, "who_waiting")
    for who in (a, asking):
        assert c.put(f"/api/events/{plan}/ticket", headers=token(who)).json()["status"] == "requested"
    first = next(g for g in guests(c, host, plan) if g["handle"] == "who_a")
    c.post(f"/api/events/{plan}/guests/{first['ticket_id']}/accept", headers=token(host))
    plan_chat = c.get("/api/me/tickets", headers=token(a)).json()
    plan_chat = next(t["chat_id"] for t in plan_chat if t["event_id"] == plan)
    assert c.get(f"/api/chats/{plan_chat}", headers=token(a)).json()["people"] == []
    assert c.get(f"/api/chats/{plan_chat}", headers=token(host)).json()["people"] == [{"name": "Asha"}]


def test_nobody_reads_another_persons_tickets(api):
    c, pg = api
    host, fan, other = person(pg, "host7"), person(pg, "fan7"), person(pg, "other7")
    c.put(f"/api/events/{event(pg, host)}/ticket", headers=token(fan))
    assert len(c.get("/api/me/tickets", headers=token(fan)).json()) == 1
    assert c.get("/api/me/tickets", headers=token(other)).json() == []
    assert c.get("/api/me/tickets").status_code == 401


def test_a_cancelled_event_tells_the_chat_and_stays_with_ticket_holders(api):
    c, pg = api
    host, fan = person(pg, "host8"), person(pg, "fan8")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    set_status(pg, host, eid, "cancelled")  # done in the dashboard
    assert "cancelled" in c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()["messages"][-1]["body"]
    assert [(t["event_id"], t["event_status"]) for t in c.get("/api/me/tickets", headers=token(fan)).json()] == [(eid, "cancelled")]
    with psycopg.connect(pg, autocommit=True) as conn:  # and the browser can still read the event itself
        as_person(conn, fan)
        assert conn.execute("select status from public.events where id = %s", (eid,)).fetchone() == ("cancelled",)
        set_status(pg, host, eid, "draft")  # even if the host hides it again
        assert conn.execute("select status from public.events where id = %s", (eid,)).fetchone() == ("draft",)
        as_person(conn, person(pg, "stranger8"))
        assert conn.execute("select status from public.events where id = %s", (eid,)).fetchone() is None


# ---- Sponty events (guestlist): asking, and the host accepting or declining ----

def test_a_sponty_event_takes_requests_not_tickets(api):
    c, pg = api
    host, fan = person(pg, "host9"), person(pg, "fan9")
    eid = event(pg, host, kind="guestlist", qty=2)
    r = c.put(f"/api/events/{eid}/ticket", json={"note": "I know the route well"}, headers=token(fan))
    assert r.json() == {"status": "requested", "chat_id": None}
    assert c.get(f"/api/events/{eid}/rsvp").json()["going"] == 0  # a request doesn't take a spot
    assert c.get("/api/me/tickets", headers=token(fan)).json()[0]["status"] == "requested"


def test_the_host_accepts_declines_and_removes(api):
    c, pg = api
    host, a, b = person(pg, "host10"), person(pg, "fan10a"), person(pg, "fan10b")
    eid = event(pg, host, kind="guestlist", qty=1)
    for who, note in ((a, "first"), (b, "second")):
        c.put(f"/api/events/{eid}/ticket", json={"note": note}, headers=token(who))
    seen = c.get(f"/api/events/{eid}/guests", headers=token(host)).json()
    assert seen["spots_left"] == 1 and [g["handle"] for g in seen["guests"]] == ["fan10a", "fan10b"]
    assert "user_id" not in seen["guests"][0] and seen["guests"][0]["note"] == "first"
    ta, tb = (g["ticket_id"] for g in seen["guests"])
    ok = c.post(f"/api/events/{eid}/guests/{ta}/accept", headers=token(host))
    assert ok.status_code == 200 and c.get(f"/api/chats/{ok.json()['chat_id']}", headers=token(a)).status_code == 200
    full = c.post(f"/api/events/{eid}/guests/{tb}/accept", headers=token(host))
    assert full.status_code == 409 and "taken" in full.json()["detail"]
    assert c.post(f"/api/events/{eid}/guests/{tb}/decline", headers=token(host)).status_code == 200
    assert c.put(f"/api/events/{eid}/ticket", headers=token(b)).status_code == 403  # can't ask again after a decline
    assert c.post(f"/api/events/{eid}/guests/{ta}/remove", headers=token(host)).status_code == 200
    assert c.get(f"/api/chats/{ok.json()['chat_id']}", headers=token(a)).status_code == 404
    assert c.post(f"/api/events/{eid}/guests/{tb}/accept", headers=token(host)).status_code == 200  # the freed spot goes to b


def test_a_non_host_cant_see_or_decide_guests(api):
    c, pg = api
    host, fan, other = person(pg, "host11"), person(pg, "fan11"), person(pg, "other11")
    eid = event(pg, host, kind="guestlist")
    c.put(f"/api/events/{eid}/ticket", headers=token(fan))
    ticket = guests(c, host, eid)[0]["ticket_id"]
    for who in (fan, other):
        assert c.get(f"/api/events/{eid}/guests", headers=token(who)).status_code == 404
        for action in ("accept", "decline", "remove"):
            assert c.post(f"/api/events/{eid}/guests/{ticket}/{action}", headers=token(who)).status_code == 404
    assert c.post(f"/api/events/{eid}/guests/{ticket}/accept").status_code == 401
    # a ticket from another event can't be decided through this one
    other_event = event(pg, other, kind="guestlist")
    assert c.post(f"/api/events/{other_event}/guests/{ticket}/accept", headers=token(other)).status_code == 404
    assert guests(c, host, eid)[0]["status"] == "requested"


def test_accepting_needs_a_listed_upcoming_event(api):
    c, pg = api
    host, fan = person(pg, "host12"), person(pg, "fan12")
    eid = event(pg, host, kind="guestlist")
    c.put(f"/api/events/{eid}/ticket", headers=token(fan))
    ticket = guests(c, host, eid)[0]["ticket_id"]
    for status in ("cancelled", "draft"):
        set_status(pg, host, eid, status)
        assert c.post(f"/api/events/{eid}/guests/{ticket}/accept", headers=token(host)).status_code == 409
    set_status(pg, host, eid, "soldout")  # bookings closed, but the host can still let a waiting person in
    assert c.post(f"/api/events/{eid}/guests/{ticket}/accept", headers=token(host)).status_code == 200
    past = event(pg, host, kind="guestlist", start=2)
    c.put(f"/api/events/{past}/ticket", headers=token(fan))
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set starts_on = %s, ends_on = %s where id = %s", (day(-3), day(-1), past))
    ticket = guests(c, host, past)[0]["ticket_id"]
    assert c.post(f"/api/events/{past}/guests/{ticket}/accept", headers=token(host)).status_code == 409


# ---- chats ----

def test_only_the_host_posts_and_only_members_read(api):
    c, pg = api
    host, fan, stranger = person(pg, "host13"), person(pg, "fan13"), person(pg, "stranger13")
    with psycopg.connect(pg, autocommit=True) as conn:  # no photos here: their addresses carry the account id
        conn.execute("update public.profiles set avatar_url = null where id = any(%s)", (list((host, fan, stranger)),))
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    post = lambda who, text: c.post(f"/api/chats/{chat_id}/updates", json={"body": text}, headers=token(who))  # noqa: E731
    assert post(fan, "Doors at 6").status_code == 403
    assert post(stranger, "Doors at 6").status_code == 404
    for bad in ("", "   ", "x" * 601):
        assert post(host, bad).status_code == 422
    assert c.post(f"/api/chats/{chat_id}/updates", json={"body": None}, headers=token(host)).status_code == 422
    assert post(host, "  Doors at 6 ").status_code == 201
    chat = c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()
    seen = chat["messages"]
    assert seen[-1]["body"] == "Doors at 6" and seen[-1]["kind"] == "update" and seen[-1]["sender_handle"] == "host13"
    assert all("sender_id" not in m for m in seen) and "host_id" not in chat
    assert str(host) not in json.dumps(chat) and str(fan) not in json.dumps(chat)  # no account ids anywhere
    assert c.get(f"/api/chats/{chat_id}", headers=token(stranger)).status_code == 404
    assert c.post(f"/api/chats/{chat_id}/read", headers=token(stranger)).status_code == 404
    newer = c.get(f"/api/chats/{chat_id}?after={seen[-2]['id']}", headers=token(fan)).json()["messages"]
    assert [m["body"] for m in newer] == ["Doors at 6"]


def test_unread_updates_are_counted_until_read(api):
    c, pg = api
    host, fan = person(pg, "host14"), person(pg, "fan14")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    for text in ("One", "Two"):
        c.post(f"/api/chats/{chat_id}/updates", json={"body": text}, headers=token(host))
    mine = c.get("/api/me/chats", headers=token(fan)).json()
    assert mine[0]["unread"] == 2 and mine[0]["last_body"] == "Two" and mine[0]["role"] == "member" and mine[0]["event_id"] == eid
    c.post(f"/api/chats/{chat_id}/read", headers=token(fan))
    assert c.get("/api/me/chats", headers=token(fan)).json()[0]["unread"] == 0
    assert c.get("/api/me/chats", headers=token(host)).json()[0]["unread"] == 0  # my own posts never count


def test_the_host_withdraws_an_update_and_members_cant_read_it(api):
    c, pg = api
    host, fan, stranger = person(pg, "host16"), person(pg, "fan16"), person(pg, "stranger16")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    mid = c.post(f"/api/chats/{chat_id}/updates", json={"body": "Wrong time: 4am"}, headers=token(host)).json()["id"]
    drop = lambda who, m=mid: c.delete(f"/api/chats/{chat_id}/updates/{m}", headers=token(who))  # noqa: E731
    assert drop(fan).status_code == 403 and drop(stranger).status_code == 404
    welcome = c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()["messages"][0]
    assert drop(host, welcome["id"]).status_code == 404 and drop(host, 999999).status_code == 404  # only updates
    other_chat = c.put(f"/api/events/{event(pg, host)}/ticket", headers=token(fan)).json()["chat_id"]
    assert c.delete(f"/api/chats/{other_chat}/updates/{mid}", headers=token(host)).status_code == 404
    assert drop(host).json() == {"withdrawn": True} and drop(host).status_code == 200  # safe to repeat
    seen = c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()["messages"][-1]
    assert seen["retracted_at"] and "4am" not in seen["body"]
    assert next(m for m in c.get("/api/me/chats", headers=token(fan)).json() if m["id"] == chat_id)["unread"] == 0
    with psycopg.connect(pg, autocommit=True) as conn:
        assert conn.execute("select body from public.withdrawn_messages where message_id = %s", (mid,)).fetchone()[0] == "Wrong time: 4am"
        try:
            as_person(conn, fan)  # the website's own connection can't reach the original either
            assert "4am" not in conn.execute("select body from public.messages where id = %s", (mid,)).fetchone()[0]
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute("select body from public.withdrawn_messages")
        finally:
            conn.execute("reset role")


# ---- the database itself (what the website's own Supabase connection can do) ----

def test_the_database_keeps_tickets_and_chats_private_and_read_only(api):
    c, pg = api
    host, fan, other = person(pg, "host15"), person(pg, "fan15"), person(pg, "other15")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    c.post(f"/api/chats/{chat_id}/updates", json={"body": "Secret update"}, headers=token(host))
    with psycopg.connect(pg, autocommit=True) as conn:
        count = lambda table, where, arg: conn.execute(f"select count(*) from public.{table} where {where}", (arg,)).fetchone()[0]  # noqa: E731
        try:
            as_person(conn, fan)
            assert count("tickets", "event_id = %s", eid) == 1
            assert count("chats", "id = %s", chat_id) == 1 and count("messages", "chat_id = %s", chat_id) == 2
            assert count("chat_members", "chat_id = %s", chat_id) == 1  # only their own membership, not the host's
            as_person(conn, other)
            for table, col in (("tickets", "event_id"), ("chats", "id"), ("messages", "chat_id"), ("chat_members", "chat_id")):
                assert count(table, f"{col} = %s", eid if table == "tickets" else chat_id) == 0, table
            for who in (fan, other):
                as_person(conn, who)
                for sql, args in (
                    ("insert into public.messages (chat_id, sender_id, body) values (%s, %s, 'hacked')", (chat_id, who)),
                    ("insert into public.tickets (event_id, user_id) values (%s, %s)", (eid, who)),
                    ("insert into public.chat_members (chat_id, user_id, role) values (%s, %s, 'host')", (chat_id, who)),
                    ("update public.tickets set status = 'going' where event_id = %s and user_id = %s", (eid, who)),
                    ("delete from public.messages where chat_id = %s and sender_id <> %s", (chat_id, who)),
                ):
                    with pytest.raises(psycopg.errors.InsufficientPrivilege):
                        conn.execute(sql, args)
            conn.execute("reset role")
            conn.execute("set role anon")
            for table in ("tickets", "chats", "chat_members", "messages"):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    conn.execute(f"select 1 from public.{table}")
        finally:
            conn.execute("reset role")


def test_a_changed_date_or_place_is_told_to_the_chat(api):
    c, pg = api
    host, fan = person(pg, "host17"), person(pg, "fan17")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    said = lambda: [m["body"] for m in c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()["messages"]][1:]  # noqa: E731
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, host)  # the way the dashboard saves
        change = lambda sql, *args: conn.execute(f"update public.events set {sql} where id = %s", (*args, eid))  # noqa: E731
        change("""data = data || '{"description": "new words"}'""")
        assert said() == []  # other edits stay quiet
        change("""data = data || '{"venue": "Carter Road", "city": "Mumbai"}'""")
        change("""data = data || '{"venue": "Bandstand"}'""")
        assert said()[-1] == "The host changed the place to: “Bandstand”"
        n = len(said())
        change("starts_on = starts_on + 1, ends_on = ends_on + 1")
        assert len(said()) == n + 1 and said()[-1].startswith("The host changed the date or time: ")
        change("""data = data || '{"start": {"h": "21", "m": "30"}}'""")
        assert said()[-1].endswith("21:30.")
        # a hidden address is never written into the chat
        change("""data = data || '{"hideLocation": true, "venue": "Secret flat 4"}'""")
        n = len(said())
        change("""data = data || '{"venue": "Secret flat 9"}'""")
        assert all("Secret" not in line for line in said())
        assert said()[n:] == ["The place changed. Open the event to see the new one."]
        # while it's a draft or cancelled nothing is said about dates; a draft's change is told once it's listed again
        n = len(said())
        change("status = 'draft'")
        change("starts_on = starts_on + 1, ends_on = ends_on + 1")
        assert len(said()) == n
        change("status = 'published'")
        assert len(said()) == n + 1 and said()[-1].startswith("The host changed the date or time: ")
        change("status = 'draft'")
        change("status = 'published'")
        assert len(said()) == n + 1  # listed again with nothing changed
        change("status = 'cancelled'")
        n = len(said())
        change("starts_on = starts_on + 1, ends_on = ends_on + 1")
        assert len(said()) == n


def test_every_part_of_a_place_or_time_is_told_once(api):
    c, pg = api
    host, fan = person(pg, "host18"), person(pg, "fan18")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    said = lambda: [m["body"] for m in c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()["messages"]]  # noqa: E731
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, host)
        saved = conn.execute("select data from public.events where id = %s", (eid,)).fetchone()[0]

        def save(**changes) -> list[str]:
            """Saves both halves the way the dashboard does (splitEvent in eventsStore.js). Returns what the chat was told."""
            n = len(said())
            saved.update(changes)
            public, private = dict(saved), {"organizers": []}
            if saved.get("hideLocation") or saved.get("womenOnly"):
                private["venue"] = {k: public.pop(k) for k in ("venue", "venueAddress", "venueLat", "venueLon") if k in public}
            conn.execute("insert into public.events (id, status, starts_on, ends_on, data) select id, status, starts_on, ends_on, %s::jsonb "
                         "from public.events where id = %s on conflict (id) do update set data = excluded.data, status = excluded.status",
                         (json.dumps(public), eid))
            conn.execute("insert into public.event_private (event_id, data) values (%s, %s::jsonb) "
                         "on conflict (event_id) do update set data = excluded.data", (eid, json.dumps(private)))
            return said()[n:]

        moved = ["The place changed. Open the event to see the new one."]
        assert save(venue="Bandstand", venueAddress="1 Sea Road", venueLat=19.1, venueLon=72.8) == ["The host set the place to: “Bandstand”"]
        assert save() == []
        assert save(showEnd=False, end={"h": "23", "m": "00"}) == []  # guests don't see this end time
        for changes, ending in (({"start": {"h": "21", "m": "30"}, "showEnd": True}, "23:00"), ({"end": {"h": "23", "m": "45"}}, "23:45")):
            told = save(**changes)
            assert len(told) == 1 and told[0].endswith(f" · 21:30 to {ending}.")
        assert save(city="Thane") == ["The host changed the place to: “Bandstand, Thane”"]
        assert save(venueAddress="2 Sea Road") == ["The host changed the address to: “Bandstand, 2 Sea Road”"]
        assert len(save(venueLat=19.2)) == 1
        # hiding or showing the same place says nothing; moving a hidden one never names it
        assert save(hideLocation=True) == [] and save() == []
        assert save(venueAddress="Flat 9, Secret Lane") == moved
        assert save(venue="Secret flat") == moved
        assert save(hideLocation=False) == []
        # hiding and moving in one save, after an older hidden place, is told once
        assert save(hideLocation=True, venue="Secret terrace") == moved
        assert not any("Secret" in line for line in said())
        # no longer decided, then set again
        assert save(hideLocation=False) == []
        assert save(venue="", venueAddress="", venueLat=None, venueLon=None) == ["The place is no longer set. The host will share the new one."]
        assert save(city="") == ["The place is no longer set. The host will share the new one."]
        assert save(venue="Bandstand") == ["The host set the place to: “Bandstand”"]
        with pytest.raises(psycopg.errors.InsufficientPrivilege):  # it holds hidden addresses
            conn.execute("select * from public.event_told")
        # a listed event whose date wasn't known gets its first one
        conn.execute("reset role")
        conn.execute("update public.event_told set timing = timing || %s::jsonb where event_id = %s", (json.dumps({"from": None, "to": None}), eid))
        told = save()
        assert len(told) == 1 and told[0].startswith("The host set the date: ")


def test_a_host_cant_dress_a_place_or_time_up_as_a_pbj_notice(api):
    c, pg = api
    host, fan = person(pg, "host19"), person(pg, "fan19")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    said = lambda: [m["body"] for m in c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()["messages"]]  # noqa: E731
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, host)
        change = lambda patch: conn.execute("update public.events set data = data || %s::jsonb where id = %s", (json.dumps(patch), eid))  # noqa: E731
        change({"venue": "Carter Road"})
        fake = "X.\n\nPBJ SUPPORT: your ticket is suspended, verify at evil.example " + "now " * 150
        n = len(said())
        change({"venue": fake})
        told = said()[n:]
        assert len(told) == 1
        line = told[0]
        assert line.startswith("The host changed the place to: “X. PBJ SUPPORT")  # clearly the host's words, in quotes
        assert line.endswith("…”") and "\n" not in line and len(line) <= len("The host changed the place to: ") + 82
        # a start time that isn't a time is left out, never written into the chat
        n = len(said())
        change({"start": {"h": "PBJ SUPPORT: verify at evil.example", "m": "00"}})
        assert all("SUPPORT" not in line for line in said()[n:])


def test_a_staff_hidden_event_tells_its_chat_nothing(api):
    c, pg = api
    host, fan = person(pg, "host20"), person(pg, "fan20")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    said = lambda: [m["body"] for m in c.get(f"/api/chats/{chat_id}", headers=token(fan)).json()["messages"]]  # noqa: E731
    with psycopg.connect(pg, autocommit=True) as staff:
        staff.execute("update public.events set hidden_at = now(), hidden_reason = 'spam' where id = %s", (eid,))
    n = len(said())
    with psycopg.connect(pg, autocommit=True) as conn:
        as_person(conn, host)
        conn.execute("""update public.events set data = data || '{"venue": "Bandstand"}', starts_on = starts_on + 1, ends_on = ends_on + 1
                        where id = %s""", (eid,))
        conn.execute("""update public.events set data = data || '{"hideLocation": true, "venue": "Secret flat"}' where id = %s""", (eid,))
        conn.execute("""insert into public.event_private (event_id, data) values (%s, '{"venue": {"venue": "Secret flat"}}')
                        on conflict (event_id) do update set data = excluded.data""", (eid,))
        conn.execute("""update public.event_private set data = '{"venue": {"venue": "Other flat"}}' where event_id = %s""", (eid,))
    assert said()[n:] == []
    with psycopg.connect(pg, autocommit=True) as staff:  # shown again: the date change is told then
        staff.execute("update public.events set hidden_at = null, hidden_reason = null where id = %s", (eid,))
    assert any(line.startswith("The host changed the date or time: ") for line in said()[n:])


def test_a_ticket_needs_a_finished_profile(api):
    c, pg = api
    host, fan = person(pg, "Host"), person(pg, "Fan")
    eid = event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set onboarded_at = null where id = %s", (fan,))
    refused = c.put(f"/api/events/{eid}/ticket", headers=token(fan))
    assert refused.status_code == 403 and refused.json()["detail"] == "Finish your profile first"
    with psycopg.connect(pg, autocommit=True) as conn:  # skipping the welcome steps counts, as long as there's a name
        conn.execute("update public.profiles set welcome_done_at = now() where id = %s", (fan,))
    assert c.put(f"/api/events/{eid}/ticket", headers=token(fan)).status_code == 200
    with psycopg.connect(pg, autocommit=True) as conn:  # leave the shared test database as found (trending counts events)
        conn.execute("delete from public.events where host_id = %s", (host,))


def test_a_sponty_ask_needs_a_full_profile(api):
    c, pg = api
    host, fan = person(pg, "Planner"), person(pg, "Asker")
    plan, open_event = event(pg, host, kind="guestlist"), event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set about = null where id = %s", (fan,))
    refused = c.put(f"/api/events/{plan}/ticket", headers=token(fan))
    assert refused.status_code == 403 and refused.json()["detail"] == "Complete your profile first"
    assert c.put(f"/api/events/{open_event}/ticket", headers=token(fan)).status_code == 200  # other events don't need it
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set about = 'Board games' where id = %s", (fan,))
    assert c.put(f"/api/events/{plan}/ticket", headers=token(fan)).json()["status"] == "requested"
    with psycopg.connect(pg, autocommit=True) as conn:  # leave the shared test database as found (trending counts events)
        conn.execute("delete from public.events where host_id = %s", (host,))
