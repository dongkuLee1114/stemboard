from pathlib import Path
from typing import Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    database_url: str

    # ---------- 파일 저장소 ----------
    # local: 내 컴퓨터 폴더 (개발용). r2: Cloudflare R2 (배포용. 서버 디스크는 재시작하면 지워진다)
    storage_backend: Literal["local", "r2"] = "local"
    storage_dir: Path = Path("storage")
    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket: str | None = None
    # 비워 두면 https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com. 테스트에서 가짜 S3 서버를 쓸 때만 지정
    r2_endpoint_url: str | None = None

    # 스템 업로드 한 번의 최대 크기 (MB). 192kHz 32비트 스테레오 5분이 약 460MB
    max_upload_mb: int = 500

    # ---------- 접근 제한 ----------
    # 값이 있으면 이 코드를 입력한 사람만 쓸 수 있다 (배포용). 비워 두면 누구나 (로컬 개발)
    invite_code: str | None = None

    # ---------- 화면 ----------
    # 빌드된 프론트엔드 폴더 (frontend/dist). 지정하면 FastAPI가 화면까지 함께 보낸다 (배포용)
    frontend_dist: Path | None = None

    # 메모 번역 (Gemini). 키가 없으면 번역 버튼이 "키가 설정되지 않았어요"로 안내한다
    gemini_api_key: str | None = None
    # 모델 이름은 자주 바뀌어서 .env에서 바꿀 수 있게 (AI Studio에서 쓸 수 있는 이름 확인).
    # 짧은 메모 번역에는 빠른 Lite가 맞다 (flash-latest는 답하기 전에 오래 '생각'해서 20초를 넘기기도 함)
    gemini_model: str = "gemini-flash-lite-latest"

    @field_validator("database_url")
    @classmethod
    def use_psycopg_driver(cls, url: str) -> str:
        """Neon·Render가 주는 postgres:// / postgresql:// 주소를 그대로 붙여 넣어도 되게 psycopg 드라이버를 지정한다"""
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix) :]
        return url

    @field_validator("invite_code", "gemini_api_key", "r2_account_id", "r2_access_key_id", "r2_secret_access_key", "r2_bucket")
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        """환경변수를 빈 값으로 두면 '설정 안 함'으로 본다 (앞뒤 공백도 정리)"""
        value = (value or "").strip()
        return value or None

    @model_validator(mode="after")
    def r2_needs_credentials(self) -> "Settings":
        """R2를 쓰겠다고 해 놓고 값이 빠져 있으면, 업로드할 때가 아니라 서버가 켜질 때 바로 알려준다"""
        if self.storage_backend == "r2":
            names = ("r2_account_id", "r2_access_key_id", "r2_secret_access_key", "r2_bucket")
            missing = [n.upper() for n in names if not getattr(self, n)]
            if missing:
                raise ValueError(f"STORAGE_BACKEND=r2 인데 환경변수가 비어 있습니다: {', '.join(missing)}")
        return self


settings = Settings()
