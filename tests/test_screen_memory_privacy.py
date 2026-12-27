"""Tests for Plan 14 Phase 2.3: Opt-In Screen & App Memory privacy controls."""

from __future__ import annotations

import time
from pathlib import Path

from ultron.server.screen_memory import ScreenMemoryStore, is_sensitive_window


def test_default_off_denylist_redaction_and_wipe(tmp_path: Path) -> None:
    store = ScreenMemoryStore(tmp_path / "screen_memory.db")
    assert store.is_enabled() is False
    # Recording while disabled is a no-op
    assert (
        store.record("Code.exe", "Open-Ultron — VS Code", "working on Plan 14")
        is False
    )

    store.set_enabled(True)
    assert is_sensitive_window("1Password.exe", "Vault") is True
    assert is_sensitive_window("msedge.exe", "HDFC NetBanking - InPrivate") is True
    assert store.record("Bitwarden.exe", "Unlocked Vault", "secret") is False
    assert (
        store.record("msedge.exe", "Sign in - Google Accounts", "otp 123456") is False
    )

    # Normal dev window is recorded with secrets redacted
    assert (
        store.record(
            "Code.exe",
            "ultron_brain.py — Open-Ultron",
            "token sk-1234567890abcdefghijklmnop",
            ts=time.time(),
        )
        is True
    )
    rows = store.recent(hours=2)
    assert len(rows) == 1
    assert "sk-1234567890abcdefghijklmnop" not in rows[0]["snippet"]

    # 1-click wipe clears all rows
    assert store.wipe() == 1
    assert store.recent(hours=2) == []
