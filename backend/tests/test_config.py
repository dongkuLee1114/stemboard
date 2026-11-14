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
    s = Settings(**BASE, database_url="postgresql://x", invite_code="  ", gemini_api_key="")
    assert s.invite_code is None and s.gemini_api_key is None


def test_defaults_are_local_and_open():
    s = Settings(**BASE, database_url="postgresql://x")
    assert s.storage_backend == "local" and s.invite_code is None and s.frontend_dist is None
