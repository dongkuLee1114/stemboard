"""배포 때 FastAPI가 빌드된 화면(frontend/dist)을 함께 보내는 부분"""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.main import IMMUTABLE, mount_frontend


@pytest.fixture
def dist(tmp_path):
    d = tmp_path / "dist"
    (d / "assets").mkdir(parents=True)
    (d / "index.html").write_text("<!doctype html><title>Stemboard</title>")
    (d / "assets" / "index-3f2a.js").write_text("console.log('app')")
    (d / "favicon.svg").write_text("<svg/>")
    (tmp_path / "secret.txt").write_text("do not serve")
    return d


@pytest.fixture
def web(dist):
    app = FastAPI()

    @app.get("/api/ping")
    def ping():
        return {"pong": True}

    mount_frontend(app, dist)
    return TestClient(app)


def test_root_serves_index(web):
    res = web.get("/")
    assert res.status_code == 200 and "Stemboard" in res.text
    assert res.headers["cache-control"] == "no-cache"


def test_unknown_page_path_falls_back_to_index(web):
    assert "Stemboard" in web.get("/projects/12").text


def test_hashed_assets_cached_forever(web):
    res = web.get("/assets/index-3f2a.js")
    assert res.text == "console.log('app')"
    assert res.headers["cache-control"] == IMMUTABLE


def test_public_files_revalidated(web):
    res = web.get("/favicon.svg")
    assert res.text == "<svg/>" and res.headers["cache-control"] == "no-cache"


def test_api_routes_win_and_unknown_api_is_404(web):
    assert web.get("/api/ping").json() == {"pong": True}
    res = web.get("/api/nothing")
    assert res.status_code == 404 and "Stemboard" not in res.text


@pytest.mark.parametrize("path", ["/%2e%2e/secret.txt", "/..%2Fsecret.txt", "/assets/%2e%2e/%2e%2e/secret.txt"])
def test_cannot_escape_dist(web, path):
    assert "do not serve" not in web.get(path).text


def test_missing_build_fails_loudly(tmp_path):
    with pytest.raises(RuntimeError, match="npm run build"):
        mount_frontend(FastAPI(), tmp_path)


def test_head_requests_work(web):
    res = web.head("/assets/index-3f2a.js")
    assert res.status_code == 200 and res.headers["cache-control"] == IMMUTABLE
    assert web.head("/").status_code == 200
