"""`ultron serve` starts with only a cloud provider: no Ollama, no cloud SDK."""

import importlib
from unittest.mock import MagicMock

import httpx
import pytest
from click.testing import CliRunner

from ultron.cli import cli
from ultron.core.config import UltronConfig
from ultron.server import cloud_router

serve_mod = importlib.import_module("ultron.cli.serve")


@pytest.fixture(autouse=True)
def only_gemini(monkeypatch):
    monkeypatch.setattr(cloud_router, "_load_keys", dict)
    monkeypatch.delenv("ULTRON_API_BASE", raising=False)
    monkeypatch.setenv("ULTRON_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "test-value")


def test_the_engine_uses_the_brains_address_key_and_model():
    name, engine = serve_mod._provider_engine()
    assert (name, engine.is_cloud, engine.health()) == ("gemini", True, True)
    assert engine.list_models() == ["gemini-3.8-flash"]
    asked = []

    def answer(request):
        asked.append(request)
        return httpx.Response(200, json={"choices": [{"message": {"content": "hi"}}]})

    engine._client._transport = httpx.MockTransport(answer)
    engine._client._mounts = {}
    assert engine.generate([], model="gemini-3.8-flash")["content"] == "hi"
    assert str(asked[0].url) == (
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    )
    assert asked[0].headers["Authorization"] == "Bearer test-value"


@pytest.mark.parametrize("missing", ["ULTRON_PROVIDER", "GEMINI_API_KEY"])
def test_no_engine_without_a_provider_and_its_key(monkeypatch, missing):
    monkeypatch.delenv(missing)
    assert serve_mod._provider_engine() is None


def test_a_custom_provider_needs_its_address_and_model(monkeypatch):
    brain = importlib.import_module("ultron.server.ultron_brain")
    monkeypatch.setenv("ULTRON_PROVIDER", "custom")
    monkeypatch.setenv("ULTRON_API_KEY", "test-value")
    assert serve_mod._provider_engine() is None
    monkeypatch.setenv("ULTRON_API_BASE", "https://ai.example/v1/")
    assert serve_mod._provider_engine() is None
    monkeypatch.setattr(brain, "BRAIN_MODEL", "my-model")
    _, engine = serve_mod._provider_engine()
    assert (engine._host, engine.list_models()) == (
        "https://ai.example/v1",
        ["my-model"],
    )


@pytest.mark.parametrize(
    "args, starts",
    [([], True), (["--engine", "ollama"], False), (["--model", "qwen3.5:2b"], False)],
)
def test_serve_uses_it_unless_an_engine_or_model_was_asked_for(
    monkeypatch, tmp_path, args, starts
):
    config = UltronConfig()
    config.telemetry.enabled = False
    config.intelligence.default_model = "qwen3.5:2b"  # not served by the provider
    monkeypatch.setattr(serve_mod, "load_config", lambda: config)
    monkeypatch.setattr(serve_mod, "_load_cloud_env", lambda: None)
    monkeypatch.setattr(serve_mod, "inject_credentials", lambda: None)
    monkeypatch.setattr(serve_mod, "get_engine", lambda *a, **k: None)

    class Reached(Exception):
        pass

    used = MagicMock(side_effect=Reached)
    monkeypatch.setattr("ultron.security.setup_security", used)
    result = CliRunner().invoke(cli, ["serve", *args])
    if starts:
        assert isinstance(result.exception, Reached)
        assert used.call_args.args[1].list_models() == ["gemini-3.8-flash"]
    else:
        assert result.exit_code == 1
        assert "No inference engine available" in result.output
        used.assert_not_called()
