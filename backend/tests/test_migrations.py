from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext

import app.models  # noqa: F401  모델 등록
from app.db import Base, engine


def test_models_match_migrations(migrated_db):
    """models.py와 마이그레이션 파일이 어긋나 있으면 실패한다 (마이그레이션 빼먹기 방지)."""
    with engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
    assert diff == []