from fastapi import Header, HTTPException, status

from app.config import settings
from app.plans import Plan
from app.storage import LocalStorage, Storage
from app.translate import GeminiTranslator, Translator


def get_storage() -> Storage:
    return LocalStorage(settings.storage_dir)


def get_plan(x_plan: Plan = Header(default=Plan.FREE)) -> Plan:
    """임시: 요청 헤더 X-Plan으로 플랜을 정한다 (기본값 free).

    회원가입/로그인 단계에서 '로그인한 사용자의 플랜'을 읽도록 교체할 예정.
    """
    return x_plan


def require_pro_for(fields: set[str], sent: set[str], plan: Plan, what: str) -> None:
    """보낸 값 중에 Pro 전용 항목이 있는데 Free 플랜이면 막는다."""
    if plan is not Plan.PRO and fields & sent:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"{what}은(는) Pro 플랜에서 사용할 수 있습니다")


def get_translator() -> Translator | None:
    """번역기. backend/.env에 GEMINI_API_KEY가 없으면 None (번역 버튼이 안내 문구를 보여준다)"""
    if not settings.gemini_api_key:
        return None
    return GeminiTranslator(settings.gemini_api_key, settings.gemini_model)
