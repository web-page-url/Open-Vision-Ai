"""Local-first Second Brain / Document & Notes RAG (Plan 14 §2.1).

Uses a dedicated ``rag.db`` SQLite FTS5 index (isolated from ``daypilot.db`` and
``ultron.db``) with hard-coded secret/binary exclusions, incremental mtime+sha256
re-indexing, and mandatory ``ultron_safety.redact()`` on every returned snippet.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from ultron.core.paths import get_data_dir
from ultron.server import ultron_safety
from ultron.server.ultron_guard import check_ultron_request

MAX_FILE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_CHUNKS_TOTAL = 10_000
CHUNK_LINES = 30
CHUNK_OVERLAP = 5

ALLOWED_EXTS = frozenset(
    {".md", ".txt", ".rst", ".py", ".ts", ".tsx", ".json", ".toml", ".yaml", ".yml"}
)
EXCLUDED_DIRS = frozenset(
    {
        ".git",
        ".venv",
        "venv",
        "node_modules",
        "__pycache__",
        "dist",
        "build",
        ".mypy_cache",
    }
)
_SECRET_NAME_RE = re.compile(
    r"(^\.env(\.|$)|secret|credential|password|id_rsa|\.pem$|\.pfx$|\.p12$|\.key$)",
    re.I,
)

_DDL = """
CREATE TABLE IF NOT EXISTS rag_folders (
    folder TEXT PRIMARY KEY,
    added_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rag_files (
    path TEXT PRIMARY KEY,
    mtime REAL NOT NULL,
    sha256 TEXT NOT NULL,
    chunk_count INTEGER NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks USING fts5(
    path UNINDEXED,
    line_start UNINDEXED,
    line_end UNINDEXED,
    content,
    tokenize='porter unicode61'
);
"""

RAG_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "search_notes",
            "description": (
                "Search indexed local Markdown/notes/docs folders offline and return "
                "privacy-redacted snippets with exact file paths and line numbers."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Search query keywords.",
                    },
                    "folder": {
                        "type": "string",
                        "description": "Optional folder path substring filter.",
                    },
                    "top_k": {
                        "type": "integer",
                        "description": "Number of snippets (1-10, default 5).",
                    },
                },
                "required": ["query"],
            },
        },
    }
]


def _is_excluded_path(path: Path) -> bool:
    for part in path.parts:
        if part in EXCLUDED_DIRS:
            return True
    if _SECRET_NAME_RE.search(path.name):
        return True
    if path.suffix.lower() not in ALLOWED_EXTS:
        return True
    return False


def _fts_query(raw: str) -> str:
    tokens = re.findall(r"[A-Za-z0-9_]{2,}", raw or "")
    if not tokens:
        return ""
    return " OR ".join(f'"{t}"' for t in tokens[:12])


class LocalRAGIndex:
    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or (get_data_dir() / "rag.db")
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        with self._connect() as conn:
            conn.executescript(_DDL)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        return conn

    def list_folders(self) -> list[str]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT folder FROM rag_folders ORDER BY folder"
            ).fetchall()
            return [str(r["folder"]) for r in rows]

    def add_folder(self, folder: str | Path) -> str:
        resolved = str(Path(folder).expanduser().resolve())
        if not Path(resolved).is_dir():
            raise ValueError(f"Folder does not exist: {resolved}")
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT OR IGNORE INTO rag_folders(folder, added_at) VALUES (?, ?)",
                (resolved, datetime.now(timezone.utc).isoformat()),
            )
            conn.commit()
        return resolved

    def remove_folder(self, folder: str | Path) -> bool:
        resolved = str(Path(folder).expanduser().resolve())
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM rag_folders WHERE folder = ?", (resolved,))
            conn.execute("DELETE FROM rag_files WHERE path LIKE ?", (f"{resolved}%",))
            conn.execute("DELETE FROM rag_chunks WHERE path LIKE ?", (f"{resolved}%",))
            conn.commit()
            return cur.rowcount > 0

    def index_folder(self, folder: str | Path) -> dict[str, int]:
        root = Path(folder).expanduser().resolve()
        if not root.is_dir():
            raise ValueError(f"Folder does not exist: {root}")
        indexed = skipped = chunks_added = 0
        with self._lock, self._connect() as conn:
            total_chunks = int(
                conn.execute("SELECT COUNT(*) FROM rag_chunks").fetchone()[0]
            )
            for p in root.rglob("*"):
                if not p.is_file() or _is_excluded_path(p):
                    continue
                try:
                    st = p.stat()
                except OSError:
                    continue
                if st.st_size == 0 or st.st_size > MAX_FILE_BYTES:
                    skipped += 1
                    continue
                p_str = str(p)
                prev = conn.execute(
                    "SELECT mtime, sha256 FROM rag_files WHERE path = ?", (p_str,)
                ).fetchone()
                if prev is not None and abs(float(prev["mtime"]) - st.st_mtime) < 1e-3:
                    skipped += 1
                    continue
                raw_bytes = p.read_bytes()
                digest = hashlib.sha256(raw_bytes).hexdigest()
                if prev is not None and str(prev["sha256"]) == digest:
                    conn.execute(
                        "UPDATE rag_files SET mtime = ? WHERE path = ?",
                        (st.st_mtime, p_str),
                    )
                    skipped += 1
                    continue
                text = raw_bytes.decode("utf-8", errors="replace")
                lines = text.splitlines()
                conn.execute("DELETE FROM rag_chunks WHERE path = ?", (p_str,))
                file_chunks = 0
                step = max(1, CHUNK_LINES - CHUNK_OVERLAP)
                for i in range(0, len(lines), step):
                    if total_chunks >= MAX_CHUNKS_TOTAL:
                        break
                    block = "\n".join(lines[i : i + CHUNK_LINES]).strip()
                    if not block:
                        continue
                    conn.execute(
                        "INSERT INTO rag_chunks(path, line_start, line_end, content) "
                        "VALUES (?, ?, ?, ?)",
                        (p_str, i + 1, min(len(lines), i + CHUNK_LINES), block),
                    )
                    file_chunks += 1
                    chunks_added += 1
                    total_chunks += 1
                conn.execute(
                    """
                    INSERT INTO rag_files(path, mtime, sha256, chunk_count)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(path) DO UPDATE SET
                        mtime = excluded.mtime,
                        sha256 = excluded.sha256,
                        chunk_count = excluded.chunk_count
                    """,
                    (p_str, st.st_mtime, digest, file_chunks),
                )
                indexed += 1
            conn.commit()
        return {"indexed": indexed, "skipped": skipped, "chunks": chunks_added}

    def index_all(self) -> dict[str, int]:
        totals = {"indexed": 0, "skipped": 0, "chunks": 0}
        for folder in self.list_folders():
            if Path(folder).is_dir():
                res = self.index_folder(folder)
                for k in totals:
                    totals[k] += res[k]
        return totals

    def search(
        self, query: str, *, folder: str | None = None, top_k: int = 5
    ) -> list[dict[str, Any]]:
        fts = _fts_query(query)
        if not fts:
            return []
        limit = max(1, min(10, int(top_k)))
        with self._lock, self._connect() as conn:
            if folder:
                rows = conn.execute(
                    """
                    SELECT path, line_start, line_end, content, bm25(rag_chunks) AS rank
                    FROM rag_chunks
                    WHERE rag_chunks MATCH ? AND path LIKE ?
                    ORDER BY rank
                    LIMIT ?
                    """,
                    (fts, f"%{folder}%", limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT path, line_start, line_end, content, bm25(rag_chunks) AS rank
                    FROM rag_chunks
                    WHERE rag_chunks MATCH ?
                    ORDER BY rank
                    LIMIT ?
                    """,
                    (fts, limit),
                ).fetchall()
        results: list[dict[str, Any]] = []
        for r in rows:
            snippet = ultron_safety.redact(str(r["content"]))[:600]
            results.append(
                {
                    "path": str(r["path"]),
                    "line_start": int(r["line_start"]),
                    "line_end": int(r["line_end"]),
                    "snippet": snippet,
                    "score": round(-float(r["rank"]), 4),
                }
            )
        return results

    def stats(self) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            files = int(conn.execute("SELECT COUNT(*) FROM rag_files").fetchone()[0])
            chunks = int(conn.execute("SELECT COUNT(*) FROM rag_chunks").fetchone()[0])
            folders = int(
                conn.execute("SELECT COUNT(*) FROM rag_folders").fetchone()[0]
            )
        return {
            "db_path": str(self.db_path),
            "folders": folders,
            "files": files,
            "chunks": chunks,
        }


_DEFAULT_RAG: LocalRAGIndex | None = None


def get_local_rag() -> LocalRAGIndex:
    global _DEFAULT_RAG
    if _DEFAULT_RAG is None:
        _DEFAULT_RAG = LocalRAGIndex()
    return _DEFAULT_RAG


rag_router = APIRouter(prefix="/v1/ultron/rag", tags=["rag"])


class _FolderRequest(BaseModel):
    folder: str


@rag_router.get("/stats")
def rag_stats_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    rag = get_local_rag()
    return {**rag.stats(), "watched_folders": rag.list_folders()}


@rag_router.post("/folders")
def rag_add_folder_route(req: _FolderRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    rag = get_local_rag()
    try:
        resolved = rag.add_folder(req.folder)
        counts = rag.index_folder(resolved)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"folder": resolved, **counts}


@rag_router.delete("/folders")
def rag_remove_folder_route(
    request: Request, folder: str = Query(...)
) -> dict[str, Any]:
    check_ultron_request(request)
    removed = get_local_rag().remove_folder(folder)
    return {"removed": removed}


@rag_router.post("/reindex")
def rag_reindex_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    return get_local_rag().index_all()


@rag_router.get("/search")
def rag_search_route(
    request: Request,
    q: str = Query(..., min_length=1),
    folder: str | None = Query(default=None),
    top_k: int = Query(default=5, ge=1, le=10),
) -> dict[str, Any]:
    check_ultron_request(request)
    return {"results": get_local_rag().search(q, folder=folder, top_k=top_k)}
