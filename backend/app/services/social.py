"""Optional authorization-code clients. Only a verified issuer/subject leaves this module."""

import base64
import hashlib
import logging
import re
import time
from dataclasses import dataclass, field
from urllib.parse import urlencode, urlsplit
from uuid import UUID

import httpx
import jwt
from fastapi import HTTPException

from app.config import Settings, get_settings

_log = logging.getLogger(__name__)
_GOOGLE_IAT_SKEW_SECONDS = 30
_MS = "https://login.microsoftonline.com"
_GOOGLE = "https://accounts.google.com"


@dataclass(frozen=True)
class Endpoints:
    authorize: str
    token: str
    jwks: str = ""


ENDPOINTS = {
    "google": Endpoints(
        f"{_GOOGLE}/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token",
        "https://www.googleapis.com/oauth2/v3/certs",
    ),
    "github": Endpoints("https://github.com/login/oauth/authorize", "https://github.com/login/oauth/access_token"),
    "microsoft": Endpoints(
        f"{_MS}/common/oauth2/v2.0/authorize", f"{_MS}/common/oauth2/v2.0/token",
        f"{_MS}/common/discovery/v2.0/keys",
    ),
}


@dataclass(frozen=True)
class Client:
    name: str
    client_id: str
    secret: str = field(repr=False)
    origin: str

    @property
    def redirect_uri(self) -> str:
        return f"{self.origin}/auth/callback/{self.name}"


def configured_providers(settings: Settings | None = None) -> dict[str, Client]:
    if settings is None:
        settings = get_settings()
    origin = settings.public_base_url.strip().rstrip("/")
    try:
        url = urlsplit(origin)
        if not url.hostname or not re.fullmatch(r"[a-zA-Z0-9.:\[\]-]+", url.netloc) or url.port == 0:
            return {}
        if origin != f"{url.scheme}://{url.netloc}":
            return {}
        if url.scheme != "https" and not (
            url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1", "::1"}
        ):
            return {}
    except ValueError:
        return {}
    result = {}
    allowed = {name.strip().lower() for name in settings.social_providers.split(",")}
    for name in ENDPOINTS:
        if name not in allowed:
            continue
        client_id = getattr(settings, f"social_{name}_client_id").strip()
        secret = getattr(settings, f"social_{name}_client_secret").strip()
        if client_id and secret:
            result[name] = Client(name, client_id, secret, origin)
    return result


def digest(value: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(value.encode()).digest()).decode().rstrip("=")


def authorization_url(client: Client, state: str, verifier: str) -> str:
    params = {
        "client_id": client.client_id, "redirect_uri": client.redirect_uri, "response_type": "code",
        "state": state, "code_challenge": digest(verifier), "code_challenge_method": "S256",
        "scope": "",
    }
    if client.name != "github":
        params.update(scope="openid", nonce=digest("nonce:" + verifier))
    return ENDPOINTS[client.name].authorize + "?" + urlencode(params)


def provider_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=10, follow_redirects=False, trust_env=False)


def _object(response: httpx.Response) -> dict:
    data = response.raise_for_status().json()
    if not isinstance(data, dict) or "error" in data:
        raise ValueError
    return data


def _oidc(client: Client, token: str, keys: list, nonce: str) -> tuple[str, str]:
    header = jwt.get_unverified_header(token)
    if header.get("alg") != "RS256" or not header.get("kid") or not isinstance(keys, list):
        raise ValueError
    microsoft = client.name == "microsoft"
    issuers = [_GOOGLE, "accounts.google.com"] if not microsoft else None
    for key in keys:
        if not isinstance(key, dict) or key.get("kid") != header["kid"] or key.get("kty") != "RSA":
            continue
        if key.get("use", "sig") != "sig" or key.get("alg", "RS256") != "RS256":
            continue
        public = jwt.PyJWK.from_dict(key, algorithm="RS256").key
        claims = jwt.decode(
            token, public, algorithms=["RS256"], audience=client.client_id, issuer=issuers,
            options={"require": ["iss", "aud", "sub", "iat", "exp", "nonce"], "strict_aud": True},
            leeway=_GOOGLE_IAT_SKEW_SECONDS if client.name == "google" else 0,
        )
        # PyJWT also applies leeway to exp and nbf. Keep both boundaries strict:
        # only the provider's issue time may be slightly ahead of our clock.
        if client.name == "google":
            now = time.time()
            if int(claims["exp"]) <= now:
                raise jwt.ExpiredSignatureError()
            if "nbf" in claims and int(claims["nbf"]) > now:
                raise jwt.ImmatureSignatureError()
        sub = claims["sub"]
        if not isinstance(sub, str) or not 1 <= len(sub) <= 255 or not sub.strip() or "\x00" in sub:
            raise ValueError
        if claims["nonce"] != nonce or claims.get("azp", client.client_id) != client.client_id:
            raise ValueError
        if microsoft:
            tenant = str(UUID(str(claims["tid"])))
            issuer = f"{_MS}/{tenant}/v2.0"
            if claims["iss"] != issuer or key.get("issuer") not in (issuer, _MS + "/{tenantid}/v2.0"):
                raise ValueError
            return issuer, sub
        return _GOOGLE, sub
    raise ValueError


async def exchange(client: Client, code: str, verifier: str) -> tuple[str, str]:
    endpoints = ENDPOINTS[client.name]
    try:
        async with provider_client() as http:
            tokens = _object(await http.post(endpoints.token, headers={"Accept": "application/json"}, data={
                "grant_type": "authorization_code", "code": code, "redirect_uri": client.redirect_uri,
                "client_id": client.client_id, "client_secret": client.secret, "code_verifier": verifier,
            }))
            if client.name == "github":
                access = tokens["access_token"]
                if not isinstance(access, str) or not access:
                    raise ValueError
                profile = _object(await http.get("https://api.github.com/user", headers={
                    "Authorization": f"Bearer {access}", "Accept": "application/vnd.github+json",
                }))
                if type(profile["id"]) is not int or profile["id"] <= 0:
                    raise ValueError
                return "https://github.com", str(profile["id"])
            keys = _object(await http.get(endpoints.jwks))["keys"]
            return _oidc(client, tokens["id_token"], keys, digest("nonce:" + verifier))
    except (httpx.HTTPError, jwt.PyJWTError, ValueError, KeyError, TypeError, OverflowError) as exc:
        # Never log response bodies, authorization codes, token claims or exception text.
        _log.warning("Social verification failed: provider=%s error=%s", client.name, type(exc).__name__)
        raise HTTPException(502, "외부 계정을 확인하지 못했어요. 다시 시도해 주세요.") from None
