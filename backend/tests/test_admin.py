"""The back office (routes/admin.py), run against a real (throwaway) Postgres with every migration applied: only the back
office login gets in, and each staff action does what it says, also for what the website itself can then see."""

import base64
import json
import threading
import time
import uuid

import pytest

psycopg = pytest.importorskip("psycopg")

from app import admin_auth  # noqa: E402
from app.config import get_settings  # noqa: E402
from tests.test_events_chats import api, as_person, event, person, token  # noqa: E402,F401  (api is a fixture)

PASSWORD = "correct horse battery staple"


def login(user="drish@peanutbutterjelly.fun", password=PASSWORD) -> dict:
    return {"Authorization": "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()}


@pytest.fixture
def admin(api, monkeypatch):  # noqa: F811  (api is the fixture imported above)
    monkeypatch.setattr(get_settings(), "admin_password_hash", admin_auth.make_hash(PASSWORD))
    monkeypatch.setattr(admin_auth, "_fails", {})
    monkeypatch.setattr(admin_auth, "_ok", set())
    monkeypatch.setattr(admin_auth.time, "sleep", lambda _s: None)
    return api


def test_only_the_back_office_login_gets_in(admin):
    c, pg = admin
    member = person(pg, "admmember1")
    for headers in ({}, token(member), login(password="wrong"), login(user="admin")):  # a normal member's login isn't enough
        assert c.get("/api/admin/overview", headers=headers).status_code == 401
    assert c.post("/api/admin/login", headers=login()).json() == {"ok": True, "username": "drish@peanutbutterjelly.fun"}
    assert c.get("/api/admin/overview", headers=login()).json()["people"] >= 1


def test_wrong_guesses_are_refused_for_a_while(admin):
    c, _ = admin
    for _ in range(admin_auth.MAX_FAILS):
        assert c.post("/api/admin/login", headers=login(password="guess")).status_code == 401
    assert c.post("/api/admin/login", headers=login()).status_code == 429  # even the right password waits now


def test_guesses_sent_at_the_same_moment_still_count(admin, monkeypatch):
    c, _ = admin
    real = admin_auth.password_matches
    monkeypatch.setattr(admin_auth, "password_matches", lambda *a: time.sleep(0.3) or real(*a))  # each check takes a while
    codes = []
    threads = [threading.Thread(target=lambda: codes.append(c.post("/api/admin/login", headers=login(password="guess")).status_code))
               for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(codes) == [401] * admin_auth.MAX_FAILS + [429] * (8 - admin_auth.MAX_FAILS)


def test_the_password_itself_is_never_stored():
    stored = get_settings().admin_password_hash
    assert stored.startswith("scrypt$") and admin_auth.password_matches("not it", stored) is False
    fresh = admin_auth.make_hash("abc")
    assert admin_auth.password_matches("abc", fresh) and not admin_auth.password_matches("abd", fresh) and "abc" not in fresh


def test_hiding_an_event_takes_it_off_the_site_but_not_from_its_host(admin):
    c, pg = admin
    host, fan = person(pg, "admhost2"), person(pg, "admfan2")
    eid = event(pg, host)
    assert eid in [e["id"] for e in c.get("/api/admin/events?show=to_review", headers=login()).json()]
    assert c.post(f"/api/admin/events/{eid}/hide", json={"reason": "Fake listing"}, headers=login()).json()["hidden_reason"] == "Fake listing"
    assert eid not in [e["id"] for e in c.get("/api/admin/events?show=to_review", headers=login()).json()]  # hiding counts as reviewed
    assert c.put(f"/api/events/{eid}/ticket", headers=token(fan)).status_code == 404  # no new tickets
    assert c.get(f"/api/events/{eid}/rsvp").status_code == 404
    assert c.get(f"/api/events/{eid}/rsvp", headers=token(host)).status_code == 200
    with psycopg.connect(pg, autocommit=True) as conn:
        try:
            conn.execute("set role anon")
            assert conn.execute("select count(*) from public.events where id = %s", (eid,)).fetchone()[0] == 0  # gone from the Events page
            as_person(conn, host)
            assert conn.execute("select count(*) from public.events where id = %s", (eid,)).fetchone()[0] == 1  # the host still sees it
            # ...and can keep editing it, but can't un-hide it (or mark it reviewed) themselves
            conn.execute("update public.events set hidden_at = null, hidden_reason = null, reviewed_at = null, data = data || '{\"title\": \"New\"}' where id = %s", (eid,))
            conn.execute("insert into public.events (id, status, hidden_at, reviewed_at) values (%s, 'published', null, now())", (eid + "b",))
            assert conn.execute("delete from public.events where id = %s", (eid,)).rowcount == 0  # ...nor delete it to make it again
        finally:
            conn.execute("reset role")
        row = conn.execute("select hidden_at is not null, reviewed_at is not null, data->>'title' from public.events where id = %s", (eid,)).fetchone()
        assert row == (True, False, "New")  # still hidden; the edit sends it back to staff for another look
        assert conn.execute("select reviewed_at from public.events where id = %s", (eid + "b",)).fetchone()[0] is None
    assert c.post(f"/api/admin/events/{eid}/unhide", headers=login()).json()["hidden_at"] is None
    assert c.get(f"/api/events/{eid}/rsvp").status_code == 200


def test_deleting_an_event_needs_the_typed_word(admin):
    c, pg = admin
    eid = event(pg, person(pg, "admhost3"))
    assert c.delete(f"/api/admin/events/{eid}", headers=login()).status_code == 400
    assert c.delete(f"/api/admin/events/{eid}?confirm=DELETE", headers=login()).status_code == 204
    assert c.get(f"/api/admin/events/{eid}", headers=login()).status_code == 404


def test_staff_approve_hosts_give_badges_and_verify_people(admin):
    c, pg = admin
    uid = person(pg, "admasha4")
    found = c.get("/api/admin/people?q=admasha4", headers=login()).json()
    assert [p["id"] for p in found] == [str(uid)] and found[0]["email"] == "admasha4@x.com"
    out = c.patch(f"/api/admin/people/{uid}", json={"role": "host", "badge": "pro", "verified": True}, headers=login()).json()
    assert out["role"] == "host" and out["badge"] == "pro" and out["verified_at"]
    assert c.patch(f"/api/admin/people/{uid}", json={"badge": "admin"}, headers=login()).status_code == 422
    assert c.patch(f"/api/admin/people/{uid}", json={"verified": False}, headers=login()).json()["verified_at"] is None
    assert c.patch(f"/api/admin/people/{uuid.uuid4()}", json={"role": "host"}, headers=login()).status_code == 404


def test_reports_go_from_members_to_staff(admin):
    c, pg = admin
    reporter, host = person(pg, "admrep5"), person(pg, "admhost5")
    eid = event(pg, host)
    assert c.post("/api/reports", json={"target_kind": "event", "target_id": eid, "reason": "Spam"}).status_code == 401  # signed in only
    rid = c.post("/api/reports", json={"target_kind": "event", "target_id": eid, "reason": "Spam", "note": "Same post 5 times"},
                 headers=token(reporter)).json()["id"]
    open_ = c.get("/api/admin/reports", headers=login()).json()
    mine = next(r for r in open_ if r["id"] == rid)
    assert mine["target_label"] == "Clay and Chai Night" and mine["reporter_handle"] == "admrep5"
    assert c.patch(f"/api/admin/reports/{rid}", json={"status": "resolved"}, headers=login()).json()["resolved_at"]
    assert rid not in [r["id"] for r in c.get("/api/admin/reports", headers=login()).json()]


def test_picks_are_chosen_by_staff_and_read_by_everyone(admin):
    c, pg = admin
    eid = event(pg, person(pg, "admhost6"))
    pick = c.post("/api/admin/featured", json={"kind": "highlight", "title": "Clay night recap", "event_ids": [eid]}, headers=login()).json()
    hidden = c.post("/api/admin/featured", json={"kind": "list", "title": "Not yet", "live": False}, headers=login()).json()
    public = c.get("/api/featured").json()
    assert pick["id"] in [h["id"] for h in public["highlights"]] and hidden["id"] not in [x["id"] for x in public["lists"]]
    with psycopg.connect(pg, autocommit=True) as conn:  # the website can read the live ones but never write
        try:
            conn.execute("set role anon")
            ids = [str(r[0]) for r in conn.execute("select id from public.featured").fetchall()]
            assert pick["id"] in ids and hidden["id"] not in ids
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute("insert into public.featured (kind, title) values ('list', 'x')")
        finally:
            conn.execute("reset role")
    assert c.delete(f"/api/admin/featured/{pick['id']}", headers=login()).status_code == 204


def test_broadcasts_are_saved_and_chat_messages_can_be_removed(admin):
    c, pg = admin
    host, fan = person(pg, "admhost7"), person(pg, "admfan7")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(fan)).json()["chat_id"]
    c.post(f"/api/chats/{chat_id}/updates", json={"body": "Something nasty"}, headers=token(host))
    msgs = c.get(f"/api/admin/events/{eid}/messages", headers=login()).json()
    bad = next(m for m in msgs if m["body"] == "Something nasty")
    assert c.delete(f"/api/admin/messages/{bad['id']}", headers=login()).status_code == 204
    assert "Something nasty" not in json.dumps(c.get(f"/api/chats/{chat_id}", headers=token(fan)).json())
    sent = c.post("/api/admin/broadcasts", json={"title": "Welcome", "body": "PBJ is live in Mumbai"}, headers=login()).json()
    assert sent["audience"] == "everyone" and sent["id"] in [b["id"] for b in c.get("/api/admin/broadcasts", headers=login()).json()]


def test_pilot_calls_are_queued_followed_up_and_cancelled(admin):
    c, pg = admin
    first, second = person(pg, "caller1"), person(pg, "caller2")
    ask = lambda who, **body: c.patch("/api/me", json=body, headers=token(who))  # noqa: E731
    assert ask(first, wants_call=True, phone="+91 98200 00001", call_when="weekend").status_code == 200
    assert ask(second, wants_call=True, phone="+91 98200 00002").status_code == 200
    assert ask(second, call_when="midnight").status_code == 422
    queue = lambda show="open": [r for r in c.get(f"/api/admin/calls?show={show}", headers=login()).json() if r["handle"].startswith("caller")]  # noqa: E731
    assert [(r["handle"], r["status"], r["call_when"]) for r in queue()] == [("caller1", "new", "weekend"), ("caller2", "new", None)]
    assert c.get("/api/admin/overview", headers=login()).json()["calls_waiting"] >= 2
    uid = queue()[0]["id"]
    assert c.patch(f"/api/admin/calls/{uid}", json={"status": "contacted", "note": " Prefers Hindi "}, headers=login()).json() == {"status": "contacted", "note": "Prefers Hindi"}
    assert c.patch(f"/api/admin/calls/{uid}", json={}, headers=login()).status_code == 422
    assert c.patch(f"/api/admin/calls/{uid}", json={"status": "contacted"}, headers=token(first)).status_code == 401
    mine = c.get("/api/me", headers=token(first)).json()
    assert mine["call_status"] == "contacted" and "Hindi" not in json.dumps(mine)  # the note stays with the team
    with psycopg.connect(pg, autocommit=True) as conn:
        try:
            as_person(conn, first)
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute("select * from public.call_requests")
        finally:
            conn.execute("reset role")
    ask(first, wants_call=False)
    assert [r["handle"] for r in queue()] == ["caller2"]  # cancelled
    ask(first, wants_call=True)
    assert [(r["handle"], r["status"], r["note"]) for r in queue()] == [("caller2", "new", None), ("caller1", "new", "Prefers Hindi")]
    c.patch(f"/api/admin/calls/{uid}", json={"status": "done"}, headers=login())
    assert [r["handle"] for r in queue()] == ["caller2"] and [r["handle"] for r in queue("done")] == ["caller1"]


def test_staff_see_who_asked_for_pbj_select(admin):
    c, pg = admin
    asked, given = person(pg, "admselect1"), person(pg, "admselect2")
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set host_kind = 'PBJ Select Host' where id in (%s, %s)", (asked, given))
        conn.execute("update public.profiles set badge = 'exclusive' where id = %s", (given,))
    assert c.get("/api/admin/overview", headers=login()).json()["select_requests"] >= 1  # only the one still waiting counts; the granted one is no longer a request
    ids = [p["id"] for p in c.get("/api/admin/people?show=select&q=admselect", headers=login()).json()]
    assert ids == [str(asked), str(given)]  # still waiting comes first


def test_staff_can_find_forms_that_ask_for_a_call(admin):
    client, pg = admin
    with psycopg.connect(pg, autocommit=True) as db:
        for name, answer in (("Calls", "Phone call: +91 90000 00000"), ("Meets", "Online meeting: a@example.com"), ("Later", "Not now"), ("Silent", None)):
            db.execute("insert into public.leads (kind, role, name, email, answers) values ('form', 'For brands', %s, 'x@example.com', %s)",
                       (name, json.dumps({"Want to book a call with us?": answer}) if answer else None))
    names = {row["name"] for row in client.get("/api/admin/leads?kind=call", headers=login()).json()}
    assert names == {"Calls", "Meets"}


def test_reports_name_what_was_reported(admin):
    c, pg = admin
    reporter, host = person(pg, "admrep8"), person(pg, "admhost8")
    eid = event(pg, host)
    chat_id = c.put(f"/api/events/{eid}/ticket", headers=token(reporter)).json()["chat_id"]
    message = c.post(f"/api/chats/{chat_id}/updates", json={"body": "Bring your own clay"}, headers=token(host)).json()["id"]
    with psycopg.connect(pg, autocommit=True) as conn:
        for kind, target in (("person", str(host)), ("chat", chat_id), ("message", str(message)), ("message", "not-a-number")):
            conn.execute("insert into public.reports (reporter_id, target_kind, target_id, reason) values (%s, %s, %s, 'Spam')",
                         (reporter, kind, target))
        name = conn.execute("select coalesce(full_name, handle) from public.profiles where id = %s", (host,)).fetchone()[0]
    rows = c.get("/api/admin/reports", headers=login()).json()
    labels = {(r["target_kind"], r["target_id"]): r["target_label"] for r in rows}
    assert labels["person", str(host)] == name and labels["chat", chat_id] == "Clay and Chai Night"
    assert labels["message", str(message)] == "Bring your own clay" and labels["message", "not-a-number"] is None
