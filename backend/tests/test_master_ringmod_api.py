import pytest

PRO = {"X-Plan": "pro"}


@pytest.fixture
def track(client, project):
    return client.post(f"/api/projects/{project['id']}/tracks", json={}).json()


def patch_project(client, project_id, body, headers=None):
    return client.patch(f"/api/projects/{project_id}", json=body, headers=headers or {})


# ---------- 마스터 볼륨 ----------


def test_new_project_defaults(project):
    assert project["master_gain_db"] == 0
    assert project["rm_on"] is True
    assert project["rm_mix"] == 1
    assert project["rm_drive_db"] == 0
    assert project["rm_lpf_hz"] == 20000
    assert project["rm_attack_ms"] == 0  # 기본은 순수 RMSC (엔벨로프 없음)
    assert project["rm_release_ms"] == 0


def test_free_can_change_master_volume(client, project):
    res = patch_project(client, project["id"], {"master_gain_db": -6.5})
    assert res.status_code == 200
    assert res.json()["master_gain_db"] == -6.5
    assert client.get(f"/api/projects/{project['id']}").json()["master_gain_db"] == -6.5


@pytest.mark.parametrize("value", [-61, 6.5, None, "loud"])
def test_master_volume_range(client, project, value):
    assert patch_project(client, project["id"], {"master_gain_db": value}).status_code == 422


# ---------- 링 모듈레이션 설정 (프로젝트) ----------


def test_pro_changes_ring_mod_settings(client, project):
    body = {
        "rm_on": False,
        "rm_mix": 0.5,
        "rm_drive_db": 6,
        "rm_lpf_hz": 300,
        "rm_attack_ms": 5,
        "rm_release_ms": 180,
    }
    res = patch_project(client, project["id"], body, PRO)
    assert res.status_code == 200
    assert {k: res.json()[k] for k in body} == body


@pytest.mark.parametrize(
    "body",
    [
        {"rm_on": False},
        {"rm_mix": 0.3},
        {"rm_drive_db": 3},
        {"rm_lpf_hz": 500},
        {"rm_attack_ms": 10},
        {"rm_release_ms": 100},
        {"bpm": 100, "rm_mix": 0.2},
    ],
)
def test_free_cannot_change_ring_mod(client, project, body):
    res = patch_project(client, project["id"], body)
    assert res.status_code == 403
    after = client.get(f"/api/projects/{project['id']}").json()
    assert after["bpm"] == project["bpm"]  # 섞여 온 다른 값도 저장되지 않음
    assert after["rm_mix"] == 1


@pytest.mark.parametrize(
    "body",
    [
        {"rm_mix": 1.5},
        {"rm_mix": -0.1},
        {"rm_drive_db": 25},
        {"rm_lpf_hz": 10},
        {"rm_lpf_hz": 30000},
        {"rm_on": None},
        {"rm_attack_ms": -1},
        {"rm_attack_ms": 101},
        {"rm_release_ms": 1001},
    ],
)
def test_ring_mod_ranges(client, project, body):
    assert patch_project(client, project["id"], body, PRO).status_code == 422


# ---------- 트랙 SC / RM ----------


def test_new_track_defaults(track):
    assert track["sidechain"] is False  # SC는 직접 켠 트랙만
    assert track["ring_mod"] is True  # 기본은 모든 트랙이 링 모듈레이션을 받음


def test_pro_turns_on_sidechain_and_off_ring_mod(client, project, track):
    res = client.patch(f"/api/tracks/{track['id']}", json={"sidechain": True, "ring_mod": False}, headers=PRO)
    assert res.status_code == 200
    assert (res.json()["sidechain"], res.json()["ring_mod"]) == (True, False)
    t = client.get(f"/api/projects/{project['id']}").json()["tracks"][0]
    assert (t["sidechain"], t["ring_mod"]) == (True, False)


@pytest.mark.parametrize("body", [{"sidechain": True}, {"ring_mod": False}, {"gain_db": -3, "sidechain": True}])
def test_free_cannot_change_sidechain(client, project, track, body):
    res = client.patch(f"/api/tracks/{track['id']}", json=body)
    assert res.status_code == 403
    t = client.get(f"/api/projects/{project['id']}").json()["tracks"][0]
    assert (t["sidechain"], t["ring_mod"], t["gain_db"]) == (False, True, 0)


def test_free_can_still_change_volume(client, track):
    res = client.patch(f"/api/tracks/{track['id']}", json={"gain_db": -3})
    assert res.status_code == 200


def test_sidechain_null_rejected(client, track):
    res = client.patch(f"/api/tracks/{track['id']}", json={"sidechain": None}, headers=PRO)
    assert res.status_code == 422
