from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass
from typing import Optional

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .storage import load_config
from .db import (
    init_db,
    user_count_active,
    get_user,
    touch_user_active_session,
    upsert_user as db_upsert_user,
    update_user as db_update_user,
    update_user_password as db_update_user_password,
)

PBKDF2_ITERS = 210_000
SESSION_ACTIVITY_TTL_SECONDS = 300
security = HTTPBearer(auto_error=False)

ROLE_LEVEL = {"viewer": 0, "operator": 1, "maintenance": 2, "admin": 3, "superadmin": 4}
AUTH_SECRET_ENV = "SUPERVISORE_AUTH_SECRET"


def _b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode("utf-8").rstrip("=")


def _b64d(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)


def hash_password(password: str, *, salt: Optional[bytes] = None, iterations: int = PBKDF2_ITERS) -> str:
    if salt is None:
        salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations, dklen=32)
    return f"pbkdf2_sha256${iterations}${_b64e(salt)}${_b64e(dk)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, it_s, salt_b64, dk_b64 = stored.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(it_s)
        salt = _b64d(salt_b64)
        expected = _b64d(dk_b64)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations, dklen=len(expected))
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _sign(secret: str, payload_b64: str) -> str:
    sig = hmac.new(secret.encode("utf-8"), payload_b64.encode("utf-8"), hashlib.sha256).digest()
    return _b64e(sig)


def generate_session_id() -> str:
    return secrets.token_urlsafe(24)


def issue_token(secret: str, *, username: str, role: str, session_id: str, ttl_seconds: int = 8 * 3600) -> str:
    payload = {
        "sub": username,
        "role": normalize_role(role),
        "sid": str(session_id or ""),
        "iat": int(time.time()),
        "exp": int(time.time()) + int(ttl_seconds),
    }
    payload_b = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    payload_b64 = _b64e(payload_b)
    sig_b64 = _sign(secret, payload_b64)
    return f"{payload_b64}.{sig_b64}"


def decode_token(secret: str, token: str) -> dict:
    try:
        payload_b64, sig_b64 = token.split(".", 1)
    except ValueError:
        raise HTTPException(status_code=401, detail="Token non valido")

    expected = _sign(secret, payload_b64)
    if not hmac.compare_digest(expected, sig_b64):
        raise HTTPException(status_code=401, detail="Firma token non valida")

    try:
        payload = json.loads(_b64d(payload_b64).decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=401, detail="Token corrotto")

    exp = int(payload.get("exp", 0))
    if exp <= int(time.time()):
        raise HTTPException(status_code=401, detail="Token scaduto")

    return payload


def ensure_token_session(payload: dict, user_row: dict) -> None:
    token_sid = str(payload.get("sid") or "").strip()
    active_sid = str(user_row.get("active_session_id") or "").strip()
    if not token_sid:
        raise HTTPException(status_code=401, detail="Sessione non valida")
    if not active_sid or active_sid != token_sid:
        raise HTTPException(status_code=401, detail="Sessione terminata da un altro login")


def is_session_recent(last_seen_at: int | None, *, now_ts: int | None = None, ttl_seconds: int = SESSION_ACTIVITY_TTL_SECONDS) -> bool:
    try:
        seen = int(last_seen_at or 0)
    except Exception:
        seen = 0
    if seen <= 0:
        return False
    current = int(now_ts or time.time())
    return (current - seen) <= int(ttl_seconds)




def normalize_role(role: str) -> str:
    return "".join(ch for ch in str(role or "").strip().lower() if "a" <= ch <= "z")


def get_auth_secret(config_secret: Optional[str] = None) -> str:
    secret = os.getenv(AUTH_SECRET_ENV, "").strip() or (config_secret or "").strip()
    if secret and secret != "CHANGE_ME_SUPERVISORE_SECRET":
        return secret
    raise HTTPException(
        status_code=500,
        detail=f"Secret autenticazione mancante. Imposta la variabile d'ambiente {AUTH_SECRET_ENV}.",
    )


@dataclass(frozen=True)
class CurrentUser:
    username: str
    role: str
    iat: int = 0
    session_id: str = ""


def get_current_user(
    request: Request,
    creds: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Optional[CurrentUser]:
    cfg = load_config()
    init_db()

    if not cfg.auth.enabled:
        return None

    # Bootstrap: se non esistono utenti attivi, permetti admin temporaneo per creare il primo utente
    if user_count_active() == 0:
        return CurrentUser(username="bootstrap", role="admin")

    # Se non c'è token, l'utente è semplicemente "non loggato".
    # Gli endpoint protetti usano require_role() che gestisce user=None (401).
    if creds is None or creds.scheme.lower() != "bearer":
        return None

    payload = decode_token(get_auth_secret(cfg.auth.secret_key), creds.credentials)
    username = payload.get("sub")
    if not username:
        raise HTTPException(status_code=401, detail="Token non valido")

    u = get_user(str(username))
    if not u or int(u.get("is_active", 0)) != 1:
        raise HTTPException(status_code=401, detail="Utente non valido o disattivato")
    ensure_token_session(payload, u)
    try:
        touch_user_active_session(str(u["username"]), str(payload.get("sid") or ""), int(time.time()))
    except Exception:
        pass

    return CurrentUser(
        username=str(u["username"]),
        role=normalize_role(u["role"]),
        iat=int(payload.get("iat") or 0),
        session_id=str(payload.get("sid") or ""),
    )


def get_optional_current_user(
    request: Request,
    creds: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Optional[CurrentUser]:
    try:
        return get_current_user(request, creds)
    except HTTPException as exc:
        if int(getattr(exc, "status_code", 0) or 0) == 401:
            return None
        raise


def require_role(min_role: str):
    def dep(user: Optional[CurrentUser] = Depends(get_current_user)) -> Optional[CurrentUser]:
        cfg = load_config()
        if not cfg.auth.enabled:
            return user
        if user is None:
            raise HTTPException(status_code=401, detail="Non autenticato")
        if ROLE_LEVEL[user.role] < ROLE_LEVEL[min_role]:
            raise HTTPException(status_code=403, detail="Permessi insufficienti")
        return user

    return dep


def create_or_update_user(
    username: str,
    password: Optional[str],
    role: str,
    is_active: int = 1,
    assigned_machine_id: Optional[str] = None,
    assigned_machine_ids: Optional[list[str]] = None,
    idle_timeout_minutes: Optional[int] = None,
) -> None:
    """
    - Se password è presente/non vuota: crea o aggiorna tutto (anche password)
    - Se password è vuota/None: aggiorna SOLO role/is_active (utente deve esistere)
    """
    init_db()

    if password is not None and str(password).strip() != "":
        ph = hash_password(password)
        db_upsert_user(
            username=username,
            password_hash=ph,
            role=role,
            is_active=is_active,
            assigned_machine_id=assigned_machine_id,
            assigned_machine_ids=assigned_machine_ids,
            idle_timeout_minutes=int(idle_timeout_minutes or 0),
        )
        return

    u = get_user(username)
    if not u:
        raise HTTPException(status_code=400, detail="Password obbligatoria per creare un nuovo utente")

    db_update_user(
        username,
        role=role,
        is_active=is_active,
        assigned_machine_id=assigned_machine_id,
        assigned_machine_ids=assigned_machine_ids,
        idle_timeout_minutes=idle_timeout_minutes,
    )
