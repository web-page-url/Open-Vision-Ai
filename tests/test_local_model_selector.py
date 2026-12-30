"""Unit tests for Plan 20 — Local Ollama LLM discovery, switching, and voice control."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.server import assistant_tools, local_models, ultron_brain


class _FakeResp:
    def __init__(self, status_code: int = 200, payload: dict[str, Any] | None = None):
        self.status_code = status_code
        self._payload = payload or {}

    @property
    def is_success(self) -> bool:
        return 200 <= self.status_code < 300

    def raise_for_status(self) -> None:
        if not self.is_success:
            raise httpx.HTTPStatusError(
                f"HTTP {self.status_code}",
                request=httpx.Request("GET", "http://localhost:11434"),
                response=httpx.Response(self.status_code),
            )

    def json(self) -> dict[str, Any]:
        return self._payload


@pytest.fixture
def restore_local_state(monkeypatch: pytest.MonkeyPatch):
    orig_model = ultron_brain.LOCAL_MODEL
    orig_only = ultron_brain.LOCAL_ONLY_DEFAULT
    orig_vision = assistant_tools.VISION_MODEL
    orig_env = {
        k: os.environ.get(k)
        for k in ("OMNIROUTE_LOCAL_FALLBACK", "ULTRON_LOCAL_MODEL", "ULTRON_LOCAL_ONLY")
    }
    yield
    ultron_brain.LOCAL_MODEL = orig_model
    ultron_brain.LOCAL_ONLY_DEFAULT = orig_only
    assistant_tools.VISION_MODEL = orig_vision
    for k, v in orig_env.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v


def test_model_name_validation_and_embedding_filter():
    assert local_models.is_valid_model_name("qwen3.5:2b")
    assert local_models.is_valid_model_name("llama3.2:3b")
    assert local_models.is_valid_model_name("hf.co/user/model-q4:latest")
    assert not local_models.is_valid_model_name("")
    assert not local_models.is_valid_model_name("../etc/passwd")
    assert not local_models.is_valid_model_name("qwen; rm -rf /")
    assert not local_models.is_valid_model_name("-flag")

    assert local_models.is_embedding_model("nomic-embed-text:latest")
    assert local_models.is_embedding_model("mxbai-embed-large:latest")
    assert local_models.is_embedding_model("bge-m3:latest")
    assert not local_models.is_embedding_model("qwen3.5:2b", "qwen3")
    assert not local_models.is_embedding_model("llama3.2:3b", "llama")


def test_list_ollama_models_merges_ps_filters_embeddings_and_sorts(
    monkeypatch: pytest.MonkeyPatch,
):
    tags_payload = {
        "models": [
            {
                "name": "qwen2.5:7b",
                "size": 4_700_000_000,
                "details": {
                    "parameter_size": "7.6B",
                    "quantization_level": "Q4_K_M",
                    "family": "qwen2",
                },
            },
            {
                "name": "nomic-embed-text:latest",
                "size": 274_000_000,
                "details": {"family": "nomic-bert"},
            },
            {
                "name": "qwen3.5:2b",
                "size": 1_800_000_000,
                "details": {
                    "parameter_size": "2B",
                    "quantization_level": "Q4_K_M",
                    "family": "qwen3",
                },
            },
            {
                "name": "llama3.2:3b",
                "size": 2_000_000_000,
                "details": {
                    "parameter_size": "3.2B",
                    "quantization_level": "Q4_K_M",
                    "family": "llama",
                },
            },
        ]
    }
    ps_payload = {
        "models": [
            {"name": "llama3.2:3b", "size_vram": 2_400 * 1024 * 1024},
        ]
    }

    def fake_get(url: str, timeout: float = 2.0):
        if url.endswith("/api/tags"):
            return _FakeResp(200, tags_payload)
        if url.endswith("/api/ps"):
            return _FakeResp(200, ps_payload)
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr(local_models.httpx, "get", fake_get)

    res = local_models.list_ollama_models(
        "http://localhost:11434", active_model="qwen3.5:2b"
    )
    assert res["ollama_running"] is True
    assert res["embedding_models"] == ["nomic-embed-text:latest"]
    names = [m["name"] for m in res["models"]]
    # Loaded model first, then active model, then remaining sorted by size
    assert names == ["llama3.2:3b", "qwen3.5:2b", "qwen2.5:7b"]
    assert res["models"][0]["loaded"] is True
    assert res["models"][0]["vram_mb"] == 2400
    assert res["models"][1]["loaded"] is False


def test_list_ollama_models_offline(monkeypatch: pytest.MonkeyPatch):
    def fake_get(url: str, timeout: float = 2.0):
        raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(local_models.httpx, "get", fake_get)
    res = local_models.list_ollama_models("http://localhost:11434")
    assert res["ollama_running"] is False
    assert res["models"] == []


def test_persist_local_model_env_preserves_comments_keys_and_vision(tmp_path: Path):
    env_file = tmp_path / "cloud-keys.env"
    env_file.write_text(
        "# Existing comment\n"
        "OPENAI_API_KEY=sk-secret-123\n"
        "ULTRON_VISION_MODEL=qwen3.5:2b\n"
        "OMNIROUTE_LOCAL_FALLBACK=qwen3.5:2b\n",
        encoding="utf-8",
    )

    ok = local_models.persist_local_model_env(
        "llama3.2:3b", local_only=True, env_path=env_file
    )
    assert ok is True
    text = env_file.read_text(encoding="utf-8")
    assert "# Existing comment" in text
    assert "OPENAI_API_KEY=sk-secret-123" in text
    assert "ULTRON_VISION_MODEL=qwen3.5:2b" in text
    assert "OMNIROUTE_LOCAL_FALLBACK=llama3.2:3b" in text
    assert "ULTRON_LOCAL_MODEL=llama3.2:3b" in text
    assert "ULTRON_LOCAL_ONLY=1" in text


def test_match_installed_model_fuzzy():
    models = [
        {"name": "qwen3.5:2b", "parameter_size": "2B"},
        {"name": "llama3.2:3b", "parameter_size": "3.2B"},
        {"name": "qwen2.5:7b", "parameter_size": "7.6B"},
    ]
    assert local_models.match_installed_model("llama 3.2", models) == "llama3.2:3b"
    assert local_models.match_installed_model("qwen 2b", models) == "qwen3.5:2b"
    assert local_models.match_installed_model("qwen2.5:7b", models) == "qwen2.5:7b"
    assert local_models.match_installed_model("nonexistent-99b", models) is None


def test_http_endpoints_switch_unload_validate_and_preserve_vision(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, restore_local_state: None
):
    env_file = tmp_path / "cloud-keys.env"
    monkeypatch.setattr(local_models, "DEFAULT_ENV_PATH", env_file)
    ultron_brain.set_local_model("qwen3.5:2b", local_only=False)
    assistant_tools.VISION_MODEL = "qwen3.5:2b"

    unloaded_calls: list[str] = []
    monkeypatch.setattr(
        local_models,
        "list_ollama_models",
        lambda host=None, active_model="": {
            "ollama_running": True,
            "ollama_url": "http://localhost:11434",
            "models": [
                {
                    "name": "qwen3.5:2b",
                    "parameter_size": "2B",
                    "quantization": "Q4_K_M",
                    "family": "qwen3",
                    "size_gb": 1.8,
                    "loaded": True,
                    "vram_mb": 2000,
                },
                {
                    "name": "llama3.2:3b",
                    "parameter_size": "3.2B",
                    "quantization": "Q4_K_M",
                    "family": "llama",
                    "size_gb": 2.0,
                    "loaded": False,
                    "vram_mb": 0,
                },
            ],
            "embedding_models": ["nomic-embed-text:latest"],
        },
    )
    monkeypatch.setattr(
        local_models,
        "unload_ollama_model",
        lambda host, m: (unloaded_calls.append(m), True)[1],
    )

    app = FastAPI()
    app.include_router(ultron_brain.ultron_router)
    client = TestClient(app)
    headers = {"host": "127.0.0.1:8000", "content-type": "application/json"}

    # GET lists models + active state
    r_get = client.get("/v1/ultron/local-models", headers={"host": "127.0.0.1:8000"})
    assert r_get.status_code == 200
    body = r_get.json()
    assert body["active_model"] == "qwen3.5:2b"
    assert body["vision_model"] == "qwen3.5:2b"
    assert len(body["models"]) == 2

    # Invalid name -> 400
    r_bad = client.post(
        "/v1/ultron/local-model", json={"model": "../bad name"}, headers=headers
    )
    assert r_bad.status_code == 400

    # Embedding model -> 400
    r_emb = client.post(
        "/v1/ultron/local-model",
        json={"model": "nomic-embed-text:latest"},
        headers=headers,
    )
    assert r_emb.status_code == 400

    # Missing model -> 404
    r_miss = client.post(
        "/v1/ultron/local-model", json={"model": "mistral:7b"}, headers=headers
    )
    assert r_miss.status_code == 404

    # Valid switch -> 200, unloads previous, syncs both env vars, preserves VISION_MODEL
    r_ok = client.post(
        "/v1/ultron/local-model",
        json={"model": "llama3.2:3b", "unload_previous": True, "local_only": True},
        headers=headers,
    )
    assert r_ok.status_code == 200
    data = r_ok.json()
    assert data["active_model"] == "llama3.2:3b"
    assert data["previous_model"] == "qwen3.5:2b"
    assert data["unloaded_previous"] is True
    assert data["local_only_default"] is True
    assert unloaded_calls == ["qwen3.5:2b"]
    assert ultron_brain.LOCAL_MODEL == "llama3.2:3b"
    assert os.environ["OMNIROUTE_LOCAL_FALLBACK"] == "llama3.2:3b"
    assert os.environ["ULTRON_LOCAL_MODEL"] == "llama3.2:3b"
    assert assistant_tools.VISION_MODEL == "qwen3.5:2b"


def test_voice_shortcuts_list_and_switch(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, restore_local_state: None
):
    monkeypatch.setattr(local_models, "DEFAULT_ENV_PATH", tmp_path / "cloud-keys.env")
    ultron_brain.set_local_model("qwen3.5:2b", local_only=False)
    monkeypatch.setattr(
        local_models,
        "list_ollama_models",
        lambda host=None, active_model="": {
            "ollama_running": True,
            "ollama_url": "http://localhost:11434",
            "models": [
                {"name": "qwen3.5:2b", "parameter_size": "2B"},
                {"name": "llama3.2:3b", "parameter_size": "3.2B"},
            ],
            "embedding_models": [],
        },
    )
    monkeypatch.setattr(local_models, "unload_ollama_model", lambda host, m: True)

    listed = ultron_brain._instant("voice", "What local models do I have?")
    assert listed is not None
    assert "qwen3.5:2b" in listed and "llama3.2:3b" in listed

    switched = ultron_brain._instant("voice", "Switch local model to llama 3.2")
    assert switched == "Switched your local model to llama3.2:3b."
    assert ultron_brain.LOCAL_MODEL == "llama3.2:3b"
