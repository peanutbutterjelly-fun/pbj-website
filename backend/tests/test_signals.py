"""The For you signals (app/api/routes/signals.py), against a real throwaway Postgres with every migration applied.
What matters: the host's badge comes through, the heat counts joins, saves, reactions and comments, and drafts and hidden events say nothing."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, event, person  # noqa: E402,F401  (api is a fixture)


def test_badge_and_heat(api):
    c, pg = api
    host, asha, ravi = person(pg, "host_sig1"), person(pg, "asha_sig1"), person(pg, "ravi_sig1")
    quiet, busy = event(pg, host), event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set badge = 'exclusive' where id = %s", (host,))
        conn.execute("insert into public.tickets (event_id, user_id, status) values (%s, %s, 'going'), (%s, %s, 'requested')", (busy, asha, busy, ravi))
        conn.execute("insert into public.reactions (user_id, event_id, kind) values (%s, %s, 'love')", (asha, busy))
        conn.execute("insert into public.tickets (event_id, user_id, status, created_at) values (%s, %s, 'going', now() - interval '30 days')", (quiet, asha))
    got = c.get(f"/api/event-signals?ids={quiet},{busy},nothing-here").json()
    assert {k: (v["badge"], v["heat"]) for k, v in got.items()} == {quiet: ("exclusive", 0), busy: ("exclusive", 7)}  # 2 joins x 3 + 1 love; the old join doesn't count
    assert got[busy]["host"]["handle"] and got[busy]["host"]["name"] and got[busy]["host"]["joined"]  # the host's public name, so their profile can open
    with psycopg.connect(pg, autocommit=True) as conn:  # a private host still shows a bio, but never their city
        conn.execute("update public.profiles set public_profile = false, about = 'Chai and vinyl', city = 'Mumbai' where id = %s", (host,))
    private = c.get(f"/api/event-signals?ids={busy}").json()[busy]["host"]
    assert private["about"] == "Chai and vinyl" and "city" not in private


def test_drafts_and_hidden_say_nothing(api):
    c, pg = api
    host = person(pg, "host_sig2")
    draft, hidden = event(pg, host, status="draft"), event(pg, host)
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.events set hidden_at = now(), hidden_reason = 'test' where id = %s", (hidden,))
    assert c.get(f"/api/event-signals?ids={draft},{hidden}").json() == {}
    assert c.get("/api/event-signals?ids=").json() == {}
