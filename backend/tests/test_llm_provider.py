"""Validate wire contracts and prevent report transmission without explicit permission."""
import json

import httpx
import pytest

from app.config import get_settings
from app.services import llm


def configure(monkeypatch, provider="openai", base="https://model.example.test/v1/", key="example-key"):
    settings = get_settings()
    for name, value in dict(llm_enabled=True, llm_base_url=base, llm_provider=provider,
                            llm_api_key=key, llm_allow_report_data=False).items():
        monkeypatch.setattr(settings, name, value)
    return settings


def mocked_client(monkeypatch, handler):
    client = httpx.AsyncClient
    monkeypatch.setattr(llm.httpx, "AsyncClient", lambda **options: client(
        transport=httpx.MockTransport(handler), **options
    ))


@pytest.mark.parametrize("provider", ["openai", "ollama"])
async def test_model_selection_and_report_permission(monkeypatch, provider):
    base = "https://model.example.test/v1/" if provider == "openai" else "http://127.0.0.1:11434/"
    settings = configure(monkeypatch, provider, base)
    requests = []

    def handle(request):
        requests.append(request)
        assert request.headers.get("authorization") == ("Bearer example-key" if provider == "openai" else None)
        if request.method == "GET":
            if provider == "openai":
                assert request.url.path == "/v1/models"
                return httpx.Response(200, json={"data": [{"id": "demo"}]})
            assert request.url.path == "/api/tags"
            return httpx.Response(200, json={"models": [{"model": "demo"}]})
        payload = json.loads(request.content)
        assert payload["stream"] is False
        assert payload["messages"] == [{"role": "user", "content": "sample report"}]
        message = {"content": "report result"}
        if provider == "openai":
            assert request.url.path == "/v1/chat/completions"
            assert payload["max_tokens"] == 50
            return httpx.Response(200, json={"choices": [{"message": message}]})
        assert request.url.path == "/api/chat"
        assert payload["options"] == {"temperature": 0.3, "num_predict": 50}
        return httpx.Response(200, json={"message": message})

    mocked_client(monkeypatch, handle)
    assert await llm.list_models() == ["demo"]
    messages = [{"role": "user", "content": "sample report"}]
    with pytest.raises(RuntimeError, match="전송할 수 없습니다"):
        await llm.chat("demo", messages, max_tokens=50)
    assert len(requests) == 1
    monkeypatch.setattr(settings, "llm_allow_report_data", True)
    assert await llm.chat("demo", messages, max_tokens=50) == "report result"
    assert len(requests) == 2


@pytest.mark.parametrize("base", ["http://model.example.test", "https://name:key@model.example.test",
                                 "https://model.example.test?callback=x", "ftp://model.example.test"])
async def test_forbid_unsafe_key_endpoints(monkeypatch, base):
    configure(monkeypatch, base=base)
    mocked_client(monkeypatch, lambda _: pytest.fail("No request expected"))
    with pytest.raises(RuntimeError) as error:
        await llm.list_models()
    assert "example-key" not in str(error.value)


async def test_redirect_does_not_send_report_or_key_to_other_host(monkeypatch):
    settings = configure(monkeypatch, base="https://model.example.test")
    monkeypatch.setattr(settings, "llm_allow_report_data", True)
    calls = []

    def handle(request):
        calls.append(request.url)
        return httpx.Response(307, headers={"location": "https://other.example.test/secret"})

    mocked_client(monkeypatch, handle)
    with pytest.raises(RuntimeError) as error:
        await llm.chat("demo", [{"role": "user", "content": "private report"}])
    assert [str(url) for url in calls] == ["https://model.example.test/v1/chat/completions"]
    for private in ("private report", "example-key", "other.example.test"):
        assert private not in str(error.value)
