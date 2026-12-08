"""Send feedback: POST /api/feedback saves a signed-in member's message for the team (read at GET /api/admin/feedback)."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from pydantic import BaseModel, Field

from app.auth import LoggedIn
from app.db import get_db

router = APIRouter(tags=["feedback"])
Db = Annotated[Connection, Depends(get_db)]
HOURLY = 5  # per person, so one account can't flood the inbox


class FeedbackIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


@router.post("/feedback", status_code=201)
def send_feedback(body: FeedbackIn, user: LoggedIn, db: Db) -> dict:
    text = body.body.strip()
    if not text:
        raise HTTPException(422, "Write something first")
    db.execute("select 1 from public.profiles where id = %s for update", (user.id,))  # one at a time, so the limit holds
    sent = db.execute("select count(*) as n from public.feedback where user_id = %s and created_at > now() - interval '1 hour'",
                      (user.id,)).fetchone()["n"]
    if sent >= HOURLY:
        raise HTTPException(429, "That's a lot of feedback. Try again in an hour.")
    db.execute("insert into public.feedback (user_id, body) values (%s, %s)", (user.id, text))
    return {"ok": True}
