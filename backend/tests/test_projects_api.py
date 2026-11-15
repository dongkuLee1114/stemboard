import pytest


def test_create_project_with_defaults(client):
    res = client.post("/api/projects", json={"name": "My Track"})
    assert res.status_code == 201
    body = res.json()
    assert body["name"] == "My Track"
    assert body["bpm"] == 120.0
    assert (body["time_sig_num"], body["time_sig_den"]) == (4, 4)


@pytest.mark.parametrize(
    "payload",
    [
        {"name": ""},
        {"name": "x" * 101},
        {"name": "ok", "bpm": 0},
        {"name": "ok", "bpm": 1000},
        {"name": "ok", "time_sig_den": 3},
    ],
)
def test_create_project_validation(client, payload):
    assert client.post("/api/projects", json=payload).status_code == 422


def test_read_project_includes_stems(client, project):
    res = client.get(f"/api/projects/{project['id']}")
    assert res.status_code == 200
    assert res.json()["stems"] == []


def test_read_missing_project(client):
    assert client.get("/api/projects/999999").status_code == 404


def test_update_project_partial(client, project):
    res = client.patch(f"/api/projects/{project['id']}", json={"bpm": 140.5})
    assert res.status_code == 200
    body = res.json()
    assert body["bpm"] == 140.5
    assert body["name"] == project["name"]  # 보내지 않은 필드는 그대로


def test_update_project_rejects_null(client, project):
    res = client.patch(f"/api/projects/{project['id']}", json={"name": None})
    assert res.status_code == 422


def test_delete_project(client, project):
    assert client.delete(f"/api/projects/{project['id']}").status_code == 204
    assert client.get(f"/api/projects/{project['id']}").status_code == 404


# ---------- 프로젝트 목록 ----------


def test_list_projects_newest_first_with_counts(client):
    from tests.test_stems_api import upload, wav_bytes

    old = client.post("/api/projects", json={"name": "Old"}).json()
    new = client.post("/api/projects", json={"name": "New", "bpm": 140}).json()
    upload(client, new["id"], wav_bytes(value=0.1))
    upload(client, new["id"], wav_bytes(value=0.2))
    client.post(f"/api/projects/{new['id']}/tracks", json={"name": "Drums"})
    client.post(f"/api/projects/{new['id']}/memos", json={"tick": 0, "author": "A", "text": "hi"})

    rows = client.get("/api/projects").json()
    ids = [r["id"] for r in rows]
    assert ids.index(new["id"]) < ids.index(old["id"])
    row = next(r for r in rows if r["id"] == new["id"])
    assert row["name"] == "New" and row["bpm"] == 140
    assert (row["stem_count"], row["track_count"], row["memo_count"]) == (2, 1, 1)
    assert set(row) == {"id", "name", "role", "owner_name", "bpm", "stem_count", "track_count", "memo_count", "created_at", "updated_at"}
    assert row["role"] == "owner" and row["owner_name"] == "Tester"
    empty = next(r for r in rows if r["id"] == old["id"])
    assert (empty["stem_count"], empty["track_count"], empty["memo_count"]) == (0, 0, 0)


def test_deleted_project_leaves_list(client, project):
    client.delete(f"/api/projects/{project['id']}")
    assert project["id"] not in [r["id"] for r in client.get("/api/projects").json()]


def test_delete_project_removes_unshared_files(client, storage):
    import hashlib

    from app.storage import stem_key
    from tests.test_stems_api import upload, wav_bytes

    a = client.post("/api/projects", json={"name": "A"}).json()
    b = client.post("/api/projects", json={"name": "B"}).json()
    only_a, shared = wav_bytes(value=0.3), wav_bytes(value=0.6)
    upload(client, a["id"], only_a)
    upload(client, a["id"], shared)
    shared_b = upload(client, b["id"], shared).json()
    key = lambda data: stem_key(hashlib.sha256(data).hexdigest())  # noqa: E731

    assert client.delete(f"/api/projects/{a['id']}").status_code == 204
    assert not storage.exists(key(only_a))  # A만 쓰던 파일은 지워짐
    assert storage.exists(key(shared))  # B도 쓰는 파일은 남음
    assert client.get(f"/api/stems/{shared_b['id']}/audio").status_code == 200
