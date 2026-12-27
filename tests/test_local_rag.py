"""Tests for Plan 14 Phase 2.1: Second Brain / Local Document RAG."""

from __future__ import annotations

import time
from pathlib import Path

from ultron.memory.local_rag import LocalRAGIndex


def test_rag_indexes_markdown_excludes_secrets_and_redacts(tmp_path: Path) -> None:
    docs = tmp_path / "vault"
    docs.mkdir()
    (docs / "plan12.md").write_text(
        "# Plan 12 Theme Engine\n\nWe chose 10 dark presets and 2 light presets.\n"
        "API key leak test: sk-1234567890abcdefghijklmnop\n",
        encoding="utf-8",
    )
    (docs / ".env").write_text(
        "SECRET_TOKEN=super_secret_env_value\n", encoding="utf-8"
    )
    (docs / "my_secret_keys.txt").write_text("top secret password\n", encoding="utf-8")

    rag = LocalRAGIndex(tmp_path / "rag.db")
    rag.add_folder(docs)
    counts = rag.index_all()
    assert counts["indexed"] == 1

    # Incremental second run skips unchanged file
    counts2 = rag.index_all()
    assert counts2["indexed"] == 0 and counts2["skipped"] == 1

    t0 = time.perf_counter()
    hits = rag.search("dark presets theme")
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert elapsed_ms < 200
    assert len(hits) == 1
    assert hits[0]["path"].endswith("plan12.md")
    assert hits[0]["line_start"] == 1
    assert "sk-1234567890abcdefghijklmnop" not in hits[0]["snippet"]

    # Excluded secret files never appear
    assert rag.search("super_secret_env_value") == []
    assert rag.search("top secret password") == []
