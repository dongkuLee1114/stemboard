from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    database_url: str
    storage_dir: Path = Path("storage")

    # 메모 번역 (Gemini). 키가 없으면 번역 버튼이 "키가 설정되지 않았어요"로 안내한다
    gemini_api_key: str | None = None
    # 모델 이름은 자주 바뀌어서 .env에서 바꿀 수 있게 (AI Studio에서 쓸 수 있는 이름 확인)
    gemini_model: str = "gemini-flash-latest"


settings = Settings()
