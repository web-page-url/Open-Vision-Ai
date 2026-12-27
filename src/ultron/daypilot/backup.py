"""Online SQLite `.backup()`, restore verification, and portable exports.

- Online backup via ``sqlite3.Connection.backup()`` into ``<data_dir>/backups/``
- Unique filenames (timestamp + 4-char hex) so rapid manual backups never collide
- Timezone-aware ``maybe_run_daily_backup()`` (fixes IST vs UTC 00:00-05:30 storm)
- True tiered retention: 14 daily snapshots + 4 weekly snapshots
- 1-click restore verification (temp DB integrity + FK check + row counts)
- Full-table JSON & Markdown stdlib exports + optional AES-256-GCM (``DPENC1``)
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import sqlite3
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ultron.daypilot.models import BackupLog
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.daypilot.schedule import (
    local_today_str,
    utc_iso_to_local_date,
    utc_now_iso,
)

_ENC_MAGIC = b"DPENC1"
_TRACKED_TABLES = (
    "dp_settings",
    "dp_tasks",
    "dp_commitments",
    "dp_time_blocks",
    "dp_video_projects",
    "dp_goals",
    "dp_habits",
    "dp_focus_sessions",
)


def default_backup_dir(repo: SQLiteDayPilotRepo) -> Path:
    d = repo.db_path.parent / "backups"
    d.mkdir(parents=True, exist_ok=True)
    return d


def run_sqlite_backup(
    repo: SQLiteDayPilotRepo,
    backup_dir: Path | None = None,
) -> BackupLog:
    """Create a consistent online SQLite snapshot and record it in dp_backup_logs."""
    target_dir = backup_dir or default_backup_dir(repo)
    target_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    suffix = uuid.uuid4().hex[:4]
    dest = target_dir / f"daypilot-{stamp}-{suffix}.db"

    with repo._conn() as src_conn:  # noqa: SLF001
        dst_conn = sqlite3.connect(str(dest))
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()

    verified, _ = verify_restore_backup(dest)
    size_bytes = dest.stat().st_size
    log = repo.record_backup_log(
        backup_path=str(dest), size_bytes=size_bytes, verified=verified
    )
    prune_backups(target_dir, keep_daily=14, keep_weekly=4)
    return log


def prune_backups(
    backup_dir: Path,
    *,
    keep_daily: int = 14,
    keep_weekly: int = 4,
) -> int:
    """Tiered retention: newest snapshot per day (14d) + per ISO week (4w)."""
    files = sorted(
        backup_dir.glob("daypilot-*.db"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    keep: set[Path] = set()
    seen_days: set[str] = set()
    seen_weeks: set[tuple[int, int]] = set()

    for f in files:
        dt = datetime.fromtimestamp(f.stat().st_mtime, tz=timezone.utc)
        day_key = dt.strftime("%Y-%m-%d")
        iso = dt.isocalendar()
        wk_key = (iso.year, iso.week)
        if day_key not in seen_days and len(seen_days) < keep_daily:
            seen_days.add(day_key)
            keep.add(f)
        elif wk_key not in seen_weeks and len(seen_weeks) < keep_weekly:
            seen_weeks.add(wk_key)
            keep.add(f)

    # Always keep the newest 2 files even if taken on the same day
    for f in files[:2]:
        keep.add(f)

    removed = 0
    for f in files:
        if f not in keep:
            try:
                f.unlink()
                removed += 1
            except OSError:
                pass
    return removed


def verify_restore_backup(backup_path: Path) -> tuple[bool, dict[str, int]]:
    """Restore snapshot into a temp SQLite file and verify integrity + FK + rows."""
    if not backup_path.exists():
        raise FileNotFoundError(f"Backup not found: {backup_path}")
    counts: dict[str, int] = {}
    with tempfile.TemporaryDirectory() as tmp:
        restored = Path(tmp) / "verify_restore.db"
        src = sqlite3.connect(str(backup_path))
        dst = sqlite3.connect(str(restored))
        try:
            src.backup(dst)
        finally:
            src.close()
        try:
            dst.execute("PRAGMA foreign_keys=ON;")
            integrity = dst.execute("PRAGMA integrity_check;").fetchone()[0]
            fk_errors = dst.execute("PRAGMA foreign_key_check;").fetchall()
            for tbl in _TRACKED_TABLES:
                counts[tbl] = int(
                    dst.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
                )
            ok = integrity == "ok" and len(fk_errors) == 0
            return ok, counts
        finally:
            dst.close()


def restore_backup_into_repo(
    repo: SQLiteDayPilotRepo, backup_path: Path
) -> dict[str, int]:
    """Restore a verified snapshot over the active repository DB."""
    ok, counts = verify_restore_backup(backup_path)
    if not ok:
        raise ValueError("Backup failed integrity or foreign-key verification")
    with repo._lock:  # noqa: SLF001
        src = sqlite3.connect(str(backup_path))
        dst = sqlite3.connect(str(repo.db_path))
        try:
            src.backup(dst)
        finally:
            src.close()
            dst.close()
    return counts


def maybe_run_daily_backup(
    repo: SQLiteDayPilotRepo,
    *,
    now_utc: datetime | None = None,
    backup_dir: Path | None = None,
) -> BackupLog | None:
    """Run at most one automatic backup per local calendar day (IST-safe)."""
    tz_name = repo.get_settings().timezone
    today_local = local_today_str(tz_name, now_utc=now_utc)
    logs = repo.list_backup_logs()
    if logs:
        last_local = utc_iso_to_local_date(logs[0].created_at, tz_name)
        if last_local == today_local:
            return None
    return run_sqlite_backup(repo, backup_dir=backup_dir)


def _dump_repo_dict(repo: SQLiteDayPilotRepo) -> dict[str, Any]:
    return {
        "exported_at_utc": utc_now_iso(),
        "settings": repo.get_settings().model_dump(),
        "tasks": [t.model_dump() for t in repo.list_tasks()],
        "commitments": [c.model_dump() for c in repo.list_commitments()],
        "blocks": [b.model_dump() for b in repo.list_blocks()],
        "channels": [c.model_dump() for c in repo.list_channels()],
        "videos": [v.model_dump() for v in repo.list_videos()],
        "goals": [g.model_dump() for g in repo.list_goals()],
        "learning": [li.model_dump() for li in repo.list_learning()],
        "habits": [h.model_dump() for h in repo.list_habits()],
        "habit_logs": [hl.model_dump() for hl in repo.list_habit_logs()],
        "energy_logs": [e.model_dump() for e in repo.list_energy_logs()],
        "focus_sessions": [f.model_dump() for f in repo.list_focus_sessions()],
        "distractions": [d.model_dump() for d in repo.list_distractions()],
        "daily_checkins": [c.model_dump() for c in repo.list_checkins()],
        "chat_messages": [m.model_dump() for m in repo.list_chat_messages()],
        "reminder_jobs": [r.model_dump() for r in repo.list_reminders()],
    }


def export_snapshot(
    repo: SQLiteDayPilotRepo,
    *,
    fmt: str = "json",
    passphrase: str | None = None,
) -> tuple[str, str]:
    """Export DayPilot data as ``json``, ``markdown``, or ``encrypted``."""
    data = _dump_repo_dict(repo)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")

    if fmt == "json":
        return f"daypilot-export-{stamp}.json", json.dumps(data, indent=2)

    if fmt == "markdown":
        lines = [
            f"# DayPilot Export ({stamp})",
            "",
            f"- Tasks: {len(data['tasks'])}",
            f"- Commitments: {len(data['commitments'])}",
            f"- Video Projects: {len(data['videos'])}",
            f"- Goals: {len(data['goals'])}",
            f"- Focus Sessions: {len(data['focus_sessions'])}",
            "",
            "## Tasks",
        ]
        for t in data["tasks"]:
            mark = "x" if t["status"] == "done" else " "
            lines.append(
                f"- [{mark}] ({t['pillar']}) {t['title']} — {t['estimated_min']}m"
            )
        lines.append("\n## Commitments")
        for c in data["commitments"]:
            lines.append(f"- [{c['status']}] ({c['category']}) {c['title']}")
        lines.append("\n## YouTube Projects")
        for v in data["videos"]:
            lines.append(f"- [{v['stage']}] {v['title']} ({v['format']})")
        return f"daypilot-export-{stamp}.md", "\n".join(lines)

    if fmt == "encrypted":
        if not passphrase or len(passphrase) < 8:
            raise ValueError("Passphrase must be at least 8 characters.")
        try:
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        except ImportError as exc:
            raise RuntimeError("cryptography_missing") from exc

        salt = os.urandom(16)
        nonce = os.urandom(12)
        key = hashlib.scrypt(
            passphrase.encode("utf-8"),
            salt=salt,
            n=2**14,
            r=8,
            p=1,
            dklen=32,
        )
        plaintext = json.dumps(data).encode("utf-8")
        ciphertext = AESGCM(key).encrypt(nonce, plaintext, _ENC_MAGIC)
        envelope = base64.b64encode(_ENC_MAGIC + salt + nonce + ciphertext).decode(
            "ascii"
        )
        return f"daypilot-export-{stamp}.dpenc", envelope

    raise ValueError(f"Unsupported export format: {fmt}")


def decrypt_snapshot(envelope_b64: str, passphrase: str) -> dict[str, Any]:
    """Decrypt a ``DPENC1`` AES-256-GCM export envelope."""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    raw = base64.b64decode(envelope_b64.encode("ascii"))
    if not raw.startswith(_ENC_MAGIC):
        raise ValueError("Invalid encrypted backup header")
    salt = raw[6:22]
    nonce = raw[22:34]
    ciphertext = raw[34:]
    key = hashlib.scrypt(
        passphrase.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    plaintext = AESGCM(key).decrypt(nonce, ciphertext, _ENC_MAGIC)
    return json.loads(plaintext.decode("utf-8"))
