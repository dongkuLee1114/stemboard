"""실시간 동기화(live): 지문이 바뀌는 때, 바뀐 것만 보내기, 접속자 표시"""

import pytest

from app.presence import Presence
from app.routers import projects as projects_router
from tests.test_sharing import fast, make_project, two  # noqa: F401 (fixture)
from tests.test_tracks_api import add_clip, stem, track  # noqa: F401 (fixture)


@pytest.fixture(autouse=True)
def fresh_presence(monkeypatch):
    """테스트마다 접속자 목록을 새로"""
    monkeypatch.setattr(projects_router, "presence", Presence())


def live(client, project_id, since=None):
    res = client.get(f"/api/projects/{project_id}/live", params={"since": since} if since else {})
    assert res.status_code == 200, res.text
    return res.json()


def test_first_call_sends_whole_project(client, project):
    state = live(client, project["id"])
    assert state["project"]["id"] == project["id"]
    assert state["project"]["tracks"] == [] and state["project"]["stems"] == []
    assert len(state["version"]) == 20


def test_nothing_changed_sends_no_project(client, project):
    v = live(client, project["id"])["version"]
    again = live(client, project["id"], since=v)
    assert again["version"] == v
    assert again["project"] is None


@pytest.mark.parametrize(
    "change",
    [
        lambda c, p, t, s: add_clip(c, t["id"], stem_id=s["id"], start_tick=0),
        lambda c, p, t, s: c.patch(f"/api/tracks/{t['id']}", json={"gain_db": -6}),
        lambda c, p, t, s: c.patch(f"/api/projects/{p['id']}", json={"bpm": 140}),
        lambda c, p, t, s: c.post(f"/api/projects/{p['id']}/memos", json={"tick": 0, "author": "x", "text": "hi"}),
        lambda c, p, t, s: c.post(f"/api/tracks/{t['id']}/effects", json={"type": "eq"}, headers={"X-Plan": "pro"}),
        lambda c, p, t, s: c.patch(f"/api/stems/{s['id']}", json={"bpm": 128}),
        lambda c, p, t, s: c.post(f"/api/projects/{p['id']}/tracks", json={}),
        lambda c, p, t, s: c.delete(f"/api/tracks/{t['id']}"),
    ],
    ids=["clip", "track volume", "project bpm", "memo", "effect", "stem bpm", "new track", "delete track"],
)
def test_any_change_changes_version(client, project, track, stem, change):
    v = live(client, project["id"])["version"]
    res = change(client, project, track, stem)
    assert res.status_code < 300, res.text
    after = live(client, project["id"], since=v)
    assert after["version"] != v
    assert after["project"] is not None  # 바뀐 프로젝트를 같이 보낸다


def test_live_needs_access(two):
    free, pro = two
    p = make_project(free, "혼자")
    assert pro.get(f"/api/projects/{p['id']}/live").status_code == 404
    free.cookies.clear()
    assert free.get(f"/api/projects/{p['id']}/live").status_code == 401


def test_viewers_of_shared_project(two):
    free, pro = two
    p = make_project(free, "같이")
    token = free.post(f"/api/projects/{p['id']}/share").json()["token"]
    assert pro.post("/api/projects/join", json={"token": token}).status_code == 200

    assert [v["display_name"] for v in live(free, p["id"])["viewers"]] == ["free"]
    names = [v["display_name"] for v in live(pro, p["id"])["viewers"]]
    assert names == ["free", "Pro 체험"]  # 들어온 순서
    # 나가면 바로 빠진다
    assert pro.delete(f"/api/projects/{p['id']}/live").status_code == 204
    assert [v["display_name"] for v in live(free, p["id"])["viewers"]] == ["free"]


def test_presence_expires_after_silence():
    now = [0.0]
    pres = Presence(clock=lambda: now[0], ttl=10)
    pres.touch(1, 1, "a")
    now[0] = 5
    assert [v.display_name for v in pres.touch(1, 2, "b")] == ["a", "b"]
    now[0] = 12  # a는 12초째 소식 없음, b는 7초
    assert [v.display_name for v in pres.viewers(1)] == ["b"]
    now[0] = 30
    assert pres.viewers(1) == []
    assert pres.viewers(999) == []
