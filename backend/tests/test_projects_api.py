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