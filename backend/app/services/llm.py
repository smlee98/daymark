"""Report generation over OpenAI-compatible or Ollama native HTTP."""

from ipaddress import ip_address
from urllib.parse import urlsplit

import httpx

from app.config import get_settings
from app.core.integrations import llm_available


def _loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ip_address(host).is_loopback
    except ValueError:
        return False


def _endpoint() -> tuple[str, str, dict[str, str]]:
    if not llm_available():
        raise RuntimeError("AI 보고서 서버가 비활성화되었거나 설정되지 않았습니다.")
    settings = get_settings()
    base = settings.llm_base_url.strip().rstrip("/")
    try:
        url = urlsplit(base)
        if (url.scheme not in ("http", "https") or not url.hostname or url.username is not None
                or "?" in base or "#" in base or url.port == 0
                or any(ch.isspace() or ord(ch) < 32 or ch == chr(92) for ch in base)):
            raise ValueError
    except ValueError:
        raise RuntimeError("AI 보고서 서버 주소 형식을 확인하세요.") from None

    provider = settings.llm_provider
    headers = {}
    if provider == "openai":
        key = settings.llm_api_key.strip()
        if key and url.scheme != "https" and not _loopback(url.hostname):
            raise RuntimeError("AI 키를 사용하려면 HTTPS 또는 루프백 주소가 필요합니다.")
        if key:
            headers["Authorization"] = "Bearer " + key
        if not base.endswith("/v1"):
            base += "/v1"
    return provider, base, headers


async def _json(method, url, headers, *, timeout, payload=None):
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False, trust_env=False) as client:
            response = await client.request(method, url, headers=headers, json=payload)
            response.raise_for_status()
            return response.json()
    except (httpx.HTTPError, httpx.InvalidURL, ValueError, UnicodeError):
        raise RuntimeError("AI 서버 요청에 실패했습니다. 연결·인증과 응답 형식을 확인하세요.") from None


async def list_models() -> list[str]:
    provider, base, headers = _endpoint()
    collection, key = ("models", "model") if provider == "ollama" else ("data", "id")
    response = await _json("GET", base + ("/api/tags" if provider == "ollama" else "/models"),
                           headers, timeout=10)
    rows = response.get(collection) if isinstance(response, dict) else None
    if not isinstance(rows, list):
        raise RuntimeError("AI 모델 목록의 응답 형식을 확인할 수 없습니다.")
    return list(dict.fromkeys(row[key] for row in rows
                              if isinstance(row, dict) and isinstance(row.get(key), str) and row[key].strip()))


async def chat(model: str, messages: list[dict], temperature: float = 0.3, max_tokens: int = 2500) -> str:
    if not get_settings().llm_allow_report_data:
        raise RuntimeError("이 설치에서 AI 서버로 보고서 데이터를 전송할 수 없습니다.")
    provider, base, headers = _endpoint()
    payload = {"model": model, "messages": messages, "stream": False}
    if provider == "ollama":
        path = "/api/chat"
        payload["options"] = {"temperature": temperature, "num_predict": max_tokens}
    else:
        path = "/chat/completions"
        payload.update(temperature=temperature, max_tokens=max_tokens)
    response = await _json("POST", base + path, headers, timeout=180, payload=payload)
    try:
        message = response["message"] if provider == "ollama" else response["choices"][0]["message"]
        content = message["content"]
    except (TypeError, KeyError, IndexError):
        raise RuntimeError("AI 보고서의 응답 형식을 확인할 수 없습니다.") from None
    if not isinstance(content, str) or not content.strip():
        raise RuntimeError("AI 서버가 보고서 본문을 반환하지 않았습니다.")
    return content
