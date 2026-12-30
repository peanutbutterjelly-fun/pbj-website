"""Money through Razorpay: orders, their signed calls, refunds and what can't be deleted. The payment company is faked;
the database is real (throwaway) Postgres."""

import hashlib
import hmac
import json

import pytest

psycopg = pytest.importorskip("psycopg")

from psycopg.rows import dict_row  # noqa: E402

from app import payments  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.notifier import run_jobs  # noqa: E402
from tests.test_events_chats import api, person, token  # noqa: E402,F401  (api is a fixture)
from tests.test_guest_approval import approving, ask, decide, sql, tidy  # noqa: E402,F401

PAID = {"name": "General", "paid": True, "price": "799", "gst": "18%", "qty": "1"}


@pytest.fixture
def razorpay(monkeypatch):
    s = get_settings()
    for k in ("razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret"):
        monkeypatch.setattr(s, k, "test_" + k)
    calls = []

    def call(path, body, headers=None):
        calls.append((path, body, headers or {}))
        return {"id": f"{'order' if path == '/orders' else 'rfnd'}_{len(calls)}_{body.get('receipt', path)}"}

    monkeypatch.setattr(payments, "call", call)
    return calls


def hook(c, event, entity, secret="test_razorpay_webhook_secret"):
    kind = event.split(".")[0]
    body = json.dumps({"event": event, "payload": {kind: {"entity": entity}}}).encode()
    signature = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return c.post("/api/payments/razorpay/webhook", content=body, headers={"x-razorpay-signature": signature})


def one(pg, query, *args):
    with psycopg.connect(pg, row_factory=dict_row) as conn:
        return conn.execute(query, args).fetchone()


def accepted(c, pg, n):
    host, a = person(pg, f"apphost{n}"), person(pg, f"pay{n}a")
    eid = approving(pg, host, PAID)
    ask(c, eid, a, "General")
    decide(c, host, eid, f"pay{n}a", "accept")
    return host, a, eid


def test_off_until_the_keys_are_set(api, monkeypatch):
    c, pg = api
    with monkeypatch.context() as m:
        m.setattr(payments, "enabled", lambda: True)
        _, a, eid = accepted(c, pg, 10)
    assert c.post(f"/api/events/{eid}/pay", headers=token(a)).status_code == 503
    assert hook(c, "payment.captured", {}).status_code == 400


def test_pay_confirm_remove_refund(api, razorpay):
    c, pg = api
    host, a, eid = accepted(c, pg, 11)
    order = c.post(f"/api/events/{eid}/pay", headers=token(a)).json()
    assert order["amount"] == 94282  # 799 + 18% GST, worked out by the server
    assert c.post(f"/api/events/{eid}/pay", headers=token(a)).json()["order_id"] == order["order_id"]
    money = {"id": "pay_11", "order_id": order["order_id"], "amount": 94282, "currency": "INR", "fee": 2225}
    assert hook(c, "payment.captured", money, secret="wrong").status_code == 400
    assert hook(c, "payment.captured", money).status_code == 200 and hook(c, "payment.captured", money).status_code == 200
    assert one(pg, "select status from public.tickets where event_id = %s", eid)["status"] == "going"
    with pytest.raises(psycopg.errors.RaiseException):
        sql(pg, "delete from public.events where id = %s", eid)
    decide(c, host, eid, "pay11a", "remove")
    p = one(pg, "select status, fee_paid_by from public.payments where event_id = %s", eid)
    assert (p["status"], p["fee_paid_by"]) == ("refund_due", "host")
    with psycopg.connect(pg, row_factory=dict_row) as conn:
        assert payments.send_refunds(conn) >= 1
    assert razorpay[-1][2]["X-Refund-Idempotency"].startswith("pbj-refund-")
    hook(c, "refund.processed", {"id": "rfnd", "payment_id": "pay_11"})
    sql(pg, "delete from public.events where id = %s", eid)  # nothing owed now: it can go, and the record stays
    assert one(pg, "select status from public.payments where event_id = %s", eid)["status"] == "refunded"


def authorised(c, pg, razorpay, n, late):
    host, a, eid = accepted(c, pg, n)
    order = c.post(f"/api/events/{eid}/pay", headers=token(a)).json()
    assert razorpay[-1][1]["payment"] == {"capture": "manual"} and order["seconds_left"] > 0
    if late:
        sql(pg, "update public.tickets set pay_by = now() - interval '1 minute' where event_id = %s", eid)
    money = {"id": f"pay_{n}", "order_id": order["order_id"], "amount": order["amount"], "currency": "INR"}
    assert hook(c, "payment.authorized", money).status_code == 200
    return a, eid, money


def test_money_is_taken_only_while_the_spot_is_held(api, razorpay):
    c, pg = api
    _, eid, money = authorised(c, pg, razorpay, 12, late=False)
    assert razorpay[-1][0] == "/payments/pay_12/capture"
    assert hook(c, "payment.captured", money).status_code == 200  # Razorpay's own follow-up changes nothing
    assert one(pg, "select status from public.tickets where event_id = %s", eid)["status"] == "going"


def test_a_late_payment_is_not_taken(api, razorpay):
    c, pg = api
    a, eid, _ = authorised(c, pg, razorpay, 13, late=True)
    assert not any("capture" in path for path, *_ in razorpay)
    assert one(pg, "select status from public.tickets where event_id = %s", eid)["status"] == "cancelled"
    assert one(pg, "select status, payment_id from public.payments where event_id = %s", eid) == {"status": "created", "payment_id": None}
    assert c.post(f"/api/events/{eid}/pay", headers=token(a)).status_code == 409


def test_running_out_of_time_tells_the_guest_once(api, razorpay):
    c, pg = api
    _, a, eid = accepted(c, pg, 14)
    sql(pg, "update public.tickets set pay_by = now() - interval '1 minute' where event_id = %s", eid)
    for _ in range(2):
        with psycopg.connect(pg, row_factory=dict_row) as conn:
            run_jobs(conn)
    told = one(pg, "select count(*) as n from public.notifications where event_id = %s and dedupe_key like 'lapsed:%%'", eid)
    assert told["n"] == 1
    assert c.get(f"/api/events/{eid}/rsvp", headers=token(a)).json()["me"]["lapsed"] is True


def test_giving_the_spot_up_is_not_running_out_of_time(api, razorpay):
    c, pg = api
    _, a, eid = accepted(c, pg, 15)
    c.delete(f"/api/events/{eid}/ticket", headers=token(a))
    assert c.get(f"/api/events/{eid}/rsvp", headers=token(a)).json()["me"]["lapsed"] is False


def paid_up(c, pg, n):
    host, a, eid = accepted(c, pg, n)
    order = c.post(f"/api/events/{eid}/pay", headers=token(a)).json()
    money = {"id": f"pay_{n}", "order_id": order["order_id"], "amount": order["amount"], "currency": "INR"}
    assert hook(c, "payment.captured", money).status_code == 200
    return host, a, eid


def test_cancelling_refunds_someone_who_had_given_the_spot_up(api, razorpay):
    c, pg = api
    _, a, eid = paid_up(c, pg, 16)
    c.delete(f"/api/events/{eid}/ticket", headers=token(a))
    assert one(pg, "select status from public.tickets where event_id = %s", eid)["status"] == "cancelled"
    sql(pg, "update public.events set status = 'cancelled' where id = %s", eid)
    assert one(pg, "select status from public.payments where event_id = %s", eid)["status"] == "refund_due"
    sql(pg, "delete from public.events where id = %s", eid)


def test_a_postponed_event_with_payments_cannot_be_deleted(api, razorpay):
    c, pg = api
    _, _, eid = paid_up(c, pg, 17)
    sql(pg, """update public.events set starts_on = '2020-01-01', ends_on = '2020-01-01', data = data || '{"postponed": true, "dateFrom": "2020-01-01", "dateTo": "2020-01-01"}'::jsonb where id = %s""", eid)
    with pytest.raises(psycopg.errors.RaiseException):
        sql(pg, "delete from public.events where id = %s", eid)
    sql(pg, "update public.events set status = 'cancelled' where id = %s", eid)
    sql(pg, "delete from public.events where id = %s", eid)


def test_a_second_payment_for_one_spot_goes_back(api, razorpay):
    c, pg = api
    _, _, eid = paid_up(c, pg, 18)
    sql(pg, """insert into public.payments (order_id, ticket_id, event_id, user_id, host_id, amount_paise)
               select 'order_18b', ticket_id, event_id, user_id, host_id, 100 from public.payments where event_id = %s""", eid)
    hook(c, "payment.captured", {"id": "pay_18b", "order_id": "order_18b", "amount": 100, "currency": "INR"})
    assert one(pg, "select status from public.payments where payment_id = %s", "pay_18b")["status"] == "refund_due"
    assert one(pg, "select status from public.payments where payment_id = %s", "pay_18")["status"] == "paid"
    sql(pg, "update public.events set status = 'cancelled' where id = %s", eid)
    sql(pg, "update public.payments set status = 'refund_failed' where event_id = %s", eid)
    hook(c, "refund.processed", {"id": "rfnd", "payment_id": "pay_18"})
    assert one(pg, "select status from public.payments where payment_id = %s", "pay_18")["status"] == "refunded"
    sql(pg, "delete from public.events where id = %s", eid)


@pytest.mark.parametrize("price", ["", "free", "NaN", "Infinity", "1e999999", "99999999999", "-5"])
def test_a_price_that_makes_no_sense_is_worth_nothing(price):
    assert payments.amount_paise({"price": price, "gst": "18%"}) == 0


def test_money_going_back_does_not_buy_a_later_spot(api, razorpay):
    c, pg = api
    host, a, eid = accepted(c, pg, 19)
    order = c.post(f"/api/events/{eid}/pay", headers=token(a)).json()
    sql(pg, """update public.events set data = data || '{"postponed": true}'::jsonb where id = %s""", eid)
    hook(c, "payment.captured", {"id": "pay_19", "order_id": order["order_id"], "amount": order["amount"], "currency": "INR"})
    assert one(pg, "select status from public.tickets where event_id = %s", eid)["status"] == "cancelled"
    sql(pg, "update public.events set data = data - 'postponed' where id = %s", eid)
    ask(c, eid, a, "General")
    assert decide(c, host, eid, "pay19a", "accept").json()["status"] == "approved"  # they pay again
    assert one(pg, "select status from public.payments where payment_id = %s", "pay_19")["status"] == "refund_due"


def test_strangers_never_get_a_database_connection(api, razorpay):
    """There are only a few connections: an unsigned or huge message must be turned away before one is taken."""
    from app.db import get_db

    c, _ = api
    taken = []
    real = c.app.dependency_overrides.get(get_db, get_db)

    def counting():
        taken.append(1)
        yield from real()

    c.app.dependency_overrides[get_db] = counting
    try:
        url = "/api/payments/razorpay/webhook"
        assert c.post(url, content=b"{}").status_code == 400
        assert hook(c, "payment.captured", {}, secret="wrong").status_code == 400
        assert c.post(url, content=b"x" * 300_000, headers={"x-razorpay-signature": "a"}).status_code == 413
        assert taken == []
        assert hook(c, "payment.captured", {}).status_code == 200 and taken == [1]
    finally:
        c.app.dependency_overrides[get_db] = real


def test_no_money_for_an_event_staff_took_down(api, razorpay):
    c, pg = api
    _, a, eid = accepted(c, pg, 20)
    order = c.post(f"/api/events/{eid}/pay", headers=token(a)).json()
    sql(pg, "update public.events set hidden_at = now(), hidden_reason = 'scam' where id = %s", eid)
    assert c.post(f"/api/events/{eid}/pay", headers=token(a)).status_code == 409
    money = {"id": "pay_20", "order_id": order["order_id"], "amount": order["amount"], "currency": "INR"}
    assert hook(c, "payment.authorized", money).status_code == 200
    assert not any("capture" in path for path, *_ in razorpay)
    hook(c, "payment.captured", money)  # taken anyway: it goes back
    assert one(pg, "select status from public.payments where event_id = %s", eid)["status"] == "refund_due"


def test_an_old_payment_does_not_buy_a_dearer_ticket(api, razorpay):
    c, pg = api
    _, a, eid = paid_up(c, pg, 21)
    sql(pg, """update public.events set data = jsonb_set(data, '{tickets}', data->'tickets' || '[{"name": "VIP", "paid": true, "price": "9999", "qty": "5"}]'::jsonb) where id = %s""", eid)
    c.delete(f"/api/events/{eid}/ticket", headers=token(a))
    assert ask(c, eid, a, "VIP").status_code == 409
    assert ask(c, eid, a, "General").json()["status"] == "requested"
