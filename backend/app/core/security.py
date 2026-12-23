"""보안 유틸: 토큰 생성/암호화(Fernet)/조회(HMAC), PIN 해시(argon2), JWT.

토큰 평문은 저장하지 않고 암호화본 + HMAC 인덱스만 둔다.
"""

import base64
import datetime as dt
import hashlib
import hmac
import secrets
import uuid

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error
from cryptography.fernet import Fernet

from app.config import get_settings

settings = get_settings()
_ph = PasswordHasher()

# 혼동 문자(0,O,1,I,L) 제외
TOKEN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
TOKEN_LENGTH = 8

JWT_ALGO = "HS256"
JWT_TTL_HOURS = 12


def _fernet() -> Fernet:
    key = base64.urlsafe_b64encode(hashlib.sha256(settings.app_secret.encode()).digest())
    return Fernet(key)


# --- 토큰 ---
def generate_token() -> str:
    return "".join(secrets.choice(TOKEN_ALPHABET) for _ in range(TOKEN_LENGTH))


def encrypt_token(token: str) -> bytes:
    return _fernet().encrypt(token.encode())


def decrypt_token(token_enc: bytes) -> str:
    return _fernet().decrypt(bytes(token_enc)).decode()


# --- 일반 비밀(외부 PAT 등) at-rest 암호화: 토큰과 동일한 Fernet 사용 ---
def encrypt_secret(plaintext: str) -> bytes:
    return _fernet().encrypt(plaintext.encode())


def decrypt_secret(enc: bytes) -> str:
    return _fernet().decrypt(bytes(enc)).decode()


def token_lookup(token: str) -> str:
    return hmac.new(settings.app_secret.encode(), token.encode(), hashlib.sha256).hexdigest()


def looks_like_token(s: str) -> bool:
    return len(s) == TOKEN_LENGTH and all(c in TOKEN_ALPHABET for c in s)


# --- Argon2: password and legacy PIN ---
def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(digest: str | None, value: str) -> bool:
    if not digest:
        return False
    try:
        return _ph.verify(digest, value)
    except (Argon2Error, ValueError):
        return False


# --- JWT ---
def create_jwt(user_id: uuid.UUID, role: str, display_name: str, version: int) -> str:
    now = dt.datetime.now(dt.timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "name": display_name,
        "ver": version,
        "iat": now,
        "exp": now + dt.timedelta(hours=JWT_TTL_HOURS),
    }
    return jwt.encode(payload, settings.app_secret, algorithm=JWT_ALGO)


def decode_jwt(token: str) -> dict:
    return jwt.decode(token, settings.app_secret, algorithms=[JWT_ALGO])
