"""초대 코드 접근 제한과 업로드 크기 제한"""

import pytest
from fastapi.testclient import TestClient

from app import access
from app.config import settings

from tests.test_stems_api import upload, wav_bytes

CODE = "stem-2026"


def api_call(client):
    """아무 API 하나 (프로젝트 만들기)"""
    return client.post("/api/projects", json={"name": "P", "bpm": 120})


@pytest.fixture
def invite(monkeypatch):
    monkeypatch.setattr(settings, "invite_code", CODE)
    monkeypatch.setattr(access, "WRONG_CODE_DELAY", 0)


# ---------- 제한이 꺼져 있을 때 (로컬 개발, 다른 테스트들) ----------


def test_open_when_no_code(client):
    assert api_call(client).status_code == 201
    assert client.get("/api/invite").json() == {"required": False, "ok": True}


# ---------- 제한이 켜져 있을 때 ----------


def test_api_blocked_without_code(invite, client):
    res = api_call(client)
    assert res.status_code == 401
    assert res.json()["code"] == "invite_required"


def test_health_and_invite_stay_open(invite, client):
    assert client.get("/api/health").status_code == 200  # Render가 서버 상태를 확인하는 주소
    assert client.get("/api/invite").json() == {"required": True, "ok": False}


def test_wrong_code_rejected(invite, client):
    res = client.post("/api/invite", json={"code": "nope"})
    assert res.status_code == 401
    assert "stemboard_invite" not in res.cookies
    assert api_call(client).status_code == 401


def test_right_code_unlocks_everything(invite, client):
    res = client.post("/api/invite", json={"code": f"  {CODE} "})  # 앞뒤 공백은 무시
    assert res.status_code == 204
    cookie = res.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=lax" in cookie
    assert CODE not in cookie  # 쿠키에 코드 원문은 없음
    assert client.get("/api/invite").json() == {"required": True, "ok": True}
    assert api_call(client).status_code == 201


def test_audio_needs_code_too(client, project, monkeypatch):
    # 제한을 켜기 전에 올린 스템도, 코드 없는 브라우저는 들을 수 없어야 한다
    monkeypatch.setattr(access, "WRONG_CODE_DELAY", 0)
    stem = upload(client, project["id"], wav_bytes()).json()
    monkeypatch.setattr(settings, "invite_code", CODE)
    assert client.get(f"/api/stems/{stem['id']}/audio").status_code == 401
    client.post("/api/invite", json={"code": CODE})
    assert client.get(f"/api/stems/{stem['id']}/audio").status_code == 200


def test_changing_code_invalidates_old_cookies(invite, client, monkeypatch):
    client.post("/api/invite", json={"code": CODE})
    monkeypatch.setattr(settings, "invite_code", "new-code")
    assert api_call(client).status_code == 401


def test_forged_cookie_rejected(invite, client):
    client.cookies.set(access.COOKIE, "0" * 64)
    assert api_call(client).status_code == 401


def test_cookie_is_secure_on_https(invite, db):
    from app.main import app

    with TestClient(app, base_url="https://testserver") as c:
        res = c.post("/api/invite", json={"code": CODE})
    assert "Secure" in res.headers["set-cookie"]


def test_cookie_not_secure_on_plain_http(invite, client):
    res = client.post("/api/invite", json={"code": CODE})
    assert "Secure" not in res.headers["set-cookie"]


# ---------- 업로드 크기 제한 ----------


def test_too_large_upload_rejected_before_reading(client, project, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_mb", 1)
    res = upload(client, project["id"], wav_bytes(seconds=8))  # 약 2MB
    assert res.status_code == 413
    assert "1MB" in res.json()["detail"]


def test_upload_under_limit_ok(client, project, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_mb", 1)
    assert upload(client, project["id"], wav_bytes(seconds=1)).status_code == 201
