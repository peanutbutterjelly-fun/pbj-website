"""Taking and returning money through Razorpay. Everything here is off until its three keys are set (config.py).

How it works: an accepted guest asks to pay, we make a Razorpay order for the amount worked out here (never one sent by
the browser), Razorpay's checkout takes the money, and Razorpay then calls our webhook. Only that signed call confirms a
spot. Refunds that are owed are sent every few minutes, each with a key so a retry can never pay twice.
"""

import base64
import hashlib
import hmac
import json
import logging
import re
import urllib.request
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from psycopg import Connection

from app.config import get_settings

log = logging.getLogger(__name__)
API = "https://api.razorpay.com/v1"
TRIES = 10  # after this many failures a refund is left for a person to sort out


def enabled() -> bool:
    s = get_settings()
    return bool(s.razorpay_key_id and s.razorpay_key_secret and s.razorpay_webhook_secret)


def signed_by_razorpay(body: bytes, signature: str) -> bool:
    secret = get_settings().razorpay_webhook_secret
    return bool(secret) and hmac.compare_digest(hmac.new(secret.encode(), body, hashlib.sha256).hexdigest().encode(), signature.encode())


def call(path: str, body: dict, headers: dict | None = None) -> dict:
    s = get_settings()
    login = base64.b64encode(f"{s.razorpay_key_id}:{s.razorpay_key_secret}".encode()).decode()
    req = urllib.request.Request(API + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": f"Basic {login}", "Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=15) as res:
        return json.loads(res.read())


def amount_paise(ticket: dict) -> int:
    """The ticket's price plus its GST, the same sum the website shows."""
    try:
        price = Decimal(str(ticket.get("price")).strip())
        gst = sum(Decimal(n) for n in re.findall(r"\d+(?:\.\d+)?(?=%)", str(ticket.get("gst") or "")))
        paise = (price * (100 + gst)).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        return int(paise) if 0 <= paise <= 2_147_483_647 else 0  # the ledger's column holds no more
    except ArithmeticError:  # not a number, endless, or far too big
        return 0


def send_refunds(db: Connection) -> int:
    if not enabled():
        return 0
    sent = 0
    due = db.execute("select id, payment_id, amount_paise, attempts from public.payments where status = 'refund_due' "
                     "order by id limit 50 for update skip locked").fetchall()
    for p in due:
        try:
            r = call(f"/payments/{p['payment_id']}/refund", {"amount": p["amount_paise"]}, {"X-Refund-Idempotency": f"pbj-refund-{p['id']}"})
        except Exception:
            log.exception("Refund %s didn't go through", p["id"])
            db.execute("update public.payments set attempts = attempts + 1, status = %s where id = %s",
                       ("refund_failed" if p["attempts"] + 1 >= TRIES else "refund_due", p["id"]))
            continue
        db.execute("update public.payments set status = 'refund_sent', refund_id = %s where id = %s", (r.get("id"), p["id"]))
        sent += 1
    return sent
