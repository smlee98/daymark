"""P2 social-account regressions using synthetic provider responses only."""

import base64
import hashlib
import time
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from app.config import get_settings
from tests.conftest import auth, uniq
from tests.test_accounts import PASSWORD, issue_code, me, password_login, signup


SOCIAL = "/api/auth/social"
CALLBACK = "http://127.0.0.1:3000/auth/callback"
TENANT = "519c92e6-b47e-406d-b492-138d38a41660"
ISSUERS = {
    "google": "https://accounts.google.com",
    "microsoft": f"https://login.microsoftonline.com/{TENANT}/v2.0",
}
AUTHORIZE_HOSTS = {
    "google": "accounts.google.com",
    "github": "github.com",
    "microsoft": "login.microsoftonline.com",
}


@pytest.fixture(scope="module")
def signing_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture
def fake_provider(monkeypatch, signing_key):
    from app.services import social

    settings = get_settings()
    monkeypatch.setattr(settings, "social_providers", "google,github,microsoft")
    for name in AUTHORIZE_HOSTS:
        monkeypatch.setattr(settings, f"social_{name}_client_id", f"test-id-{name}")
        monkeypatch.setattr(settings, f"social_{name}_client_secret", f"test-secret-{name}")
    fixture = SimpleNamespace(
        starts={}, calls=[], claims={}, email=f"{uniq('subject-')}@example.test",
        subject=uuid4().hex, github_id=uuid4().int % (2**52) + 1,
    )

    def encode_uint(value):
        return base64.urlsafe_b64encode(value.to_bytes((value.bit_length() + 7) // 8, "big")).decode().rstrip("=")

    public = signing_key.public_key().public_numbers()
    jwk = {
        "kty": "RSA", "use": "sig", "alg": "RS256", "kid": "test-key",
        "e": encode_uint(public.e), "n": encode_uint(public.n),
    }

    def provider(request):
        fixture.calls.append((request.method, request.url.host, request.url.path))
        host, path = request.url.host, request.url.path
        if request.method == "POST":
            assert (host, path) in {
                ("github.com", "/login/oauth/access_token"),
                ("oauth2.googleapis.com", "/token"),
            } or (host == "login.microsoftonline.com" and path.endswith("/oauth2/v2.0/token"))
            name = {"github.com": "github", "oauth2.googleapis.com": "google"}.get(host, "microsoft")
            body = parse_qs(request.content.decode())
            start = fixture.starts[body["code"][0]]
            assert start["provider"] == name
            assert body["redirect_uri"] == [f"{CALLBACK}/{name}"]
            challenge = base64.urlsafe_b64encode(hashlib.sha256(body["code_verifier"][0].encode()).digest())
            assert challenge.decode().rstrip("=") == start["code_challenge"]
            data = {"access_token": "synthetic-provider-token", "token_type": "Bearer"}
            if name in ISSUERS:
                now = int(time.time())
                claims = {
                    "iss": ISSUERS[name], "sub": fixture.subject, "aud": f"test-id-{name}",
                    "iat": now, "exp": now + 300, "nonce": start["nonce"], "email": fixture.email,
                    "email_verified": True,
                }
                if name == "microsoft":
                    claims["tid"] = TENANT
                claims.update(fixture.claims)
                data["id_token"] = jwt.encode(claims, signing_key, algorithm="RS256", headers={"kid": "test-key"})
            return httpx.Response(200, json=data)
        if (host, path) == ("api.github.com", "/user"):
            assert request.headers["authorization"] == "Bearer synthetic-provider-token"
            return httpx.Response(200, json={"id": fixture.github_id, "login": "synthetic", "email": fixture.email})
        if host == "www.googleapis.com" and path.endswith("/certs"):
            return httpx.Response(200, json={"keys": [jwk]})
        if host == "login.microsoftonline.com" and path.endswith("/discovery/v2.0/keys"):
            return httpx.Response(200, json={"keys": [{
                **jwk, "issuer": "https://login.microsoftonline.com/{tenantid}/v2.0",
            }]})
        raise AssertionError(f"Unexpected provider endpoint: {request.method} {host}{path}")

    monkeypatch.setattr(
        social, "provider_client",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(provider)),
    )
    return fixture


async def test_provider_allowlist_applies_even_with_credentials(client, fake_provider, monkeypatch):
    monkeypatch.setattr(get_settings(), "social_providers", "google,github")
    assert (await client.get("/api/auth/options")).json()["providers"] == ["google", "github"]
    response = await client.post(f"{SOCIAL}/microsoft/start", json={"action": "login"})
    assert response.status_code == 404
    monkeypatch.setattr(get_settings(), "social_google_client_secret", "")
    assert (await client.get("/api/auth/options")).json()["providers"] == ["github"]


async def start(client, fake_provider, provider, headers=None):
    body = {"action": "link", "password": PASSWORD} if headers else {"action": "login"}
    result = await client.post(f"{SOCIAL}/{provider}/start", json=body, headers=headers)
    result.raise_for_status()
    authorization = urlsplit(result.json()["url"])
    assert (authorization.scheme, authorization.hostname) == ("https", AUTHORIZE_HOSTS[provider])
    query = {name: values[0] for name, values in parse_qs(authorization.query).items()}
    assert query["redirect_uri"] == f"{CALLBACK}/{provider}"
    assert query["code_challenge_method"] == "S256"
    assert query["state"]
    if provider in ISSUERS:
        assert query["nonce"]
    assert "httponly" in result.headers["set-cookie"].lower()
    code = uniq("provider-code-")
    fake_provider.starts[code] = {**query, "provider": provider}
    return {"code": code, "state": query["state"]}


async def finish(client, provider, payload, headers=None):
    return await client.post(f"{SOCIAL}/{provider}/complete", json=payload, headers=headers)


@pytest.mark.parametrize("provider", AUTHORIZE_HOSTS)
async def test_linked_identity_signs_in_existing_user(client, fake_provider, provider):
    headers, account = await signup(client)
    options = await client.get("/api/auth/options")
    assert isinstance(options.json()["providers"], list)
    assert set(options.json()["providers"]) == set(AUTHORIZE_HOSTS)
    assert "test-secret-" not in options.text
    payload = await start(client, fake_provider, provider, headers)
    result = await finish(client, provider, payload, headers)
    result.raise_for_status()
    assert result.json()["action"] == "link"
    assert (await client.get(f"{SOCIAL}/links", headers=headers)).json() == {"linked": [provider]}

    payload = await start(client, fake_provider, provider)
    result = await finish(client, provider, payload)
    result.raise_for_status()
    session = result.json()
    assert session["action"] == "login"
    assert "synthetic-provider-token" not in result.text
    assert (await me(client, auth(session["access_token"])))["id"] == account["id"]


async def test_unlinked_provider_email_never_signs_into_matching_user(client, root_headers, fake_provider):
    headers, account = await signup(client)
    code = await issue_code(client, root_headers, "email", user_id=account["id"], email=fake_provider.email)
    result = await client.post("/api/auth/verify-email", json={"code": code}, headers=headers)
    result.raise_for_status()
    payload = await start(client, fake_provider, "google")
    result = await finish(client, "google", payload)
    assert result.status_code == 401
    assert result.json()["detail"]["code"] == "social_not_linked"
    assert "access_token" not in result.text
    assert (await client.get(f"{SOCIAL}/links", headers=headers)).json() == {"linked": []}
    assert (await me(client, headers))["email"] == fake_provider.email


async def test_social_state_cannot_complete_without_original_browser_cookie(client, fake_provider):
    payload = await start(client, fake_provider, "github")
    client.cookies.clear()
    result = await finish(client, "github", payload)
    assert 400 <= result.status_code < 500
    assert fake_provider.calls == []


async def test_social_state_cannot_cross_providers(client, fake_provider):
    payload = await start(client, fake_provider, "github")
    result = await finish(client, "google", payload)
    assert 400 <= result.status_code < 500
    assert fake_provider.calls == []


async def test_social_link_start_requires_current_password(client, fake_provider):
    headers, _ = await signup(client)
    result = await client.post(f"{SOCIAL}/github/start", headers=headers, json={
        "action": "link", "password": "Wrong-Password-123",
    })
    assert 400 <= result.status_code < 500
    assert "url" not in result.json()
    assert fake_provider.calls == []


async def test_social_state_is_single_use(client, fake_provider):
    headers, _ = await signup(client)
    payload = await start(client, fake_provider, "github", headers)
    cookies = httpx.Cookies(client.cookies)
    (await finish(client, "github", payload, headers)).raise_for_status()
    client.cookies.update(cookies)  # restore original binding to exercise server-side consumption
    calls = len(fake_provider.calls)
    result = await finish(client, "github", payload, headers)
    assert 400 <= result.status_code < 500
    assert len(fake_provider.calls) == calls


async def test_social_link_is_bound_to_starting_local_user(client, fake_provider):
    original, _ = await signup(client)
    other, _ = await signup(client)
    payload = await start(client, fake_provider, "github", original)
    result = await finish(client, "github", payload, other)
    assert 400 <= result.status_code < 500
    assert fake_provider.calls == []
    assert (await client.get(f"{SOCIAL}/links", headers=other)).json() == {"linked": []}


async def test_google_clock_difference_during_link_and_login(client, fake_provider):
    headers, account = await signup(client)
    fake_provider.claims["iat"] = int(time.time()) + 20
    link = await start(client, fake_provider, "google", headers)
    assert (await finish(client, "google", link, headers)).status_code == 200
    login = await start(client, fake_provider, "google")
    session = await finish(client, "google", login)
    assert (await me(client, auth(session.json()["access_token"])))["id"] == account["id"]


@pytest.mark.parametrize("claim,offset", [("iat", 120), ("exp", -5), ("nbf", 20)])
async def test_google_rejects_invalid_times(client, fake_provider, claim, offset):
    headers, _ = await signup(client)
    payload = await start(client, fake_provider, "google", headers)
    fake_provider.claims[claim] = int(time.time()) + offset
    response = await finish(client, "google", payload, headers)
    assert response.status_code == 502
    assert (await client.get(f"{SOCIAL}/links", headers=headers)).json() == {"linked": []}


@pytest.mark.parametrize("claims", [{"nonce": "not-the-start-nonce"}, {"aud": "an-unrelated-client"}])
async def test_invalid_oidc_claims_never_link_identity(client, fake_provider, claims):
    headers, _ = await signup(client)
    payload = await start(client, fake_provider, "google", headers)
    fake_provider.claims.update(claims)
    result = await finish(client, "google", payload, headers)
    assert not result.is_success
    assert (await client.get(f"{SOCIAL}/links", headers=headers)).json() == {"linked": []}


async def test_unlink_requires_password_and_works_when_provider_disabled(client, fake_provider, monkeypatch):
    headers, account = await signup(client)
    payload = await start(client, fake_provider, "github", headers)
    (await finish(client, "github", payload, headers)).raise_for_status()
    monkeypatch.setattr(get_settings(), "social_github_client_secret", "")
    options = await client.get("/api/auth/options")
    assert "github" not in options.json()["providers"]
    result = await client.request("DELETE", f"{SOCIAL}/github", json={"password": "wrong"}, headers=headers)
    assert 400 <= result.status_code < 500
    assert (await client.get(f"{SOCIAL}/links", headers=headers)).json() == {"linked": ["github"]}
    result = await client.request("DELETE", f"{SOCIAL}/github", json={"password": PASSWORD}, headers=headers)
    result.raise_for_status()
    assert (await client.get(f"{SOCIAL}/links", headers=headers)).json() == {"linked": []}
    (await password_login(client, account["login_id"])).raise_for_status()
