"""Tests for the /v1/connectors/upload document ingestion router."""

from __future__ import annotations

import builtins
import io
from typing import Any, List

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.server import upload_router


class _FakeStore:
    """In-memory stand-in for KnowledgeStore."""

    def __init__(self) -> None:
        self.records: List[dict[str, Any]] = []

    def store(self, content: str, **kwargs: Any) -> None:
        self.records.append({"content": content, **kwargs})


@pytest.fixture
def upload_client(monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, _FakeStore]:
    store = _FakeStore()
    monkeypatch.setattr(upload_router, "_get_store", lambda: store)
    app = FastAPI()
    app.include_router(upload_router.router)
    return TestClient(app), store


# ---------------------------------------------------------------------------
# _chunk_text & helpers
# ---------------------------------------------------------------------------


def test_chunk_text_empty_and_whitespace() -> None:
    assert upload_router._chunk_text("") == []
    assert upload_router._chunk_text("   \n\n  ") == []


def test_chunk_text_groups_paragraphs_within_limit() -> None:
    text = "First para.\n\nSecond para.\n\nThird para."
    assert upload_router._chunk_text(text, max_chars=100) == [text]


def test_chunk_text_splits_large_paragraphs_on_spaces() -> None:
    text = " ".join(["word"] * 40)
    chunks = upload_router._chunk_text(text, max_chars=30)
    assert len(chunks) > 1
    assert all(len(c) <= 30 for c in chunks)
    assert " ".join(chunks) == text


def test_chunk_text_hard_splits_long_unbroken_token() -> None:
    text = "a" * 55
    chunks = upload_router._chunk_text(text, max_chars=20)
    assert chunks == ["a" * 20, "a" * 20, "a" * 15]


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("../../etc/passwd.txt", "passwd.txt"),
        (r"C:\secret\dir\notes.md", "notes.md"),
        (None, "untitled"),
        ("", "untitled"),
    ],
)
def test_safe_filename_strips_directory_components(
    raw: str | None, expected: str
) -> None:
    assert upload_router._safe_filename(raw) == expected


# ---------------------------------------------------------------------------
# POST /v1/connectors/upload/ingest
# ---------------------------------------------------------------------------


def test_ingest_paste_stores_chunks(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post(
        "/v1/connectors/upload/ingest",
        json={"title": "My Note", "content": "Hello world.\n\nSecond paragraph."},
    )
    assert resp.status_code == 200
    assert resp.json() == {"chunks_added": 1, "source": "upload"}
    assert len(store.records) == 1
    assert store.records[0]["title"] == "My Note"
    assert store.records[0]["doc_type"] == "paste"


def test_ingest_paste_defaults_title_when_blank(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post(
        "/v1/connectors/upload/ingest",
        json={"content": "Some pasted content"},
    )
    assert resp.status_code == 200
    assert store.records[0]["title"] == "Pasted text"


def test_ingest_paste_rejects_empty_content(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post("/v1/connectors/upload/ingest", json={"content": "   \n  "})
    assert resp.status_code == 400
    assert "empty" in resp.json()["detail"].lower()
    assert store.records == []


# ---------------------------------------------------------------------------
# POST /v1/connectors/upload/ingest/files
# ---------------------------------------------------------------------------


def test_ingest_files_accepts_text_and_sanitizes_filename(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        files=[
            ("files", ("../../notes.md", io.BytesIO(b"# Title\n\nBody"), "text/md"))
        ],
    )
    assert resp.status_code == 200
    assert resp.json() == {"chunks_added": 1, "source": "upload"}
    assert store.records[0]["title"] == "notes.md"
    assert store.records[0]["doc_type"] == "md"


def test_ingest_files_falls_back_to_latin1(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        files=[("files", ("caf.txt", io.BytesIO(b"caf\xe9"), "text/plain"))],
    )
    assert resp.status_code == 200
    assert store.records[0]["content"] == "café"


def test_ingest_files_respects_custom_title_and_skips_empty_file(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        data={"title": "Custom Title"},
        files=[
            ("files", ("empty.txt", io.BytesIO(b"   "), "text/plain")),
            ("files", ("data.csv", io.BytesIO(b"a,b\n1,2"), "text/csv")),
        ],
    )
    assert resp.status_code == 200
    assert resp.json()["chunks_added"] == 1
    assert store.records[0]["title"] == "Custom Title"
    assert store.records[0]["doc_type"] == "csv"


def test_ingest_files_rejects_unsupported_extension_atomically(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        files=[
            ("files", ("ok.txt", io.BytesIO(b"good content"), "text/plain")),
            ("files", ("bad.exe", io.BytesIO(b"MZ"), "application/octet-stream")),
        ],
    )
    assert resp.status_code == 400
    assert ".exe" in resp.json()["detail"]
    # Neither file should be stored when a later file in the batch is invalid.
    assert store.records == []


def test_ingest_files_rejects_file_without_extension(
    upload_client: tuple[TestClient, _FakeStore],
) -> None:
    client, store = upload_client
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        files=[("files", ("README", io.BytesIO(b"hello"), "text/plain"))],
    )
    assert resp.status_code == 400
    assert store.records == []


def test_ingest_files_rejects_oversized_upload_atomically(
    upload_client: tuple[TestClient, _FakeStore],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store = upload_client
    monkeypatch.setattr(upload_router, "_MAX_UPLOAD_BYTES", 10)
    monkeypatch.setattr(upload_router, "_READ_CHUNK_BYTES", 4)
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        files=[
            ("files", ("small.txt", io.BytesIO(b"ok"), "text/plain")),
            ("files", ("big.txt", io.BytesIO(b"x" * 20), "text/plain")),
        ],
    )
    assert resp.status_code == 413
    assert "maximum upload size" in resp.json()["detail"].lower()
    assert store.records == []


def test_ingest_files_missing_pdf_parser_returns_500(
    upload_client: tuple[TestClient, _FakeStore],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store = upload_client
    real_import = builtins.__import__

    def _block_pdf_libs(name: str, *args: Any, **kwargs: Any) -> Any:
        if name in {"pdfplumber", "PyPDF2"}:
            raise ImportError(f"No module named {name}")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _block_pdf_libs)
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        files=[("files", ("doc.pdf", io.BytesIO(b"%PDF-1.4"), "application/pdf"))],
    )
    assert resp.status_code == 500
    assert "pdfplumber" in resp.json()["detail"]
    assert store.records == []


def test_ingest_files_missing_docx_parser_returns_500(
    upload_client: tuple[TestClient, _FakeStore],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store = upload_client
    real_import = builtins.__import__

    def _block_docx(name: str, *args: Any, **kwargs: Any) -> Any:
        if name == "docx":
            raise ImportError("No module named docx")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _block_docx)
    resp = client.post(
        "/v1/connectors/upload/ingest/files",
        files=[
            (
                "files",
                (
                    "doc.docx",
                    io.BytesIO(b"PK"),
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                ),
            )
        ],
    )
    assert resp.status_code == 500
    assert "python-docx" in resp.json()["detail"]
    assert store.records == []
