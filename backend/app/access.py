"""배포용 접근 제한: 초대 코드.

INVITE_CODE 환경변수가 있으면, 그 코드를 한 번 입력한 브라우저만 API를 쓸 수 있다.
입력에 성공하면 쿠키를 주고, 이후 요청(오디오 포함)은 쿠키로 확인한다.
회원가입·로그인이 생기면 이 자리를 '로그인한 사용자 확인'으로 바꾼다.
"""

import hashlib
import hmac
import time

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app.config import settings

COOKIE = "stemboard_invite"
COOKIE_DAYS = 30

# 코드 없이도 열려 있어야 하는 주소: 서버 상태 확인(Render가 주기적으로 부름), 코드 입력 자체
OPEN_PATHS = frozenset({"/api/health", "/api/invite"})

# 틀린 코드를 넣으면 잠깐 기다리게 해서, 코드를 마구 대입해 보는 것을 느리게 만든다
WRONG_CODE_DELAY = 0.7


def invite_token(code: str) -> str:
    """쿠키에 넣을 값. 코드 자체가 아니라 코드에서 만든 지문 → 쿠키가 보여도 코드는 안 드러남.
    INVITE_CODE를 바꾸면 예전 쿠키는 자동으로 무효가 된다."""
    return hmac.new(code.encode(), b"stemboard-invite-v1", hashlib.sha256).hexdigest()


def invite_required() -> bool:
    return bool(settings.invite_code)


def has_access(request: Request) -> bool:
    code = settings.invite_code
    if not code:
        return True
    return hmac.compare_digest(request.cookies.get(COOKIE, ""), invite_token(code))


def needs_invite(path: str) -> bool:
    return path.startswith("/api/") and path not in OPEN_PATHS


router = APIRouter(tags=["access"])


class InviteStatus(BaseModel):
    required: bool
    ok: bool


class InviteRequest(BaseModel):
    code: str = Field(min_length=1, max_length=200)


@router.get("/invite", response_model=InviteStatus)
def invite_status(request: Request):
    """화면이 처음 열릴 때: 코드 입력 화면을 보여줘야 하는지"""
    return InviteStatus(required=invite_required(), ok=has_access(request))


@router.post("/invite", status_code=status.HTTP_204_NO_CONTENT)
def enter_invite(body: InviteRequest, request: Request, response: Response):
    code = settings.invite_code
    if not code:
        return  # 제한이 꺼져 있으면 아무 코드나 통과
    if not hmac.compare_digest(body.code.strip().encode(), code.encode()):
        time.sleep(WRONG_CODE_DELAY)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "초대 코드가 맞지 않아요")
    response.set_cookie(
        COOKIE,
        invite_token(code),
        max_age=COOKIE_DAYS * 24 * 3600,
        httponly=True,  # 페이지 스크립트에서는 못 읽게
        samesite="lax",
        secure=request.url.scheme == "https",  # 배포(https)에서는 암호화된 연결로만 보냄
    )
