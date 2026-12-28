"""Collects every route group under /api. Add new route files here."""

from fastapi import APIRouter

from app.api.routes import activity, admin, after_event, chat_talk, chats, comments, community, events, feedback, health, host_pages, me, mine, payments, people, posts, signals

api_router = APIRouter(prefix="/api")
api_router.include_router(health.router)
api_router.include_router(me.router)
api_router.include_router(people.router)
api_router.include_router(host_pages.router)
api_router.include_router(host_pages.me_router)
api_router.include_router(events.router)
api_router.include_router(payments.router)
api_router.include_router(after_event.router)
api_router.include_router(chats.router)
api_router.include_router(chat_talk.router)
api_router.include_router(mine.router)
api_router.include_router(community.router)
api_router.include_router(admin.router)
api_router.include_router(activity.router)
api_router.include_router(comments.router)
api_router.include_router(feedback.router)
api_router.include_router(signals.router)
api_router.include_router(posts.router)
