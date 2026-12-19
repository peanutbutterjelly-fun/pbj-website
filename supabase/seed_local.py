"""Dummy data for the LOCAL copy of PBJ only (run with ./run_local.sh seed, while ./run_local.sh is running).

Accounts are made in the local sign-in service, events go into the local database the way the dashboard saves them, and tickets,
requests, chats, follows and picks go through the local server, so everything behaves as it would for real. Running it again
replaces the earlier dummy events. It refuses to touch anything that isn't on this computer.
"""

import json
import os
import secrets
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

import psycopg

SB, DB, SECRET, KEY, API = (os.environ[k] for k in ("SB_URL", "DB_URL", "SB_SECRET", "SB_KEY", "API_URL"))
for url in (SB, DB, API):
    if "127.0.0.1" not in url and "localhost" not in url:
        raise SystemExit(f"Refusing to seed: {url} is not on this computer.")

TODAY = datetime.now(timezone(timedelta(hours=5, minutes=30))).date()  # Mumbai
PASSWORD = secrets.token_urlsafe(24)  # only used by this run; people sign in with the emailed link

PEOPLE = [  # email, name, handle, badge, about
    ("host@pbj.test", "Asha Kulkarni", "asha", "pro", "Pottery and small gigs in Bandra."),
    ("planner@pbj.test", "Kabir Shah", "kabir", "sponty", "Last-minute plans around town."),
    ("member@pbj.test", "Riya Nair", "riya", "vibes", "Here for chai and good company."),
    ("meera@pbj.test", "Meera Iyer", "meera", "vibes", "Sketching the city."),
    ("arjun@pbj.test", "Arjun Rao", "arjun", "newbie", "New to Mumbai."),
    ("zoya@pbj.test", "Zoya Khan", "zoya", "vibes", "Weekend walker."),
    ("dev@pbj.test", "Dev Patil", "dev", "vibes", "Early riser."),
    ("nikhil@pbj.test", "Nikhil Joshi", "nikhil", "vibes", "Food first."),
]


def call(url, method="GET", token=None, body=None, key=None):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["apikey"] = key
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            raw = res.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        raise SystemExit(f"{method} {url} -> {err.code}: {err.read().decode()[:300]}") from None


def accounts(db):
    ids, tokens = {}, {}
    for email, name, handle, badge, about in PEOPLE:
        row = db.execute("select id from auth.users where email = %s", (email,)).fetchone()
        body = {"email": email, "password": PASSWORD, "email_confirm": True, "user_metadata": {"full_name": name}}
        if row:
            uid = str(row[0])
            call(f"{SB}/auth/v1/admin/users/{uid}", "PUT", token=SECRET, key=SECRET, body=body)
        else:
            uid = call(f"{SB}/auth/v1/admin/users", "POST", token=SECRET, key=SECRET, body=body)["id"]
        db.execute(
            "update public.profiles set full_name = %s, handle = %s, badge = %s, about = %s, city = 'Mumbai', onboarded_at = now() where id = %s",
            (name, handle, badge, about, uid),
        )
        ids[handle] = uid
        tokens[handle] = call(f"{SB}/auth/v1/token?grant_type=password", "POST", key=KEY, body={"email": email, "password": PASSWORD})["access_token"]
    return ids, tokens


def event(db, ids, host, slug, kind, title, category, venue, days, hour, about, qty=30, price=None):
    eid, date = "seed" + slug.replace("-", ""), (TODAY + timedelta(days=days)).isoformat()
    ticket = {"id": "t1", "type": "single" if price else "guest", "name": "Single Ticket" if price else "Guest Ticket", "paid": bool(price),
              "qty": str(qty), "enabled": True, "status": "Live", **({"price": str(price)} if price else {})}
    data = {"id": eid, "type": kind, "title": title, "category": category, "subs": [], "city": "Mumbai", "venueStatus": "Decided",
            "venue": venue, "dateFrom": date, "dateTo": date, "start": {"h": str(hour), "m": "00"}, "end": {"h": str(hour + 2), "m": "00"},
            "description": about, "terms": "", "images": [], "youtube": "", "tickets": [ticket],
            "organizers": [{"holder": next(p[1] for p in PEOPLE if p[2] == host)}], "step": 7, "reached": 7, "submitted": True}
    db.execute("insert into public.events (id, host_id, status, starts_on, ends_on, data) values (%s, %s, 'published', %s, %s, %s::jsonb)",
               (eid, ids[host], date, date, json.dumps(data)))
    return eid


def main():
    with psycopg.connect(DB, autocommit=True) as db:
        ids, tokens = accounts(db)
        db.execute("delete from public.events where id like 'seed%'")
        db.execute("delete from public.notifications where user_id = any(%s::uuid[])", (list(ids.values()),))
        db.execute("delete from public.featured where title like '%(dummy)'")

        clay = event(db, ids, "asha", "clay-night", "open", "Clay and Chai Night", "Workshop", "Pali Village Cafe, Bandra West", 5, 18,
                     "Make a wobbly mug, drink too much chai.")
        jazz = event(db, ids, "asha", "rooftop-jazz", "exclusive", "Rooftop Jazz Sunset", "Music", "Colaba rooftop", 9, 19,
                     "A small paid gig with a sea breeze.", qty=40, price=799)
        market = event(db, ids, "asha", "monsoon-market", "open", "Monsoon Flea Market", "Market", "Kala Ghoda", -6, 11,
                       "Prints, plants and pickles.")
        cycle = event(db, ids, "kabir", "sunrise-cycle", "guestlist", "Marine Drive Sunrise Cycle", "Outdoors", "Marine Drive", 2, 6,
                      "Easy ride, then cutting chai.", qty=3)
        sketch = event(db, ids, "kabir", "sketch-walk", "guestlist", "Fort Sketch Walk", "Art", "Horniman Circle", 4, 16,
                       "Bring any pen. No skill needed.", qty=6)
        crawl = event(db, ids, "kabir", "food-crawl", "guestlist", "Mohammed Ali Road Food Crawl", "Food", "Minara Masjid", 7, 20,
                      "Nobody has asked yet: try pressing I'm in.", qty=5)

    def ticket(who, eid, note=None):
        return call(f"{API}/api/events/{eid}/ticket", "PUT", token=tokens[who], body={"note": note} if note else {})

    def accept(host, eid, handle):
        guests = call(f"{API}/api/events/{eid}/guests", token=tokens[host])["guests"]
        t = next(g for g in guests if g["handle"] == handle)
        call(f"{API}/api/events/{eid}/guests/{t['ticket_id']}/accept", "POST", token=tokens[host])

    def update(host, chat_id, text):
        call(f"{API}/api/chats/{chat_id}/updates", "POST", token=tokens[host], body={"body": text})

    # An ordinary free event with a group chat
    chat = [ticket(w, clay) for w in ("riya", "meera", "zoya", "arjun")][0]["chat_id"]
    update("asha", chat, "We start at 6 sharp. Wear something you don't mind getting muddy.")
    with psycopg.connect(DB, autocommit=True) as db:  # a past event takes no new asks, so these tickets go straight in
        for w in ("riya", "dev"):
            db.execute("insert into public.tickets (event_id, user_id, status) values (%s, %s, 'going')", (market, ids[w]))

    # A full Sponty plan: three accepted, two on the waiting list
    for w in ("riya", "dev", "zoya"):
        ticket(w, cycle, "I have my own bike.")
        accept("kabir", cycle, w)
    ticket("meera", cycle, "Can rent one there.")
    ticket("arjun", cycle)
    mine = call(f"{API}/api/events/{cycle}/rsvp", token=tokens["riya"])["me"]["chat_id"]
    update("kabir", mine, "Meet at the NCPA end at 5:50. Lights on your bikes please.")

    # A Sponty plan with requests waiting for the planner
    ticket("meera", sketch, "I'll bring spare pens.")
    ticket("arjun", sketch, "First time, is that okay?")
    ticket("nikhil", sketch)

    for them in ("asha", "kabir", "meera"):
        call(f"{API}/api/people/{them}/follow", "PUT", token=tokens["riya"])
    call(f"{API}/api/events/{jazz}/reaction", "PUT", token=tokens["riya"], body={"kind": "curious"})
    call(f"{API}/api/events/{clay}/reaction", "PUT", token=tokens["riya"], body={"kind": "love"})
    call(f"{API}/api/events/{market}/attendance", "PUT", token=tokens["riya"], body={"mood": "loved", "note": "The pickle stall wins."})

    with psycopg.connect(DB, autocommit=True) as db:
        db.execute("insert into public.featured (kind, title, event_ids, position) values ('highlight', 'PBJ pick (dummy)', %s, 0)", ([clay],))
        db.execute("insert into public.featured (kind, title, event_ids, position) values ('list', 'This week (dummy)', %s, 1)", ([cycle, sketch, crawl],))

    print("\nDummy data is in. Sign in with one of these (the email arrives at http://127.0.0.1:54324):")
    print("  planner@pbj.test  Kabir, Sponty planner: requests waiting, a waiting list, door check-in")
    print("  host@pbj.test     Asha, host: events with a group chat, a paid event")
    print("  member@pbj.test   Riya, member: chats, notifications, follows, picks")


main()
