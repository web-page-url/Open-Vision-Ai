"""Quiet-hours-aware, idempotent reminder scheduler & client dispatcher.

Two cleanly separated operations:
1. ``materialize_daily_reminders(repo)`` — run by the 60s server background
   task. Produces deterministic daily reminders (protected anchors, 17:30
   office shutdown, 21:00 evening review, due commitments) with unique
   ``idempotency_key``s and suppresses pending jobs during quiet hours.
   Never consumes reminders before a client polls them.
2. ``dispatch_due_jobs(repo)`` — run by ``GET /v1/daypilot/reminders/due``
   (Browser & Windows Desktop Orb) to claim due reminders once (max 1 overdue
   nudge) until acknowledged via ``ack_reminder()``.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ultron.daypilot import DEFAULT_USER_ID
from ultron.daypilot.models import ReminderJob
from ultron.daypilot.schedule import local_today_str, resolve_tz
from ultron.daypilot.sleep import is_in_quiet_hours, parse_hhmm


def _local_hhmm(tz_name: str, now_utc: datetime) -> str:
    return now_utc.astimezone(resolve_tz(tz_name)).strftime("%H:%M")


def _local_time_to_utc_iso(local_date: str, hhmm: str, tz_name: str) -> str:
    hh, mm = divmod(parse_hhmm(hhmm), 60)
    y, m, d = (int(p) for p in local_date.split("-"))
    dt_local = datetime(y, m, d, hh, mm, tzinfo=resolve_tz(tz_name))
    return dt_local.astimezone(timezone.utc).isoformat()


def enqueue_reminder(
    repo: Any,
    *,
    idempotency_key: str,
    title: str,
    body: str,
    scheduled_for_utc: str,
    user_id: str = DEFAULT_USER_ID,
) -> ReminderJob:
    """Insert a reminder idempotently (duplicate idempotency_key is a no-op)."""
    return repo.enqueue_reminder_row(
        idempotency_key=idempotency_key,
        title=title,
        body=body,
        scheduled_for_utc=scheduled_for_utc,
        user_id=user_id,
    )


def materialize_daily_reminders(
    repo: Any,
    *,
    now_utc: datetime | None = None,
    user_id: str = DEFAULT_USER_ID,
) -> int:
    """Enqueue today's deterministic reminders & suppress quiet-hour pending jobs.

    Safe to call every 60 seconds: idempotency keys guarantee zero duplicates,
    and pending reminders remain ``pending`` for clients to claim.
    """
    now = now_utc or datetime.now(timezone.utc)
    settings = repo.get_settings(user_id)
    tz_name = settings.timezone
    today = local_today_str(tz_name, now_utc=now)
    created = 0

    daily_specs = [
        (
            f"office-shutdown:{today}",
            "17:30 Office Shutdown",
            "Close open work loops cleanly and transition to family at 18:00.",
            "17:30",
        ),
        (
            f"evening-review:{today}",
            "21:00 Evening Review",
            "Capture today's wins and prepare tomorrow's calm handoff.",
            "21:00",
        ),
        (
            f"wind-down:{today}",
            "Bedtime Wind-Down",
            f"Protect your {settings.bedtime_hhmm} bedtime for recovery.",
            "21:55",
        ),
    ]
    for key, title, body, hhmm in daily_specs:
        enqueue_reminder(
            repo,
            idempotency_key=key,
            title=title,
            body=body,
            scheduled_for_utc=_local_time_to_utc_iso(today, hhmm, tz_name),
            user_id=user_id,
        )
        created += 1

    # Due personal commitments (09:00 local reminder)
    for c in repo.list_commitments(user_id):
        if c.status == "pending" and c.due_date == today:
            enqueue_reminder(
                repo,
                idempotency_key=f"commitment:{c.id}:{today}",
                title=f"Commitment due: {c.title}",
                body=f"Category: {c.category}",
                scheduled_for_utc=_local_time_to_utc_iso(today, "09:00", tz_name),
                user_id=user_id,
            )
            created += 1

    if is_in_quiet_hours(
        _local_hhmm(tz_name, now),
        settings.quiet_start_hhmm,
        settings.quiet_end_hhmm,
    ):
        repo.suppress_quiet_reminders(now.isoformat(), user_id=user_id)

    return created


def dispatch_due_jobs(
    repo: Any,
    *,
    now_utc: datetime | None = None,
    user_id: str = DEFAULT_USER_ID,
) -> tuple[list[ReminderJob], bool]:
    """Claim due reminders for a polling client (Browser or Desktop Orb).

    Respects quiet hours (22:00-06:15) and enforces max-1 overdue nudge.
    """
    now = now_utc or datetime.now(timezone.utc)
    now_iso = now.isoformat()
    settings = repo.get_settings(user_id)
    local_hhmm = _local_hhmm(settings.timezone, now)
    quiet = is_in_quiet_hours(
        local_hhmm, settings.quiet_start_hhmm, settings.quiet_end_hhmm
    )
    if quiet:
        repo.suppress_quiet_reminders(now_iso, user_id=user_id)
        return [], True

    due = repo.claim_due_reminders(now_iso, user_id=user_id)
    return due, False


def ack_reminder(
    repo: Any,
    reminder_id: str,
    *,
    user_id: str = DEFAULT_USER_ID,
) -> ReminderJob:
    """Acknowledge a delivered reminder so it is never re-shown."""
    return repo.ack_reminder_row(reminder_id, user_id=user_id)
