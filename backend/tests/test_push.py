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


def sub(c, who, endpoint=CHROME):
    return c.put("/api/me/push", json={"endpoint": endpoint, "keys": KEYS}, headers=token(who))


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
    for bad in ("https://docs.google.com/document/d/abcdefghijklmnop", "https://evil.google.com/other/fcm/send/abcdefghij"):
        assert sub(c, me, bad).status_code == 422, bad
    assert c.put("/api/me/push", json={"endpoint": CHROME, "keys": KEYS}).status_code == 401


def test_signing_up_is_safe_to_repeat_and_belongs_to_one_person(api, keys_on):
    c, pg = api
    a, b = person(pg, "a_p3"), person(pg, "b_p3")
    assert sub(c, a).status_code == 204 and sub(c, a).status_code == 204
    assert [r["endpoint"] for r in rows(pg, a)] == [CHROME]
    sub(c, b)  # the same browser, a different account signed in
    assert rows(pg, a) == [] and len(rows(pg, b)) == 1
    assert c.delete("/api/me/push", params={"endpoint": CHROME}, headers=token(a)).status_code == 204  # not a's: nothing happens
    assert len(rows(pg, b)) == 1
    assert c.delete("/api/me/push", params={"endpoint": CHROME}, headers=token(b)).status_code == 204
    assert rows(pg, b) == []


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


def test_each_note_goes_out_once_to_every_browser(api, keys_on):
    c, pg = api
    me, other = person(pg, "me_p5"), person(pg, "other_p5")
    drain(pg)
    sub(c, me); sub(c, me, "https://updates.push.services.mozilla.com/wpush/v2/abcdefghijkl"); sub(c, other, "https://web.push.apple.com/QabcdefghijklmnopQ")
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
    assert pushed_at(pg, n) is None  # put back for the next round
    seen = []
    assert run(pg, lambda s, p: seen.append(json.loads(p)["tag"])) == 1 and seen == [f"n{n}"]
    assert pushed_at(pg, n) is not None and run(pg, lambda s, p: seen.append(1)) == 0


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
