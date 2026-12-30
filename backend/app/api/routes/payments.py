"""Where money meets the website: making an order for an accepted guest, and Razorpay's calls about it.

Money is only taken for a spot that is still held. Orders are "manual capture": Razorpay first tells us a payment is
authorised, and we capture it only if the guest's deadline hasn't passed and the spot is still theirs. Otherwise we leave
it, and Razorpay gives it back by itself."""

import json
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from app import payments
from app.api.routes.events import Db, EventId, confirm_payment, expire_holds, facts, held_count, notify, on_sale, spots
from app.auth import LoggedIn

log = logging.getLogger(__name__)
router = APIRouter(tags=["payments"])


def on_offer(ev: dict | None) -> bool:
    """Money may be taken for this event: listed, still to come, and not taken off the site by staff."""
    return (ev is not None and ev["status"] in ("published", "coming", "soldout") and ev["upcoming"] and not ev["postponed"]
            and not ev["hidden"])


@router.post("/events/{event_id}/pay")
def start_payment(event_id: EventId, user: LoggedIn, db: Db) -> dict:
    """An accepted guest is ready to pay: the order to open Razorpay's checkout with."""
    if not payments.enabled():
        raise HTTPException(503, "Payments aren't switched on yet")
    ev = facts(db, event_id, lock=True)
    expire_holds(db, event_id)
    t = db.execute("select id, ticket_name, extract(epoch from pay_by - now())::int as seconds from public.tickets where event_id = %s and user_id = %s and status = 'approved'",
                   (event_id, user.id)).fetchone()
    if t is None or not on_offer(ev):
        raise HTTPException(409, "There's nothing to pay for right now")
    pick = next((x for x in on_sale(ev["tickets"]) if x.get("paid") and x.get("name") == t["ticket_name"]), None)
    amount = payments.amount_paise(pick) if pick else 0
    if amount < 100:  # Razorpay's smallest payment is one rupee
        raise HTTPException(409, "That ticket isn't on sale any more. Ask the host.")
    old = db.execute("select order_id from public.payments where ticket_id = %s and status = 'created' and amount_paise = %s order by id desc limit 1",
                     (t["id"], amount)).fetchone()
    if old is None:  # one order per spot and price, so two open tabs can't charge twice
        try:
            order = payments.call("/orders", {"amount": amount, "currency": "INR", "receipt": str(t["id"])[:40], "payment": {"capture": "manual"}})
        except Exception:
            log.exception("Couldn't make an order")
            raise HTTPException(502, "We couldn't reach the payment company. Try again in a bit.") from None
        db.execute("insert into public.payments (order_id, ticket_id, event_id, user_id, host_id, amount_paise) values (%s, %s, %s, %s, %s, %s)",
                   (order["id"], t["id"], event_id, user.id, ev["host_id"], amount))
    return {"key_id": payments.get_settings().razorpay_key_id, "order_id": old["order_id"] if old else order["id"],
            "amount": amount, "currency": "INR", "title": ev["title"],
            "seconds_left": t["seconds"]}


def capture_if_held(db, entity: dict) -> None:
    """A payment is authorised but not yet taken: take it only if the spot is still this guest's."""
    seen = db.execute("select * from public.payments where order_id = %s", (entity.get("order_id"),)).fetchone()
    if seen is None:
        return
    ev = facts(db, seen["event_id"], lock=True)
    expire_holds(db, seen["event_id"])
    p = db.execute("select status, amount_paise from public.payments where id = %s for update", (seen["id"],)).fetchone()
    if p["status"] != "created":
        return
    held = db.execute("select status from public.tickets where id = %s and to_pay", (seen["ticket_id"],)).fetchone()
    # the host may have cut the number of spots since saying yes
    room = on_offer(ev) and held_count(db, ev["id"], True) <= (spots(ev["tickets"], True) or 0)
    if not (held and held["status"] == "approved" and room and entity.get("amount") == p["amount_paise"] and entity.get("currency") == "INR"):
        # a deleted event or account has nobody to tell, and failing here would make Razorpay call again and again
        if ev is not None and db.execute("select 1 from public.profiles where id = %s", (seen["user_id"],)).fetchone():
            notify(db, seen["user_id"], "removed", seen["event_id"],
                   "Your payment wasn't accepted because the spot was no longer held. Any money that left your account comes back automatically.")
        return
    payments.call(f"/payments/{entity['id']}/capture", {"amount": p["amount_paise"], "currency": "INR"})
    record(db, "payment.captured", entity)


def record(db, event: str, entity: dict) -> None:
    if event.startswith("refund."):
        status = {"refund.processed": "refunded", "refund.failed": "refund_failed"}.get(event)
        if status:
            db.execute("update public.payments set status = %s, refunded_at = case when %s = 'refunded' then now() end "
                       "where payment_id = %s and status in ('refund_sent', 'refund_due', 'refund_failed')", (status, status, entity.get("payment_id")))
        return
    if event != "payment.captured":
        return
    seen = db.execute("select * from public.payments where order_id = %s", (entity.get("order_id"),)).fetchone()
    if seen is None:
        return
    facts(db, seen["event_id"], lock=True)  # the event first, then the payment: the same order everyone locks in
    p = db.execute("select * from public.payments where id = %s for update", (seen["id"],)).fetchone()
    if p["status"] != "created":
        return  # Razorpay sends some calls more than once
    result = "refund"
    # a second order for the same spot (the price changed in between) must not be kept as well
    again = db.execute("select 1 from public.payments where ticket_id = %s and status = 'paid'", (p["ticket_id"],)).fetchone()
    exists = db.execute("select 1 from public.tickets where id = %s and event_id = %s and to_pay", (p["ticket_id"], p["event_id"])).fetchone()
    if exists and not again and entity.get("amount") == p["amount_paise"] and entity.get("currency") == "INR":
        result = confirm_payment(db, p["event_id"], p["ticket_id"])
    owed = result != "going"
    db.execute("""update public.payments set payment_id = %s, fee_paise = %s, paid_at = now(), status = %s,
                  refund_reason = %s, fee_paid_by = %s where id = %s""",
               (entity.get("id"), entity.get("fee"), "refund_due" if owed else "paid", "no spot" if owed else None, "pbj" if owed else None, p["id"]))


WEBHOOK_MAX = 256 * 1024  # their messages are a few KB


async def signed_body(request: Request) -> bytes:
    """The message, once we know it's Razorpay's. Runs before a database connection is taken: there are only a few, and
    strangers sending slow or huge messages could otherwise use them all up."""
    signature = request.headers.get("x-razorpay-signature", "")
    if not payments.enabled() or not signature:
        raise HTTPException(400, "Bad signature")
    body = bytearray()
    async for part in request.stream():
        if len(body) + len(part) > WEBHOOK_MAX:
            raise HTTPException(413, "Too big")
        body += part
    if not payments.signed_by_razorpay(bytes(body), signature):
        raise HTTPException(400, "Bad signature")
    return bytes(body)


@router.post("/payments/razorpay/webhook")
async def razorpay_webhook(body: Annotated[bytes, Depends(signed_body)], db: Db) -> dict:  # signed_body first: see above
    """Razorpay tells us about money. Anyone can call this address, so nothing is believed without their signature."""
    data = json.loads(body)
    event = data.get("event", "")
    part = data.get("payload", {}).get("refund" if event.startswith("refund.") else "payment", {}).get("entity", {})
    if event == "payment.authorized":
        await run_in_threadpool(capture_if_held, db, part)
    else:
        await run_in_threadpool(record, db, event, part)
    await run_in_threadpool(db.commit)  # saved before we say OK: if it can't be, Razorpay calls again
    return {"ok": True}
