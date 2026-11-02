import pytest

from app.peaks import peaks_key
from app.storage import stem_key
from tests.test_stems_api import upload, wav_bytes

PRO = {"X-Plan": "pro"}


def new_project(client, name="P"):
    return client.post("/api/projects", json={"name": name, "bpm": 120}).json()


def add_stem(client, project_id, value=0.0, name="kick.wav"):
    res = upload(client, project_id, wav_bytes(value=value), name=name)
    assert res.status_code == 201
    return res.json()


def add_track(client, project_id):
    return client.post(f"/api/projects/{project_id}/tracks", json={}).json()


def add_clip(client, track_id, stem_id, start_tick=0):
    res = client.post(f"/api/tracks/{track_id}/clips", json={"stem_id": stem_id, "start_tick": start_tick})
    assert res.status_code == 201
    return res.json()


def detail(client, project_id):
    return client.get(f"/api/projects/{project_id}").json()


def digest_of(db, stem_id):
    from app.models import Stem

    return db.get(Stem, stem_id).sha256


def files_exist(storage, digest):
    return storage.exists(stem_key(digest)), storage.exists(peaks_key(digest))


# ---------- 하나 지우기 ----------


def test_delete_stem_removes_its_clips_only(client, project):
    kick = add_stem(client, project["id"], value=0.1, name="kick.wav")
    bass = add_stem(client, project["id"], value=0.2, name="bass.wav")
    track = add_track(client, project["id"])
    add_clip(client, track["id"], kick["id"], 0)
    add_clip(client, track["id"], kick["id"], 3840)
    keep = add_clip(client, track["id"], bass["id"], 7680)

    assert client.delete(f"/api/stems/{kick['id']}").status_code == 204

    d = detail(client, project["id"])
    assert [s["id"] for s in d["stems"]] == [bass["id"]]
    assert [c["id"] for c in d["tracks"][0]["clips"]] == [keep["id"]]  # 트랙은 그대로
    assert client.get(f"/api/stems/{kick['id']}").status_code == 404


def test_delete_stem_removes_files(client, project, storage, db):
    stem = add_stem(client, project["id"], value=0.3)
    digest = digest_of(db, stem["id"])
    assert files_exist(storage, digest) == (True, True)

    client.delete(f"/api/stems/{stem['id']}")
    assert files_exist(storage, digest) == (False, False)


def test_shared_file_is_kept_while_used(client, project, storage, db):
    """같은 파일을 두 번 올리면 파일 하나를 같이 쓴다 → 하나만 지우면 파일은 남아야 한다"""
    other = new_project(client, "Other")
    a = add_stem(client, project["id"], value=0.4)
    b = add_stem(client, other["id"], value=0.4)  # 다른 프로젝트, 같은 내용
    digest = digest_of(db, a["id"])
    assert digest_of(db, b["id"]) == digest

    client.delete(f"/api/stems/{a['id']}")
    assert files_exist(storage, digest) == (True, True)
    assert client.get(f"/api/stems/{b['id']}/audio").status_code == 200

    client.delete(f"/api/stems/{b['id']}")
    assert files_exist(storage, digest) == (False, False)


def test_delete_missing_stem(client):
    assert client.delete("/api/stems/999999").status_code == 404


def test_delete_stem_still_ok_if_file_cannot_be_removed(client, project, storage, monkeypatch):
    """윈도우에서 재생 중인 파일은 지워지지 않을 수 있다 → 그래도 스템 삭제는 성공"""
    stem = add_stem(client, project["id"], value=0.5)

    def locked(key):
        raise PermissionError("file in use")

    monkeypatch.setattr(storage, "delete", locked)
    assert client.delete(f"/api/stems/{stem['id']}").status_code == 204
    assert detail(client, project["id"])["stems"] == []


def test_free_plan_can_delete(client, project):
    stem = add_stem(client, project["id"])
    assert client.delete(f"/api/stems/{stem['id']}", headers={"X-Plan": "free"}).status_code == 204


# ---------- 전체 삭제 ----------


@pytest.fixture
def filled(client, project):
    """스템 3개, 트랙 2개(하나는 이펙트 포함), 클립 4개"""
    stems = [add_stem(client, project["id"], value=v, name=f"s{i}.wav") for i, v in enumerate((0.1, 0.2, 0.3))]
    t1, t2 = add_track(client, project["id"]), add_track(client, project["id"])
    add_clip(client, t1["id"], stems[0]["id"], 0)
    add_clip(client, t1["id"], stems[1]["id"], 3840)
    add_clip(client, t2["id"], stems[2]["id"], 0)
    add_clip(client, t2["id"], stems[2]["id"], 3840)
    client.post(f"/api/tracks/{t1['id']}/effects", json={"type": "eq"}, headers=PRO)
    return stems


def test_delete_all_keeps_tracks_by_default(client, project, filled, storage, db):
    digests = {digest_of(db, s["id"]) for s in filled}
    res = client.delete(f"/api/projects/{project['id']}/stems")
    assert res.status_code == 200
    assert res.json() == {"stems": 3, "clips": 4, "tracks": 0}

    d = detail(client, project["id"])
    assert d["stems"] == []
    assert len(d["tracks"]) == 2
    assert all(t["clips"] == [] for t in d["tracks"])
    assert len(d["tracks"][0]["effects"]) == 1  # 믹서·이펙트 설정은 남음
    assert all(files_exist(storage, dg) == (False, False) for dg in digests)


def test_delete_all_with_tracks(client, project, filled):
    res = client.delete(f"/api/projects/{project['id']}/stems", params={"with_tracks": "true"})
    assert res.json() == {"stems": 3, "clips": 4, "tracks": 2}
    d = detail(client, project["id"])
    assert d["stems"] == [] and d["tracks"] == []


def test_delete_all_only_touches_that_project(client, project, filled):
    other = new_project(client, "Other")
    keep = add_stem(client, other["id"], value=0.9)
    t = add_track(client, other["id"])
    add_clip(client, t["id"], keep["id"])

    client.delete(f"/api/projects/{project['id']}/stems", params={"with_tracks": "true"})
    d = detail(client, other["id"])
    assert [s["id"] for s in d["stems"]] == [keep["id"]]
    assert len(d["tracks"][0]["clips"]) == 1


def test_delete_all_when_empty(client, project):
    res = client.delete(f"/api/projects/{project['id']}/stems")
    assert res.json() == {"stems": 0, "clips": 0, "tracks": 0}


def test_delete_all_missing_project(client):
    assert client.delete("/api/projects/999999/stems").status_code == 404
