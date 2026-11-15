"""계정마다 따로인 프로젝트 · 링크 공유 (실제 로그인으로)"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.accounts import claim_orphans, upsert_user
from app.models import Project, ProjectMember, User
from app.routers import projects as projects_router
from tests.test_stems_api import upload, wav_bytes


@pytest.fixture(autouse=True)
def fast(monkeypatch):
    from app import auth

    monkeypatch.setattr(auth, "WRONG_LOGIN_DELAY", 0)
    monkeypatch.setattr(projects_router, "WRONG_TOKEN_DELAY", 0)


@pytest.fixture
def two(db, storage):
    """free·pro 두 브라우저 (같은 테스트 DB)"""
    from app.db import get_db
    from app.deps import get_storage
    from app.main import app

    upsert_user(db, "free", "free", "free", None, "ko")
    upsert_user(db, "pro", "pro", "pro", "Pro 체험", "ko")
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_storage] = lambda: storage
    clients = {}
    for name in ("free", "pro"):
        c = TestClient(app)
        assert c.post("/api/auth/login", json={"username": name, "password": name}).status_code == 200
        clients[name] = c
    yield clients["free"], clients["pro"]
    app.dependency_overrides.clear()


def make_project(c, name):
    return c.post("/api/projects", json={"name": name}).json()


def ids(c):
    return [p["id"] for p in c.get("/api/projects").json()]


# ---------- 계정마다 따로 ----------


def test_each_account_sees_only_own_projects(two):
    free, pro = two
    a = make_project(free, "Free 곡")
    b = make_project(pro, "Pro 곡")
    assert ids(free) == [a["id"]]
    assert ids(pro) == [b["id"]]


def test_cannot_open_others_project_by_id(two):
    """주소의 번호를 바꿔 넣어도 남의 프로젝트는 '없음'"""
    free, pro = two
    b = make_project(pro, "Pro 곡")
    track = pro.post(f"/api/projects/{b['id']}/tracks", json={"name": "Drums"}).json()
    stem = upload(pro, b["id"], wav_bytes()).json()
    memo = pro.post(f"/api/projects/{b['id']}/memos", json={"tick": 0, "text": "비밀"}).json()
    clip = pro.post(f"/api/tracks/{track['id']}/clips", json={"stem_id": stem["id"], "start_tick": 0}).json()
    effect = pro.post(f"/api/tracks/{track['id']}/effects", json={"type": "eq"}).json()

    attempts = [
        free.get(f"/api/projects/{b['id']}"),
        free.patch(f"/api/projects/{b['id']}", json={"name": "해킹"}),
        free.delete(f"/api/projects/{b['id']}"),
        free.post(f"/api/projects/{b['id']}/tracks", json={}),
        free.patch(f"/api/tracks/{track['id']}", json={"name": "x"}),
        free.delete(f"/api/tracks/{track['id']}"),
        free.patch(f"/api/clips/{clip['id']}", json={"start_tick": 10}),
        free.delete(f"/api/clips/{clip['id']}"),
        free.patch(f"/api/effects/{effect['id']}", json={"enabled": False}),
        free.get(f"/api/stems/{stem['id']}/audio"),
        free.get(f"/api/stems/{stem['id']}/peaks"),
        free.delete(f"/api/stems/{stem['id']}"),
        upload(free, b["id"], wav_bytes(value=0.2)),
        free.patch(f"/api/memos/{memo['id']}", json={"text": "x"}),
        free.post(f"/api/memos/{memo['id']}/translations", json={"target": "en"}),
        free.post(f"/api/projects/{b['id']}/share"),
        free.post(f"/api/projects/{b['id']}/clips/batch", json={"delete": [clip["id"]]}),
    ]
    assert [r.status_code for r in attempts] == [404] * len(attempts)
    # pro의 프로젝트는 그대로
    detail = pro.get(f"/api/projects/{b['id']}").json()
    assert detail["name"] == "Pro 곡" and len(detail["tracks"][0]["clips"]) == 1


def test_missing_and_forbidden_look_the_same(two):
    free, pro = two
    b = make_project(pro, "Pro 곡")
    hidden = free.get(f"/api/projects/{b['id']}")
    missing = free.get("/api/projects/999999")
    assert (hidden.status_code, hidden.json()) == (missing.status_code, missing.json())


# ---------- 링크 공유 ----------


def test_share_link_lets_other_account_in(two):
    free, pro = two
    b = make_project(pro, "같이 할 곡")
    link = pro.post(f"/api/projects/{b['id']}/share").json()
    assert link["project_id"] == b["id"] and len(link["token"]) >= 30
    assert pro.post(f"/api/projects/{b['id']}/share").json() == link  # 같은 링크

    joined = free.post("/api/projects/join", json={"token": link["token"]})
    assert joined.status_code == 200 and joined.json()["id"] == b["id"]
    # 이제 free도 열고 고칠 수 있고, 목록에 '공유받은 프로젝트'로 보인다
    assert free.get(f"/api/projects/{b['id']}").status_code == 200
    assert free.post(f"/api/projects/{b['id']}/tracks", json={"name": "Free가 만든 트랙"}).status_code == 201
    row = next(p for p in free.get("/api/projects").json() if p["id"] == b["id"])
    assert row["role"] == "member" and row["owner_name"] == "Pro 체험"
    assert next(p for p in pro.get("/api/projects").json() if p["id"] == b["id"])["role"] == "owner"
    # 다시 들어와도 한 번만 등록
    free.post("/api/projects/join", json={"token": link["token"]})


def test_member_plan_is_still_their_own(two):
    """free가 pro의 프로젝트에 들어와도 Pro 기능은 잠겨 있다 (플랜은 사람 기준)"""
    free, pro = two
    b = make_project(pro, "같이 할 곡")
    track = pro.post(f"/api/projects/{b['id']}/tracks", json={}).json()
    free.post("/api/projects/join", json={"token": pro.post(f"/api/projects/{b['id']}/share").json()["token"]})
    assert free.post(f"/api/tracks/{track['id']}/effects", json={"type": "eq"}).status_code == 403
    assert pro.post(f"/api/tracks/{track['id']}/effects", json={"type": "eq"}).status_code == 201


def test_wrong_token(two):
    free, _ = two
    res = free.post("/api/projects/join", json={"token": "x" * 32})
    assert res.status_code == 404 and "공유 링크" in res.json()["detail"]


def test_join_needs_login(real_client):
    assert real_client.post("/api/projects/join", json={"token": "x" * 32}).status_code == 401


def test_owner_joining_own_link_is_noop(two, db):
    _, pro = two
    b = make_project(pro, "곡")
    token = pro.post(f"/api/projects/{b['id']}/share").json()["token"]
    assert pro.post("/api/projects/join", json={"token": token}).status_code == 200
    assert db.scalars(select(ProjectMember)).all() == []


def test_only_owner_can_delete_member_can_leave(two):
    free, pro = two
    b = make_project(pro, "곡")
    free.post("/api/projects/join", json={"token": pro.post(f"/api/projects/{b['id']}/share").json()["token"]})
    res = free.delete(f"/api/projects/{b['id']}")
    assert res.status_code == 403 and "만든 사람만" in res.json()["detail"]
    # 목록에서 빼기
    assert free.delete(f"/api/projects/{b['id']}/membership").status_code == 204
    assert b["id"] not in ids(free)
    assert free.get(f"/api/projects/{b['id']}").status_code == 404
    assert free.delete(f"/api/projects/{b['id']}/membership").status_code == 404
    # 주인은 그대로, 지울 수도 있다
    assert pro.delete(f"/api/projects/{b['id']}").status_code == 204


def test_owner_delete_removes_members(two, db):
    free, pro = two
    b = make_project(pro, "곡")
    free.post("/api/projects/join", json={"token": pro.post(f"/api/projects/{b['id']}/share").json()["token"]})
    pro.delete(f"/api/projects/{b['id']}")
    assert db.scalars(select(ProjectMember)).all() == []
    assert ids(free) == []


# ---------- 예전 프로젝트 (주인 없음) ----------


def test_ownerless_projects_hidden_until_claimed(two, db):
    free, pro = two
    old = Project(name="로그인 전에 만든 곡")
    db.add(old)
    db.flush()
    assert old.id not in ids(pro) and pro.get(f"/api/projects/{old.id}").status_code == 404
    count = claim_orphans(db, db.scalar(select(User).where(User.username == "pro")))
    assert count == 1
    assert old.id in ids(pro) and old.id not in ids(free)
