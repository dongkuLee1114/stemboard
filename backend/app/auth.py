"""로그인 · 로그아웃 · 지금 누구인지.

로그인하면 무작위 토큰을 쿠키(HttpOnly)로 주고, DB에는 그 토큰의 해시만 저장한다.
API 요청마다 쿠키 → 세션 → 계정을 찾고, 플랜(Free/Pro)도 그 계정에서 읽는다.
"""

import hashlib
import secrets
import time
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import LoginSession, User
from app.permissions import bind_user

COOKIE = "stemboard_session"
SESSION_DAYS = 30
# 틀린 비밀번호를 넣으면 잠깐 기다리게 해서, 마구 대입해 보는 것을 느리게 만든다
WRONG_LOGIN_DELAY = 0.7

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class LoginRequired(Exception):
    """로그인이 필요한 API를 로그인 없이 부름 → 401 {"code": "login_required"} (main.py에서 응답으로 바꿈)"""


def find_user(request: Request, db: Session) -> User | None:
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    row = db.get(LoginSession, token_hash(token))
    if row is None or row.expires_at <= datetime.now(UTC):
        return None
    return row.user


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    """로그인한 계정 (없으면 401). /api 아래 거의 모든 주소에 걸린다"""
    user = find_user(request, db)
    if user is None:
        raise LoginRequired()
    bind_user(db, user)  # 이 요청에서 프로젝트 권한을 확인할 때 쓴다
    return user


# ---------- API ----------

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=200)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    display_name: str
    plan: str
    language: str


class MeOut(BaseModel):
    user: UserOut | None


@router.get("/me", response_model=MeOut)
def me(request: Request, db: Session = Depends(get_db)):
    """화면이 처음 열릴 때: 로그인돼 있으면 계정, 아니면 null (→ 로그인 화면)"""
    return MeOut(user=find_user(request, db))


@router.post("/login", response_model=UserOut)
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.username == body.username.strip().lower()))
    if user is None or not verify_password(user.password_hash, body.password):
        time.sleep(WRONG_LOGIN_DELAY)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "아이디 또는 비밀번호가 맞지 않아요")

    token = secrets.token_urlsafe(32)
    db.add(LoginSession(token_hash=token_hash(token), user=user, expires_at=datetime.now(UTC) + timedelta(days=SESSION_DAYS)))
    # 만료된 세션은 로그인할 때마다 조금씩 정리
    db.execute(delete(LoginSession).where(LoginSession.expires_at <= datetime.now(UTC)))
    db.commit()
    response.set_cookie(
        COOKIE,
        token,
        max_age=SESSION_DAYS * 24 * 3600,
        httponly=True,  # 페이지 스크립트에서는 못 읽게
        samesite="lax",
        secure=request.url.scheme == "https",  # 배포(https)에서는 암호화된 연결로만
    )
    return user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(COOKIE)
    if token:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == token_hash(token)))
        db.commit()
    response.delete_cookie(COOKIE, samesite="lax")
