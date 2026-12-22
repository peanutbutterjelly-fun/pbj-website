# PBJ backend

The server for PeanutButterJelly.fun, built with [FastAPI](https://fastapi.tiangolo.com/) (Python): accounts and profiles, tickets and waiting lists, group chats with questions and doubts, posts and comments, notifications and reminders, postponing, after-event thanks, and the back office.

## Run it

**Use `../run_local.sh` (at the repo root).** It starts a local database and sign-in (Supabase in Docker), this server and the website together, and touches nothing live. `./run_local.sh seed` fills it with dummy data; `./run_local.sh check` must pass before a PR.

Never point local development at the live Supabase (AGENTS.md). Running uvicorn by hand works too, but only with a local `DATABASE_URL` — `.env.example` deliberately has no real addresses to copy.

Once running, http://localhost:8000/api/health should say `{"status":"ok"}`; http://localhost:8000/docs is the interactive API page (only when `API_DOCS=true` is in your `.env`; it is always off on the live server).

## Routes so far

- `POST /api/feedback` with `{"body": "…"}` (login needed, 2000 characters at most, 5 an hour): for the Send feedback screen in Settings. Staff read it at `GET /api/admin/feedback`.
- `GET /api/health`: the server is up.
- `GET /api/health/db`: the server can reach the database.
- `GET /api/me` and `PATCH /api/me`: the logged-in person's profile. Send the Supabase login token as `Authorization: Bearer <token>`. They can change `full_name`, `avatar_url` (only a photo they uploaded to their own `images/<account id>/profile/` folder), `city`, `phone`, `host_kind`, `link`, `about`, `wants_call`, `handle` (unique, saved in lowercase), `instagram`, `youtube`, `x_handle`, `badge` (`vibes`, `sponty`, `newbie` or `pro`) and `birthday`. Sending `"onboarded": true` marks the welcome steps as done (the dashboard asks for them until then). `role` and the team-given badge `exclusive` can't be changed here.
- `DELETE /api/me` with `{"confirm": "DELETE"}`: deletes the logged-in person's account for good, and everything linked to it (profile, events they host with their tickets and chats, their tickets and messages, sign-ups they sent while signed in). The website removes their photos from storage first.
- `GET /api/people/{handle}`: anyone's public profile, no login needed: handle, name, photo, city, badge, about, Instagram, YouTube, X and when they joined. Never their email, phone, birthday, role or welcome answers.
- **Profile activity** (`app/api/routes/activity.py`, login needed unless noted; everyone only ever changes their own):
  - `PUT` / `DELETE /api/people/{handle}/follow`; `GET /api/people/{handle}/follows` (counts, no login needed); `GET /api/me/following`.
  - `PUT` / `DELETE /api/events/{id}/reaction` with `{"kind": "love" | "like" | "curious"}`; `GET /api/me/reactions`.
  - `GET` / `POST /api/me/lists`, `PATCH` / `DELETE /api/me/lists/{list_id}`, `PUT` / `DELETE /api/me/lists/{list_id}/events/{id}` (up to 20 lists, 200 events each).
  - `PUT` / `DELETE /api/events/{id}/attendance` ("I went", once the event has started) with an optional mood and note; `GET /api/me/attendances`; `GET /api/people/{handle}/attended` follows the person's `attended_visibility` (set it with `PATCH /api/me`: public, followers or private).
  - `GET /api/events/{id}/recap` (anyone, for listed events); `PUT` / `DELETE` by the event's host only, once it has started; photos must be the host's own uploads in `images/<id>/events/`.
  - Only events the person may see count: listed and not hidden by staff, or their own.
- **Posts** (`app/api/routes/posts.py`, login needed for everything): `POST /api/posts` (20 an hour), `GET /api/posts?feed=foryou|friends` (`&before=<created_at>` for older ones), `GET /api/posts/{id}`, `PATCH` / `DELETE /api/posts/{id}` (the author only), `GET /api/people/{handle}/posts`. Kinds: `went`, `going`, `host`, `plan`; "I'm hosting" and "Sponty plan" posts must point at the author's own listed event (the website makes it first). Photos must be the author's own uploads in `images/<id>/posts/` (3 at most), links https only. A private profile's posts and posts staff took down are seen only by their author. Comments use `post:<id>` (comments.py). Followers hear about a post once (the Friends switch, 3 posts a day at most). Staff: `GET /api/admin/posts`, `POST /api/admin/posts/{id}/hide` / `unhide`.
- Tickets (free RSVPs) for the events hosts make in the dashboard. Guests can ask only while an event is `published` and its last day hasn't passed (Mumbai time), and only for its free tickets (their quantities are the spots). A Sponty plan (`guestlist`) makes a request the planner accepts or declines (never let in by itself), unless the planner switched on auto-approve (first come, first served). A full Sponty plan takes asks onto a waiting list, in order; when a spot frees, the next in line is let in (auto-approve) or becomes a request. Other events give the ticket at once, and say "full" when there are no spots.
  - `GET /api/events/{id}/rsvp`: spots left, how many are waiting, whether it takes asks now, and (signed in) my ticket, chat and place in the waiting list.
  - `PUT /api/events/{id}/ticket` (optional `{"note": "…"}`) and `DELETE /api/events/{id}/ticket`: ask for or give back a ticket (or leave the waiting list).
  - For the host only: `GET /api/events/{id}/guests`, then `POST /api/events/{id}/guests/{ticket_id}/accept`, `/decline` or `/remove`. Accepting needs a listed (`published`, `coming` or `soldout`) event that hasn't happened. `PUT /api/events/{id}/auto-approve` with `{"on": true}` switches first come, first served on (Sponty plans only; people already waiting are let in, oldest first).
  - At the door, for the host only: `POST` / `DELETE /api/events/{id}/guests/{ticket_id}/check-in` ticks a guest in or out, and `POST /api/events/{id}/check-in` with `{"code": "AB12CD34"}` checks in by the code on their ticket.
  - `GET /api/me/tickets`: my tickets, requests and waiting-list spots (cancelled events stay, with their status), with the door code once I'm going.
  - `GET /api/me/notifications` (newest first, with the unread count) and `POST /api/me/notifications/read` (optional `{"ids": [...]}`, else all): what happened to my asks and my plans. Only ever your own.
- Group chats (one per event, opened when the first guest gets in; only the host posts): `GET /api/me/chats`, `GET /api/chats/{id}` (`?after=<message id>` for newer ones), `POST /api/chats/{id}/read`, `PUT /api/chats/{id}/hidden` with `{"hidden": false}` (show my first name to the others going; everyone starts hidden, the host always sees everyone), and for the host `POST /api/chats/{id}/updates` with `{"body": "…"}`. People are shown by name, handle and photo, never by account id.
- The events themselves are made, edited, published and cancelled in the dashboard, straight through Supabase (not through these routes).
- **Chat questions and doubts** (`chat_talk.py`): the host asks quick questions members answer; members send the host private doubts.
- **Postpone** (`events.py` + the `tell_event_postponed` trigger): moving a date tells the chat and asks each guest "can you still come?".
- **After the event** (`after_event.py`): a one-time thank-you to those who came, within 30 days.
- **Comments** (`comments.py`): on events and posts, with replies and author notifications.
- **Host pages** (`host_pages.py`): a host's public rating, gallery and reviews.
- **Community & signals** (`community.py`, `signals.py`): leads forms and the event-interest counters.
- **Back office** (`admin.py`): staff-only moderation, people, events, reports and broadcasts, behind its own login.

The backend connects to the database as its owner, so Supabase's row level security doesn't protect it: every route must check who is asking (`LoggedIn` in `app/auth.py`). Database changes live in `../supabase/migrations/` (see `../supabase/README.md`).

## Test it

```bash
pytest
```

The ticket, chat and profile database tests start a throwaway Postgres (the `pgserver` package in `requirements-dev.txt`) and apply every migration in `../supabase/migrations/` first.

## Where it runs

On Railway: project **pbj-backend**, service **api**, Singapore region (the closest to Mumbai).
- Live: https://api-production-bb76bfb9.up.railway.app/api/health
- Deploys automatically when a `feat(backend)`, `fix(backend)` or `chore(backend)` PR is merged into `main` (see `.github/workflows/deploy-backend.yml`). To deploy `main` by hand: GitHub → Actions → Deploy backend → Run workflow.
- `railway.json` holds the Railway settings (region, health check, restarts). `railpack.json` holds the start command.
- Settings and secrets (like `ENVIRONMENT`) are set in Railway under the **api** service's Variables, never in code.

## Layout

```
backend/
  app/
    main.py          # creates the app, CORS, mounts routes
    config.py        # settings from environment / .env
    db.py            # database connection pool
    auth.py          # checks Supabase login tokens
    api/
      router.py      # gathers all routes under /api
      routes/
        health.py    # GET /api/health, /api/health/db
        me.py        # GET/PATCH /api/me
        people.py    # GET /api/people/{handle}
        events.py    # tickets and the host's guest list
        chats.py     # group chats
        mine.py      # GET /api/me/tickets, /api/me/chats, /api/me/notifications
  tests/             # pytest tests
  railway.json           # Railway settings (region, health check)
  railpack.json          # how Railway starts the server
  requirements.txt       # what the server needs
  requirements-dev.txt   # plus testing tools
  .env.example           # copy to .env for local settings
```

To add a feature, make a new file in `app/api/routes/`, then include it in `app/api/router.py`.
