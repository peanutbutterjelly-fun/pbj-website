""""Approve guests" on an ordinary event: the host says yes before anyone gets in. Free tickets are theirs once accepted;
paid ones are held 24 hours for payment. Real (throwaway) Postgres with every migration."""

import pytest

psycopg = pytest.importorskip("psycopg")

from psycopg.rows import dict_row  # noqa: E402

from app import payments  # noqa: E402
from app.api.routes.events import confirm_payment  # noqa: E402
from tests.test_events_chats import api, event, guests, person, token  # noqa: E402,F401  (api is a fixture)

FREE = {"name": "RSVP", "paid": False, "qty": "1"}
PAID = {"name": "General", "paid": True, "price": "799", "qty": "1"}


@pytest.fixture(autouse=True)
def tidy(api):
    """The database is shared by all the tests: take these events away, so they don't crowd other tests' suggested hosts."""
    yield
    sql(api[1], "update public.tickets set paid_at = null where event_id in (select e.id from public.events e join public.profiles p "
                "on p.id = e.host_id where p.handle like %s)", "apphost%")  # paid events can't be deleted otherwise
    sql(api[1], "delete from public.events where host_id in (select id from public.profiles where handle like 'apphost%%') and id <> %s", "")


@pytest.fixture(autouse=True)
def payments_on(request, monkeypatch):
    """Paid tickets can only be asked for once payments work (tests/test_payments.py sets the keys itself)."""
    if request.module.__name__.endswith("test_guest_approval"):
        monkeypatch.setattr(payments, "enabled", lambda: True)


def sql(pg, query, *args):
    with psycopg.connect(pg, autocommit=True) as conn:
        conn.execute(query, args)


def approving(pg, host, *tickets):
    eid = event(pg, host, tickets=list(tickets))
    sql(pg, "update public.events set data = data || '{\"approveGuests\": true}'::jsonb where id = %s", eid)
    return eid


def ask(c, eid, who, ticket=None):
    return c.put(f"/api/events/{eid}/ticket", json={"ticket": ticket} if ticket else {}, headers=token(who))


def decide(c, host, eid, handle, what):
    tid = next(g["ticket_id"] for g in guests(c, host, eid) if g["handle"] == handle)
    return c.post(f"/api/events/{eid}/guests/{tid}/{what}", headers=token(host))


def test_free_guest_gets_in_only_once_accepted(api):
    c, pg = api
    host, a, b = (person(pg, n) for n in ("apphost1", "app1a", "app1b"))
    eid = approving(pg, host, FREE)
    assert c.get(f"/api/events/{eid}/rsvp").json()["approval"] is True
    assert ask(c, eid, a).json() == {"status": "requested", "chat_id": None}
    ask(c, eid, b)
    got = decide(c, host, eid, "app1a", "accept").json()
    assert got["status"] == "going" and got["chat_id"]
    assert decide(c, host, eid, "app1b", "accept").status_code == 409  # one spot


def test_paid_guest_is_held_until_they_pay_or_the_time_runs_out(api):
    c, pg = api
    host, a, b = (person(pg, n) for n in ("apphost2", "app2a", "app2b"))
    eid = approving(pg, host, PAID)
    assert ask(c, eid, a, "General").json()["status"] == "requested"
    ask(c, eid, b, "General")
    assert decide(c, host, eid, "app2a", "accept").json() == {"status": "approved", "chat_id": None}
    me = c.get(f"/api/events/{eid}/rsvp", headers=token(a)).json()
    assert me["me"]["ticket"] == "approved" and me["me"]["ticket_name"] == "General" and me["me"]["pay_by"]
    assert me["spots_left"] == 0 and me["going"] == 0 and me["me"]["code"] is None
    assert c.get(f"/api/events/{eid}/venue", headers=token(a)).status_code == 403  # not until they've paid
    assert decide(c, host, eid, "app2b", "accept").status_code == 409  # the spot is held
    sql(pg, "update public.tickets set pay_by = now() - interval '1 hour' where event_id = %s and status = 'approved'", eid)
    assert decide(c, host, eid, "app2b", "accept").json()["status"] == "approved"  # it came back
    assert ask(c, eid, a, "General").status_code == 409  # b holds the only spot now


def test_paid_tickets_still_need_approval_to_be_asked_for(api):
    c, pg = api
    host, a = (person(pg, n) for n in ("apphost3", "app3a"))
    eid = approving(pg, host, PAID)
    assert ask(c, eid, a, "Nope").status_code == 409
    sql(pg, "update public.events set data = data - 'approveGuests' where id = %s", eid)
    assert ask(c, eid, a, "General").status_code == 409  # the host has to approve guests


def test_a_paid_ticket_cannot_be_asked_for_while_payments_are_off(api, monkeypatch):
    c, pg = api
    host, a = (person(pg, n) for n in ("apphost5", "app5a"))
    eid = approving(pg, host, PAID, FREE)
    monkeypatch.setattr(payments, "enabled", lambda: False)
    assert ask(c, eid, a, "General").status_code == 409
    assert ask(c, eid, a, "RSVP").json()["status"] == "requested"  # free ones are fine


def test_an_accepted_guest_hears_about_a_new_date_and_a_cancellation(api):
    c, pg = api
    host, a = (person(pg, n) for n in ("apphost6", "app6a"))
    eid = approving(pg, host, PAID)
    assert ask(c, eid, a, "General").json()["status"] == "requested"
    assert decide(c, host, eid, "app6a", "accept").json()["status"] == "approved"
    sql(pg, "update public.events set starts_on = starts_on + 7, ends_on = ends_on + 7 where id = %s", eid)
    with psycopg.connect(pg) as conn:
        assert conn.execute("select date_reply from public.tickets where event_id = %s", (eid,)).fetchone()[0] == "asked"
    assert c.get(f"/api/events/{eid}/rsvp", headers=token(a)).json()["me"]["ask_date"] is True
    sql(pg, "update public.events set status = 'cancelled' where id = %s", eid)
    sql(pg, "update public.tickets set pay_by = now() - interval '1 minute' where event_id = %s", eid)
    c.get(f"/api/events/{eid}/rsvp")  # the hold lapses, but "you can ask again" would be wrong now
    with psycopg.connect(pg) as conn:
        kinds = [r[0] for r in conn.execute("select kind from public.notifications where event_id = %s and user_id = %s", (eid, a))]
    assert "changed" in kinds and "cancelled" in kinds and "removed" not in kinds


def test_payment_confirms_the_spot_and_a_removed_guest_is_refunded(api):
    c, pg = api
    host, a, b = (person(pg, n) for n in ("apphost4", "app4a", "app4b"))
    eid = approving(pg, host, {**PAID, "qty": "2"})
    ask(c, eid, a, "General"), ask(c, eid, b, "General")
    tickets = {g["handle"]: g["ticket_id"] for g in guests(c, host, eid)}

    def pay(handle):
        with psycopg.connect(pg, row_factory=dict_row) as conn:
            return confirm_payment(conn, eid, tickets[handle])

    assert pay("app4b") == "refund"  # never accepted: the money goes back
    decide(c, host, eid, "app4a", "accept")
    assert pay("app4a") == "going" and pay("app4a") == "going"  # safe to repeat
    me = c.get(f"/api/events/{eid}/rsvp", headers=token(a)).json()["me"]
    assert me["ticket"] == "going" and me["chat_id"]
    decide(c, host, eid, "app4a", "remove")
    with psycopg.connect(pg) as conn:
        assert conn.execute("select refund_due_at is not null from public.tickets where id = %s", (tickets["app4a"],)).fetchone()[0]
