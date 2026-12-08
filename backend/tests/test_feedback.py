"""Send feedback (app/api/routes/feedback.py), against a real throwaway Postgres with every migration applied."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_admin import admin, login  # noqa: E402,F401  (admin is a fixture)
from tests.test_events_chats import api, person, token  # noqa: E402,F401  (api is a fixture)


def saved(pg, who):
    with psycopg.connect(pg) as conn:
        return [r[0] for r in conn.execute("select body from public.feedback where user_id = %s order by id", (who,)).fetchall()]


def test_a_member_sends_feedback(api):
    c, pg = api
    asha = person(pg, "asha_f1")
    assert c.post("/api/feedback", json={"body": "hi"}).status_code == 401  # needs a login
    assert c.post("/api/feedback", json={"body": "   "}, headers=token(asha)).status_code == 422
    assert c.post("/api/feedback", json={"body": "x" * 2001}, headers=token(asha)).status_code == 422
    assert c.post("/api/feedback", json={"body": "  More events in Bandra please  "}, headers=token(asha)).status_code == 201
    assert saved(pg, asha) == ["More events in Bandra please"]
    assert c.get("/api/admin/feedback").status_code == 401  # staff only


def test_not_too_many_an_hour(api):
    c, pg = api
    ravi = person(pg, "ravi_f2")
    for i in range(5):
        assert c.post("/api/feedback", json={"body": f"note {i}"}, headers=token(ravi)).status_code == 201
    assert c.post("/api/feedback", json={"body": "one more"}, headers=token(ravi)).status_code == 429
    assert len(saved(pg, ravi)) == 5


def test_staff_read_it(admin):
    c, pg = admin
    meera = person(pg, "meera_f3")
    c.post("/api/feedback", json={"body": "Loved the pottery night"}, headers=token(meera))
    newest = c.get("/api/admin/feedback", headers=login()).json()[0]
    assert newest["body"] == "Loved the pottery night" and newest["handle"] == "meera_f3"
