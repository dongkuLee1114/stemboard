import pytest
from pydantic import ValidationError

from app.config import Settings

BASE = {"_env_file": None}


@pytest.mark.parametrize(
    "given",
    ["postgresql://u:p@ep-x.neon.tech/neondb?sslmode=require", "postgres://u:p@ep-x.neon.tech/neondb?sslmode=require"],
)
def test_plain_postgres_url_gets_psycopg_driver(given):
    s = Settings(**BASE, database_url=given)
    assert s.database_url == "postgresql+psycopg://u:p@ep-x.neon.tech/neondb?sslmode=require"


def test_psycopg_url_unchanged():
    url = "postgresql+psycopg://webdaw:webdaw_dev@localhost:5432/webdaw"
    assert Settings(**BASE, database_url=url).database_url == url


def test_r2_requires_all_credentials():
    with pytest.raises(ValidationError, match="R2_SECRET_ACCESS_KEY, R2_BUCKET"):
        Settings(**BASE, database_url="postgresql://x", storage_backend="r2", r2_account_id="a", r2_access_key_id="b")


def test_r2_complete_ok():
    s = Settings(
        **BASE,
        database_url="postgresql://x",
        storage_backend="r2",
        r2_account_id="a",
        r2_access_key_id="b",
        r2_secret_access_key="c",
        r2_bucket="d",
    )
    assert s.storage_backend == "r2"


def test_blank_values_mean_unset():
    s = Settings(**BASE, database_url="postgresql://x", gemini_api_key="  ")
    assert s.gemini_api_key is None


def test_defaults_are_local():
    s = Settings(**BASE, database_url="postgresql://x")
    assert s.storage_backend == "local" and s.frontend_dist is None


def test_leftover_old_env_values_do_not_break_startup(monkeypatch, tmp_path):
    # Render에 예전 INVITE_CODE가 남아 있거나 .env에 안 쓰는 값이 있어도 서버가 켜져야 한다
    monkeypatch.setenv("INVITE_CODE", "asdf")
    env = tmp_path / ".env"
    env.write_text("DATABASE_URL=postgresql://x\nINVITE_CODE=asdf\nSOMETHING_OLD=1\n")
    s = Settings(_env_file=env)
    assert s.database_url.startswith("postgresql+psycopg://")
