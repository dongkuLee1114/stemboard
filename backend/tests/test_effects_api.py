import pytest

PRO = {"X-Plan": "pro"}


@pytest.fixture
def track(client, project):
    res = client.post(f"/api/projects/{project['id']}/tracks", json={})
    assert res.status_code == 201
    return res.json()


def add_effect(client, track_id: int, type_="eq", params=None, headers=PRO):
    body = {"type": type_}
    if params is not None:
        body["params"] = params
    return client.post(f"/api/tracks/{track_id}/effects", json=body, headers=headers)


def effects_of(client, project_id: int, track_id: int) -> list[dict]:
    detail = client.get(f"/api/projects/{project_id}").json()
    return next(t for t in detail["tracks"] if t["id"] == track_id)["effects"]


# ---------- Free 잠금 ----------


def test_free_cannot_add_effect(client, track):
    res = add_effect(client, track["id"], headers={})  # 헤더 없으면 free
    assert res.status_code == 403
    assert "Pro" in res.json()["detail"]


def test_free_cannot_change_effect(client, track):
    eq = add_effect(client, track["id"]).json()
    for body in ({"enabled": False}, {"params": eq_with(gain_db=3)}):
        res = client.patch(f"/api/effects/{eq['id']}", json=body)
        assert res.status_code == 403


def test_free_can_delete_and_reorder(client, project, track):
    a = add_effect(client, track["id"], "eq").json()
    b = add_effect(client, track["id"], "compressor").json()
    res = client.put(f"/api/tracks/{track['id']}/effects/order", json={"ids": [b["id"], a["id"]]})
    assert res.status_code == 200
    assert client.delete(f"/api/effects/{a['id']}").status_code == 204
    assert [e["id"] for e in effects_of(client, project["id"], track["id"])] == [b["id"]]


# ---------- 추가 ----------


def test_add_eq_with_defaults(client, project, track):
    res = add_effect(client, track["id"], "eq")
    assert res.status_code == 201
    eq = res.json()
    assert eq["track_id"] == track["id"]
    assert eq["position"] == 0
    assert eq["enabled"] is True
    bands = eq["params"]["bands"]
    assert len(bands) == 8
    assert [b["type"] for b in bands] == [
        "low_cut", "low_shelf", "peak", "peak", "peak", "peak", "high_shelf", "high_cut"
    ]
    assert [b["freq_hz"] for b in bands] == [30, 80, 200, 500, 1500, 4000, 10000, 18000]
    assert all(b["gain_db"] == 0 for b in bands)  # 넣자마자는 소리가 그대로
    assert [b["on"] for b in bands] == [False] + [True] * 6 + [False]
    assert effects_of(client, project["id"], track["id"]) == [eq]


def test_add_compressor_with_some_params(client, track):
    res = add_effect(client, track["id"], "compressor", {"threshold_db": -30, "ratio": 8})
    assert res.status_code == 201
    params = res.json()["params"]
    assert params["threshold_db"] == -30
    assert params["ratio"] == 8
    assert params["attack_ms"] == 3  # 나머지는 기본값


def test_new_effects_go_to_bottom(client, track):
    positions = [add_effect(client, track["id"]).json()["position"] for _ in range(3)]
    assert positions == [0, 1, 2]


def band(**overrides):
    return {"on": True, "type": "peak", "freq_hz": 1000, "gain_db": 0, "q": 1, **overrides}


def eq_with(**overrides):
    """8밴드 중 첫 밴드만 바꾼 EQ 설정"""
    return {"bands": [band(**overrides)] + [band() for _ in range(7)]}


def test_add_eq_with_custom_bands(client, track):
    params = eq_with(type="low_cut", freq_hz=3000, q=4)  # 로우컷도 20 Hz ~ 20 kHz 어디든
    res = add_effect(client, track["id"], "eq", params)
    assert res.status_code == 201
    assert res.json()["params"]["bands"][0] == band(type="low_cut", freq_hz=3000, q=4)


@pytest.mark.parametrize(
    "type_, params",
    [
        ("eq", eq_with(gain_db=19)),
        ("eq", eq_with(freq_hz=10)),
        ("eq", eq_with(freq_hz=20001)),
        ("eq", eq_with(q=0)),
        ("eq", eq_with(type="bandpass")),  # 모르는 밴드 종류
        ("eq", eq_with(wobble=1)),  # 밴드에 모르는 값
        ("eq", {"bands": [band() for _ in range(7)]}),  # 밴드는 꼭 8개
        ("eq", {"bands": [band() for _ in range(9)]}),
        ("eq", {"wobble": 1}),  # 모르는 값
        ("eq", {"threshold_db": -10}),  # 컴프 값을 EQ에
        ("compressor", {"ratio": 0.5}),
        ("compressor", {"threshold_db": "loud"}),
    ],
)
def test_add_rejects_bad_params(client, track, type_, params):
    res = add_effect(client, track["id"], type_, params)
    assert res.status_code == 422


def test_add_rejects_unknown_type(client, track):
    assert add_effect(client, track["id"], "chorus").status_code == 422


def test_add_to_missing_track(client):
    assert add_effect(client, 999999).status_code == 404


def test_max_ten_effects_per_track(client, project, track):
    for _ in range(10):
        assert add_effect(client, track["id"]).status_code == 201
    res = add_effect(client, track["id"])
    assert res.status_code == 400
    assert "10" in res.json()["detail"]
    # 다른 트랙은 상관없음
    other = client.post(f"/api/projects/{project['id']}/tracks", json={}).json()
    assert add_effect(client, other["id"]).status_code == 201


# ---------- 수정 ----------


def test_update_merges_params(client, track):
    comp = add_effect(client, track["id"], "compressor", {"ratio": 8}).json()
    res = client.patch(f"/api/effects/{comp['id']}", json={"params": {"threshold_db": -40}}, headers=PRO)
    assert res.status_code == 200
    params = res.json()["params"]
    assert params["threshold_db"] == -40
    assert params["ratio"] == 8  # 안 보낸 값은 유지


def test_update_enabled(client, track):
    eq = add_effect(client, track["id"]).json()
    res = client.patch(f"/api/effects/{eq['id']}", json={"enabled": False}, headers=PRO)
    assert res.json()["enabled"] is False
    assert res.json()["params"] == eq["params"]


def test_update_eq_bands(client, track):
    eq = add_effect(client, track["id"]).json()
    bands = eq["params"]["bands"]
    bands[3] = {**bands[3], "gain_db": -6.5, "q": 3}
    res = client.patch(f"/api/effects/{eq['id']}", json={"params": {"bands": bands}}, headers=PRO)
    assert res.status_code == 200
    assert res.json()["params"]["bands"] == bands


@pytest.mark.parametrize(
    "body",
    [
        {"params": eq_with(gain_db=-20)},
        {"params": {"bands": []}},
        {"params": {"nope": 1}},
        {"enabled": None},
        {"params": None},
    ],
)
def test_update_rejects_bad_values_and_keeps_effect(client, project, track, body):
    eq = add_effect(client, track["id"]).json()
    res = client.patch(f"/api/effects/{eq['id']}", json=body, headers=PRO)
    assert res.status_code == 422
    assert effects_of(client, project["id"], track["id"]) == [eq]


def test_update_missing_effect(client):
    assert client.patch("/api/effects/999999", json={"enabled": False}, headers=PRO).status_code == 404


# ---------- 삭제 / 순서 ----------


def test_delete_renumbers(client, project, track):
    ids = [add_effect(client, track["id"]).json()["id"] for _ in range(3)]
    assert client.delete(f"/api/effects/{ids[1]}").status_code == 204
    effects = effects_of(client, project["id"], track["id"])
    assert [(e["id"], e["position"]) for e in effects] == [(ids[0], 0), (ids[2], 1)]
    # 지운 뒤 추가하면 맨 아래 (빈 번호 없이)
    assert add_effect(client, track["id"]).json()["position"] == 2


def test_delete_missing_effect(client):
    assert client.delete("/api/effects/999999").status_code == 404


def test_reorder(client, project, track):
    ids = [add_effect(client, track["id"]).json()["id"] for _ in range(3)]
    new_order = [ids[2], ids[0], ids[1]]
    res = client.put(f"/api/tracks/{track['id']}/effects/order", json={"ids": new_order})
    assert res.status_code == 200
    assert [e["id"] for e in res.json()] == new_order
    effects = effects_of(client, project["id"], track["id"])
    assert [(e["id"], e["position"]) for e in effects] == list(zip(new_order, range(3), strict=True))


@pytest.mark.parametrize("make_ids", [lambda ids: ids[:2], lambda ids: ids + [999999], lambda ids: ids + ids[:1]])
def test_reorder_needs_exact_set(client, project, track, make_ids):
    ids = [add_effect(client, track["id"]).json()["id"] for _ in range(3)]
    res = client.put(f"/api/tracks/{track['id']}/effects/order", json={"ids": make_ids(ids)})
    assert res.status_code == 400
    assert [e["id"] for e in effects_of(client, project["id"], track["id"])] == ids


def test_reorder_rejects_effect_of_other_track(client, project, track):
    mine = add_effect(client, track["id"]).json()
    other = client.post(f"/api/projects/{project['id']}/tracks", json={}).json()
    theirs = add_effect(client, other["id"]).json()
    res = client.put(f"/api/tracks/{track['id']}/effects/order", json={"ids": [theirs["id"]]})
    assert res.status_code == 400
    assert effects_of(client, project["id"], track["id"]) == [mine]


def test_deleting_track_deletes_effects(client, project, track, db):
    from app.models import Effect

    eq = add_effect(client, track["id"]).json()
    assert client.delete(f"/api/tracks/{track['id']}").status_code == 204
    db.expire_all()
    assert db.get(Effect, eq["id"]) is None
