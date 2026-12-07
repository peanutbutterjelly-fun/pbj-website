"""Push messages: signing a browser up (app/api/routes/push.py) and sending new notes (app/notifier.py send_pushes),
against a real throwaway Postgres. What matters: only real push services are accepted, only your own sign-ups change, each note
goes out once, and a browser that says "gone" is forgotten."""

import json
import types

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402
from psycopg.rows import dict_row  # noqa: E402

from app import notifier  # noqa: E402
from app.api.routes import push as push_routes  # noqa: E402
from app.push_keys import make  # noqa: E402
from tests.test_events_chats import api, event, person, token  # noqa: E402,F401  (api is a fixture)

CHROME = "https://fcm.googleapis.com/fcm/send/abcdefghijklmnop"
KEYS = {"p256dh": "B" * 87, "auth": "a" * 22}


@pytest.fixture
def keys_on(monkeypatch):
    private, public = make()
    monkeypatch.setattr(push_routes, "get_settings", lambda: types.SimpleNamespace(vapid_private_key=private, vapid_public_key=public))
    return public


def chrome(who):
    """This person's own Chrome address (a browser address belongs to one account at a time)."""
    return f"{CHROME}-{str(who)[:8]}"


def sub(c, who, endpoint=None):
    return c.put("/api/me/push", json={"endpoint": endpoint or chrome(who), "keys": KEYS}, headers=token(who))


def rows(pg, uid):
    with psycopg.connect(pg, autocommit=True, row_factory=dict_row) as conn:
        return conn.execute("select endpoint from public.push_subscriptions where user_id = %s order by id", (uid,)).fetchall()


def note(pg, uid, body="Tomorrow: Clay and Chai Night", kind="reminder", event_id=None):
    with psycopg.connect(pg, autocommit=True) as conn:
        return conn.execute("insert into public.notifications (user_id, kind, body, event_id) values (%s, %s, %s, %s) returning id",
                            (uid, kind, body, event_id)).fetchone()[0]


def test_the_key_is_handed_out_only_when_push_is_on(api, monkeypatch, keys_on):
    c, _ = api
    assert c.get("/api/push/key").json() == {"enabled": True, "key": keys_on}  # no login needed
    monkeypatch.setattr(push_routes, "get_settings", lambda: types.SimpleNamespace(vapid_private_key="", vapid_public_key=""))
    assert c.get("/api/push/key").json() == {"enabled": False, "key": None}
    assert sub(c, person(api[1], "nokey_p1")).status_code == 503


def test_only_real_push_services_are_accepted(api, keys_on):
    c, pg = api
    me = person(pg, "me_p2")
    for bad in ("http://fcm.googleapis.com/fcm/send/abcdefghijkl", "https://evil.example.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x/abcdefghijkl",
                "https://127.0.0.1/abcdefghijklmnopqrstu", "https://user@fcm.googleapis.com/fcm/send/abcdefghijkl", "https://fcm.googleapis.com:8443/fcm/send/abcdefghij"):
        assert sub(c, me, bad).status_code == 422, bad
    assert sub(c, me, "https://updates.push.services.mozilla.com/wpush/v2/abcdefghijkl").status_code == 204
    assert sub(c, me, "https://web.push.apple.com/QabcdefghijklmnopQ").status_code == 204
    assert sub(c, me, "https://jmt17.google.com/fcm/send/fAnM0hV9dxs:APA91bExample").status_code == 204  # what Chrome hands out now
    assert sub(c, me, "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2bAbc%3d").status_code == 204
    for bad in ("https://docs.google.com/document/d/abcdefghijklmnop", "https://evil.google.com/other/fcm/send/abcdefghij"):
        assert sub(c, me, bad).status_code == 422, bad
    assert c.put("/api/me/push", json={"endpoint": CHROME, "keys": KEYS}).status_code == 401


@pytest.mark.parametrize("bad", [
    "https://www.google.com/fcm/send/../../amp/s/evil.example/x",  # a library tidies the .. away and lands on google.com/amp/...
    "https://jmt17.google.com/fcm/send/../../amp/s/evil.example/x",
    "https://jmt17.google.com/fcm/send/%2e%2e/%2e%2e/amp/s/evil.example/x",
    "https://jmt17.google.com/fcm/send/%2E%2E/x/abcdefghij",
    "https://jmt17.google.com/fcm/send//evil.example/abcdefghij",
    "https://jmt17.google.com/fcm/send/..\\..\\amp/abcdefghij",
    "https://jmt17.google.com/fcm/send/./abcdefghijklmnop",
    "https://jmt17.google.com/other/fcm/send/abcdefghij",
    "https://www.google.com/fcm/send/abcdefghijklmnop",  # not a push service any more: only Chrome's exact address
    "https://fcm.googleapis.com/fcm/send/abcdefghij#frag",
    "https://FCM.googleapis.com/fcm/send/abcdefghijklmnop",
    "https://fcm.googleapis.com./fcm/send/abcdefghijklmnop",
    "https://fcm.googleapis.com:443/fcm/send/abcdefghijklm",
    "https://:@fcm.googleapis.com/fcm/send/abcdefghijklmnop",
    "https://fcm.googleapis.com/fcm/send/abc def ghijklmnop",
    "https://fcm.googleapis.com/fcm/send/abc%2fdefghijklmnop",
    "https://evil.example/.push.apple.com/abcdefghijklmnop",
    "https://push.apple.com.evil.example/abcdefghijklmnop",
])
def test_push_addresses_that_could_land_elsewhere_are_refused(api, keys_on, bad):
    c, pg = api
    assert sub(c, person(pg, f"ssrf_{abs(hash(bad)) % 10**8}"), bad).status_code == 422
    assert not push_routes.allowed_endpoint(bad)


def test_the_server_never_follows_a_redirect_when_sending():
    pytest.importorskip("requests")
    session = notifier._no_redirects_session()
    seen = {}

    def fake(self, *args, **kwargs):
        seen.update(kwargs)
        return types.SimpleNamespace(status_code=302)

    import requests

    original = requests.Session.request
    requests.Session.request = fake
    try:
        session.post("https://fcm.googleapis.com/fcm/send/abcdefghij", data=b"x")
    finally:
        requests.Session.request = original
    assert seen["allow_redirects"] is False and session.max_redirects == 0


def test_a_stored_address_is_checked_again_before_sending(monkeypatch):
    pytest.importorskip("pywebpush")
    with pytest.raises(ValueError):
        notifier._web_push({"endpoint": "https://www.google.com/fcm/send/../../amp/s/evil.example/x", "p256dh": "x", "auth": "y"}, "{}")


def test_signing_up_is_safe_to_repeat_and_belongs_to_one_person(api, keys_on):
    c, pg = api
    a, b = person(pg, "a_p3"), person(pg, "b_p3")
    assert sub(c, a, CHROME).status_code == 204 and sub(c, a, CHROME).status_code == 204
    assert [r["endpoint"] for r in rows(pg, a)] == [CHROME]
    assert sub(c, b, CHROME).status_code == 409  # someone else sending in a's address doesn't take a's pop-ups
    assert [r["endpoint"] for r in rows(pg, a)] == [CHROME] and rows(pg, b) == []
    unsub = lambda who: c.request("DELETE", "/api/me/push", json={"endpoint": CHROME}, headers=token(who))
    assert unsub(b).status_code == 204  # not b's: nothing happens
    assert len(rows(pg, a)) == 1
    assert unsub(a).status_code == 204
    assert rows(pg, a) == []
    assert sub(c, b, CHROME).status_code == 204 and len(rows(pg, b)) == 1  # once a signed out there, b can use it
    assert unsub(b).status_code == 204


def test_there_is_a_limit_per_person(api, keys_on):
    c, pg = api
    me = person(pg, "me_p4")
    for i in range(12):
        sub(c, me, f"https://fcm.googleapis.com/fcm/send/device-number-{i:02d}")
    got = [r["endpoint"] for r in rows(pg, me)]
    assert len(got) == push_routes.MAX_PER_PERSON and got[-1].endswith("number-11") and not any(g.endswith("number-00") for g in got)


def run(pg, send):
    with psycopg.connect(pg, autocommit=True, row_factory=dict_row) as conn:
        return notifier.send_pushes(conn, send=send)


def drain(pg):
    """Mark every note left by earlier tests as sent, so a batch holds only this test's."""
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.notifications set pushed_at = now() where pushed_at is null")
        conn.execute("delete from public.push_retries")


def test_each_note_goes_out_once_to_every_browser(api, keys_on):
    c, pg = api
    me, other = person(pg, "me_p5"), person(pg, "other_p5")
    drain(pg)
    sub(c, me); sub(c, me, "https://updates.push.services.mozilla.com/wpush/v2/abcdefghijkl-p5"); sub(c, other, "https://web.push.apple.com/QabcdefghijklmnopQ-p5")
    eid = event(pg, person(pg, "host_p5"))
    n = note(pg, me, event_id=eid)
    note(pg, other, "Someone went", kind="friend_activity")
    seen = []
    assert run(pg, lambda s, p: seen.append((s["endpoint"], json.loads(p)))) == 3
    mine = [p for e, p in seen if "apple" not in e]
    assert len(mine) == 2 and mine[0] == {"title": "Coming up", "body": "Tomorrow: Clay and Chai Night", "url": f"/spontys.html#/e/db-{eid}", "tag": f"n{n}"}
    assert run(pg, lambda s, p: seen.append(1)) == 0  # nothing is sent twice


def test_a_browser_that_is_gone_is_forgotten_and_a_hiccup_is_not(api, keys_on):
    c, pg = api
    me = person(pg, "me_p6")
    drain(pg)
    sub(c, me)

    class Gone(Exception):
        response = types.SimpleNamespace(status_code=410)

    class Busy(Exception):
        response = types.SimpleNamespace(status_code=503)

    def busy(s, p):
        raise Busy()

    def gone(s, p):
        raise Gone()

    note(pg, me); run(pg, busy)
    assert len(rows(pg, me)) == 1  # a busy push service doesn't remove the sign-up
    note(pg, me, "Again"); run(pg, gone)
    assert rows(pg, me) == []


def pushed_at(pg, nid):
    with psycopg.connect(pg, autocommit=True) as conn:
        return conn.execute("select pushed_at from public.notifications where id = %s", (nid,)).fetchone()[0]


def retries(pg, nid):
    with psycopg.connect(pg, autocommit=True, row_factory=dict_row) as conn:
        return conn.execute("select subscription_id, attempts from public.push_retries where notification_id = %s", (nid,)).fetchall()


def due_now(pg):
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.push_retries set next_at = now()")


def test_a_failed_send_is_tried_again_and_sending_holds_no_locks(api, keys_on):
    c, pg = api
    me = person(pg, "me_p8")
    drain(pg)
    sub(c, me)
    n = note(pg, me)

    def busy(s, p):
        # while sending, the claim is already saved and nothing is locked: another connection sees it and can touch the row
        with psycopg.connect(pg, autocommit=True) as other:
            other.execute("set lock_timeout = '1s'")
            assert other.execute("select pushed_at from public.notifications where id = %s", (n,)).fetchone()[0] is not None
            other.execute("update public.notifications set read_at = read_at where id = %s", (n,))
        raise TimeoutError()

    with psycopg.connect(pg, row_factory=dict_row) as conn:  # not autocommit, like the server's pooled connection
        assert notifier.send_pushes(conn, send=busy) == 0
    assert [r["attempts"] for r in retries(pg, n)] == [1]  # kept for a later round
    seen = []
    assert run(pg, lambda s, p: seen.append(1)) == 0 and seen == []  # not straight away: it waits first
    due_now(pg)
    assert run(pg, lambda s, p: seen.append(json.loads(p)["tag"])) == 1 and seen == [f"n{n}"]
    assert retries(pg, n) == [] and run(pg, lambda s, p: seen.append(1)) == 0


class Status(Exception):
    def __init__(self, code):
        self.response = types.SimpleNamespace(status_code=code)


def test_only_the_browser_that_failed_is_tried_again_and_not_forever(api, keys_on):
    c, pg = api
    me = person(pg, "me_p11")
    drain(pg)
    sub(c, me); sub(c, me, "https://updates.push.services.mozilla.com/wpush/v2/abcdefghijkl-p11")
    n = note(pg, me)
    calls = []

    def chrome_busy(s, p):
        calls.append(s["endpoint"])
        if "fcm" in s["endpoint"]:
            raise Status(503)

    assert run(pg, chrome_busy) == 1 and len(calls) == 2
    for _ in range(10):
        due_now(pg)
        run(pg, chrome_busy)
    assert calls[2:] == [chrome(me)] * (notifier.PUSH_TRIES - 1)  # Firefox isn't sent it again; Chrome is tried 5 times in all
    assert retries(pg, n) == []


@pytest.mark.parametrize("code", [400, 401, 403, 413, 302])
def test_a_refused_send_is_not_tried_again(api, keys_on, code):
    c, pg = api
    me = person(pg, f"me_p12_{code}")
    drain(pg)
    sub(c, me)
    n = note(pg, me)
    calls = []

    def refuse(s, p):
        calls.append(1)
        raise Status(code)

    run(pg, refuse)
    due_now(pg)
    run(pg, refuse)
    assert calls == [1] and retries(pg, n) == [] and len(rows(pg, me)) == 1


def test_old_notes_do_not_pop_up(api, keys_on):
    c, pg = api
    me = person(pg, "me_p9")
    drain(pg)
    sub(c, me)
    n = note(pg, me)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.notifications set created_at = now() - interval '3 hours' where id = %s", (n,))
    assert run(pg, lambda s, p: None) == 0 and pushed_at(pg, n) is None


def test_signing_up_again_keeps_that_browser_within_the_limit(api, keys_on):
    c, pg = api
    me = person(pg, "me_p10")
    first = "https://fcm.googleapis.com/fcm/send/device-first-one"
    sub(c, me, first)
    for i in range(push_routes.MAX_PER_PERSON - 1):
        sub(c, me, f"https://fcm.googleapis.com/fcm/send/device-later-{i:02d}")
    sub(c, me, first)  # the oldest browser signs up again
    sub(c, me, "https://fcm.googleapis.com/fcm/send/device-newest-one")
    got = [r["endpoint"] for r in rows(pg, me)]
    assert first in got and not any(g.endswith("later-00") for g in got)


def test_requests_open_the_dashboard():
    assert notifier.push_url("requested", "e1") == "/dashboard.html"
    assert notifier.push_url("event_alert", None) == "/spontys.html#/notifications"


def test_without_keys_nothing_is_claimed(api, monkeypatch):
    c, pg = api
    me = person(pg, "me_p7")
    n = note(pg, me)
    monkeypatch.setattr(notifier, "get_settings", lambda: types.SimpleNamespace(vapid_private_key="", vapid_public_key=""))
    with psycopg.connect(pg, autocommit=True, row_factory=dict_row) as conn:
        assert notifier.send_pushes(conn) == 0
        assert conn.execute("select pushed_at from public.notifications where id = %s", (n,)).fetchone()["pushed_at"] is None


def test_the_key_maker_makes_a_usable_pair():
    private, public = make()
    assert len(public) == 87 and public.startswith("B") and len(private) == 43
