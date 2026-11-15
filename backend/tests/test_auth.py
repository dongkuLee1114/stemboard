"""로그인 · 로그아웃 · 플랜은 계정에서 · 계정 만들기 명령어"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app import auth
from app.accounts import upsert_user
from app.auth import COOKIE, hash_password, token_hash, verify_password
from app.models import LoginSession, Project, User


@pytest.fixture(autouse=True)
def no_delay(monkeypatch):
    monkeypatch.setattr(auth, "WRONG_LOGIN_DELAY", 0)


@pytest.fixture
def accounts(db):
    upsert_user(db, "free", "free", "free", None, "ko")
    upsert_user(db, "pro", "pro", "pro", "Pro 체험", "ko")


@pytest.fixture
def proj(db, accounts):
    """pro 계정의 프로젝트"""
    pro = db.scalar(select(User).where(User.username == "pro"))
    p = Project(name="Demo", owner_id=pro.id)
    db.add(p)
    db.flush()
    return p


def login(c, username, password):
    return c.post("/api/auth/login", json={"username": username, "password": password})


# ---------- 비밀번호 ----------


def test_password_stored_as_hash_only(db, accounts):
    user = db.scalar(select(User).where(User.username == "pro"))
    assert user.password_hash != "pro" and user.password_hash.startswith("$argon2")
    assert verify_password(user.password_hash, "pro")
    assert not verify_password(user.password_hash, "Pro")


def test_verify_handles_garbage_hash():
    assert not verify_password("not-a-hash", "x")
    assert verify_password(hash_password("x"), "x")


# ---------- 로그인 ----------


def test_not_logged_in(real_client, proj):
    assert real_client.get("/api/auth/me").json() == {"user": None}
    res = real_client.get(f"/api/projects/{proj.id}")
    assert res.status_code == 401 and res.json() == {"detail": "로그인이 필요해요", "code": "login_required"}
    assert real_client.get("/api/projects").status_code == 401
    assert real_client.get("/api/health").status_code == 200  # Render 상태 확인은 열려 있음


def test_login_and_me(real_client, accounts, proj):
    res = login(real_client, "pro", "pro")
    assert res.status_code == 200
    assert res.json() == {"id": res.json()["id"], "username": "pro", "display_name": "Pro 체험", "plan": "pro", "language": "ko"}
    cookie = res.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=lax" in cookie and "Secure" not in cookie  # http 테스트 서버
    assert real_client.get("/api/auth/me").json()["user"]["username"] == "pro"
    assert real_client.get(f"/api/projects/{proj.id}").status_code == 200


def test_username_is_case_insensitive(real_client, accounts):
    assert login(real_client, "  PRO ", "pro").status_code == 200


@pytest.mark.parametrize("username,password", [("pro", "wrong"), ("pro", "PRO"), ("nobody", "pro"), ("free", "pro")])
def test_wrong_login(real_client, accounts, username, password):
    res = login(real_client, username, password)
    assert res.status_code == 401
    assert res.json()["detail"] == "아이디 또는 비밀번호가 맞지 않아요"  # 아이디가 있는지 없는지 알려주지 않음
    assert COOKIE not in res.cookies
    assert real_client.get("/api/auth/me").json() == {"user": None}


def test_token_stored_hashed(real_client, accounts, db):
    res = login(real_client, "free", "free")
    token = res.cookies[COOKIE]
    rows = db.scalars(select(LoginSession)).all()
    assert [r.token_hash for r in rows] == [token_hash(token)]
    assert token not in [r.token_hash for r in rows]


def test_cookie_secure_on_https(db, storage, accounts):
    from fastapi.testclient import TestClient

    from app.db import get_db
    from app.main import app

    app.dependency_overrides[get_db] = lambda: db
    try:
        with TestClient(app, base_url="https://testserver") as c:
            assert "Secure" in login(c, "free", "free").headers["set-cookie"]
    finally:
        app.dependency_overrides.clear()


def test_expired_session_is_logged_out(real_client, accounts, db, proj):
    login(real_client, "free", "free")
    for row in db.scalars(select(LoginSession)):
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db.flush()
    assert real_client.get(f"/api/projects/{proj.id}").status_code == 401


def test_forged_cookie_rejected(real_client, accounts, proj):
    real_client.cookies.set(COOKIE, "made-up-token")
    assert real_client.get(f"/api/projects/{proj.id}").status_code == 401


# ---------- 로그아웃 ----------


def test_logout_invalidates_session_on_server(real_client, accounts, db, proj):
    token = login(real_client, "pro", "pro").cookies[COOKIE]
    res = real_client.post("/api/auth/logout")
    assert res.status_code == 204
    assert db.scalars(select(LoginSession)).all() == []
    # 같은 쿠키를 다시 써도(예: 복사해 둔 쿠키) 통하지 않음
    real_client.cookies.set(COOKIE, token)
    assert real_client.get(f"/api/projects/{proj.id}").status_code == 401


def test_logout_without_login_is_fine(real_client):
    assert real_client.post("/api/auth/logout").status_code == 204


def test_two_browsers_independent(real_client, accounts, db):
    from fastapi.testclient import TestClient

    from app.main import app

    login(real_client, "free", "free")
    other = TestClient(app)
    login(other, "pro", "pro")
    assert real_client.get("/api/auth/me").json()["user"]["plan"] == "free"
    assert other.get("/api/auth/me").json()["user"]["plan"] == "pro"
    real_client.post("/api/auth/logout")
    assert other.get("/api/auth/me").json()["user"]["plan"] == "pro"  # 다른 브라우저는 그대로


# ---------- 플랜은 계정에서 ----------


def add_eq(c, track_id, headers=None):
    return c.post(f"/api/tracks/{track_id}/effects", json={"type": "eq"}, headers=headers or {})


def test_free_account_cannot_use_pro_even_with_header(real_client, accounts):
    login(real_client, "free", "free")
    mine = real_client.post("/api/projects", json={"name": "Free 프로젝트"}).json()
    track = real_client.post(f"/api/projects/{mine['id']}/tracks", json={}).json()
    assert add_eq(real_client, track["id"]).status_code == 403
    # 예전처럼 X-Plan: pro 헤더를 보내도 통하지 않는다
    assert add_eq(real_client, track["id"], {"X-Plan": "pro"}).status_code == 403


def test_pro_account_can_use_pro(real_client, accounts, proj):
    login(real_client, "pro", "pro")
    track = real_client.post(f"/api/projects/{proj.id}/tracks", json={}).json()
    assert add_eq(real_client, track["id"]).status_code == 201


def test_memo_author_is_account_name(real_client, accounts, proj):
    login(real_client, "pro", "pro")
    res = real_client.post(f"/api/projects/{proj.id}/memos", json={"tick": 0, "author": "누군가", "text": "hi"})
    assert res.status_code == 201 and res.json()["author"] == "Pro 체험"


# ---------- 계정 명령어 ----------


def test_upsert_creates_then_updates_and_logs_out(real_client, db, proj):
    user, created = upsert_user(db, "Demo", "one", "free", None, "en")
    assert created and user.username == "demo" and user.display_name == "demo" and user.language == "en"
    login(real_client, "demo", "one")
    user, created = upsert_user(db, "demo", "two", "pro", "Demo Pro", "ko")
    assert not created and user.plan == "pro" and user.display_name == "Demo Pro"
    # 비밀번호를 바꾸면 기존 로그인은 끊긴다
    assert real_client.get(f"/api/projects/{proj.id}").status_code == 401
    assert login(real_client, "demo", "one").status_code == 401
    assert login(real_client, "demo", "two").json()["plan"] == "pro"


def test_db_rejects_unknown_plan(db):
    import sqlalchemy.exc

    db.add(User(username="x", password_hash="h", display_name="x", plan="gold"))
    with pytest.raises(sqlalchemy.exc.IntegrityError):
        db.flush()
    db.rollback()
