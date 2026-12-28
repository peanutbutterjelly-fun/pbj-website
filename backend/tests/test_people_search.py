"""Find people (GET /api/people), against a real throwaway Postgres with every migration applied.
What matters: real members are found by name or @handle, and a private profile shows only name and photo in results
(the bio shows on its page, not here)."""

import pytest

pytest.importorskip("psycopg")
import psycopg  # noqa: E402

from tests.test_events_chats import api, person, token  # noqa: E402,F401  (api is a fixture)


def found(c, q, who=None):
    r = c.get("/api/people", params={"q": q}, headers=token(who) if who else None)
    assert r.status_code == 200
    return [p["handle"] for p in r.json()["people"]]


def test_finds_members_and_keeps_private_ones_to_name_and_photo(api):
    c, pg = api
    me, open_one, shut = person(pg, "zeta_me"), person(pg, "zeta_open"), person(pg, "zeta_shut")
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute("update public.profiles set full_name = 'Meera Quill' where id = %s", (open_one,))
        conn.execute("update public.profiles set public_profile = false where id = %s", (shut,))
    assert set(found(c, "zeta")) == {"zeta_me", "zeta_open", "zeta_shut"}  # no login needed
    assert set(found(c, "@ZETA", me)) == {"zeta_open", "zeta_shut"}  # any case, with or without @, and never yourself
    assert found(c, "quill") == ["zeta_open"]  # by name too
    assert set(c.get("/api/people", params={"q": "quill"}).json()["people"][0]) == {"handle", "full_name", "avatar_url", "private", "badge", "city"}
    hidden = c.get("/api/people", params={"q": "zeta_shut"}).json()["people"][0]
    assert hidden["private"] is True and hidden["badge"] is None and hidden["city"] is None


def test_search_is_rate_limited(api):
    from app.api.routes import people

    c, pg = api
    person(pg, "zray_pal")
    people._searches.clear()  # other tests' searches must not count against this one
    try:
        answers = [c.get("/api/people", params={"q": "zray"}).status_code for _ in range(people.SEARCH_LIMIT + 1)]
        assert answers[: people.SEARCH_LIMIT] == [200] * people.SEARCH_LIMIT and answers[-1] == 429
    finally:
        people._searches.clear()  # and this test's burst must not starve the tests after it


def test_made_up_addresses_do_not_dodge_the_limit(api):
    from app.api.routes import people

    c, _ = api
    people._searches.clear()
    try:
        answers = [
            c.get("/api/people", params={"q": "zray"}, headers={"x-forwarded-for": f"10.0.0.{n}, 203.0.113.7"}).status_code
            for n in range(people.SEARCH_LIMIT + 1)
        ]
        assert answers[: people.SEARCH_LIMIT] == [200] * people.SEARCH_LIMIT and answers[-1] == 429
        # someone at a different real address is not held back by that burst
        assert c.get("/api/people", params={"q": "zray"}, headers={"x-forwarded-for": "203.0.113.8"}).status_code == 200
    finally:
        people._searches.clear()


def test_needs_two_letters_and_takes_wildcards_literally(api):
    c, pg = api
    person(pg, "wqx_zvj")
    assert found(c, "w") == [] and found(c, "") == []
    assert found(c, "%%") == []
    assert found(c, "qx_zv") == ["wqx_zvj"]  # "_" is a real underscore
    assert found(c, "wq_zv") == []
    assert c.get("/api/people", params={"q": "x" * 61}).status_code == 422
