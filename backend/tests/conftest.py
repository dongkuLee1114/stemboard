import os

# 테스트는 개발용 DB(webdaw)가 아니라 테스트 전용 DB(webdaw_test)를 쓴다.
# app.config가 import되기 전에 환경변수를 바꿔야 하므로 이 코드가 파일 맨 위에 있어야 함
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://webdaw:webdaw_dev@localhost:5432/webdaw_test",
)

from pathlib import Path  # noqa: E402

import pytest  # noqa: E402
from fastapi import Depends, Header  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.db import engine  # noqa: E402

ALEMBIC_INI = Path(__file__).resolve().parent.parent / "alembic.ini"


@pytest.fixture(scope="session")
def migrated_db():
    """테스트 세션 시작 시 마이그레이션을 처음부터 적용 → 마이그레이션 파일 자체도 검증됨."""
    cfg = Config(str(ALEMBIC_INI))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    yield
    command.downgrade(cfg, "base")


@pytest.fixture
def db(migrated_db):
    """테스트마다 트랜잭션 안에서 실행하고 끝나면 롤백 → 테스트끼리 데이터가 섞이지 않음."""
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")
    yield session
    session.close()
    transaction.rollback()
    connection.close()


@pytest.fixture
def storage(tmp_path):
    from app.storage import LocalStorage

    return LocalStorage(tmp_path / "storage")


def get_db_dependency():
    from app.db import get_db

    return get_db


def header_user(x_plan: str = Header(default="free"), db=Depends(get_db_dependency())):
    """테스트 전용: 로그인한 사용자 대신. 'tester' 계정으로 로그인한 것처럼 하고, X-Plan 헤더로 플랜을 정한다
    (실제 서버는 헤더를 보지 않고 로그인한 계정의 플랜을 쓴다 → test_auth.py에서 확인)"""
    from sqlalchemy import select

    from app.models import User
    from app.permissions import bind_user

    user = db.scalar(select(User).where(User.username == "tester"))
    if user is None:
        user = User(username="tester", password_hash="-", display_name="Tester", plan="free", language="ko")
        db.add(user)
        db.flush()
    user.plan = x_plan if x_plan in ("free", "pro") else "free"
    bind_user(db, user)
    return user


@pytest.fixture
def client(db, storage):
    """API 테스트용 클라이언트. DB는 테스트 트랜잭션, 저장소는 임시 폴더로 바꿔 끼우고,
    로그인은 header_user로 대신한다 (기존 API 테스트는 로그인 절차 없이 기능만 본다)."""
    from fastapi.testclient import TestClient

    from app.auth import get_current_user
    from app.db import get_db
    from app.deps import get_storage
    from app.main import app

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_storage] = lambda: storage
    app.dependency_overrides[get_current_user] = header_user
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def real_client(db, storage):
    """로그인까지 진짜로 하는 클라이언트 (계정·쿠키·세션 테스트용)"""
    from fastapi.testclient import TestClient

    from app.db import get_db
    from app.deps import get_storage
    from app.main import app

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_storage] = lambda: storage
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def project(client):
    """API로 만든 테스트용 프로젝트 (JSON 응답)."""
    res = client.post("/api/projects", json={"name": "Test Project", "bpm": 128})
    assert res.status_code == 201
    return res.json()
