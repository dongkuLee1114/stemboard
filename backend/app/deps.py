from fastapi import Header

from app.config import settings
from app.plans import Plan
from app.storage import LocalStorage, Storage


def get_storage() -> Storage:
    return LocalStorage(settings.storage_dir)


def get_plan(x_plan: Plan = Header(default=Plan.FREE)) -> Plan:
    """임시: 요청 헤더 X-Plan으로 플랜을 정한다 (기본값 free).

    회원가입/로그인 단계에서 '로그인한 사용자의 플랜'을 읽도록 교체할 예정.
    """
    return x_plan