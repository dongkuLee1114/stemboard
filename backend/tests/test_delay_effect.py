"""딜레이 이펙트 (BPM 동기화 · 피드백 · 핑퐁 · 피드백 필터 · 믹스)"""

import pytest
from sqlalchemy import text

from app.db import engine
from tests.test_effects_api import PRO, add_effect, effects_of, track  # noqa: F401 (fixture)

DEFAULTS = {
    "time": "1/8D",
    "time_ms": 375,
    "feedback_pct": 40,
    "ping_pong": False,
    "low_cut_hz": 100,
    "high_cut_hz": 8000,
    "mix_pct": 30,
}


def test_add_delay_with_defaults(client, project, track):
    res = add_effect(client, track["id"], "delay")
    assert res.status_code == 201
    assert res.json()["type"] == "delay"
    assert res.json()["params"] == DEFAULTS
    assert effects_of(client, project["id"], track["id"])[0]["params"] == DEFAULTS


def test_add_delay_with_some_params(client, track):
    res = add_effect(client, track["id"], "delay", {"time": "1/4T", "ping_pong": True})
    assert res.json()["params"] == {**DEFAULTS, "time": "1/4T", "ping_pong": True}


@pytest.mark.parametrize("time", ["1/1", "1/2D", "1/8T", "1/16", "1/32", "free"])
def test_all_note_values_accepted(client, track, time):
    assert add_effect(client, track["id"], "delay", {"time": time}).status_code == 201


@pytest.mark.parametrize(
    "params",
    [
        {"time": "1/3"},
        {"time": "3/16"},
        {"feedback_pct": 100},  # 끝없이 커지는 값은 막는다
        {"feedback_pct": -1},
        {"time_ms": 5},
        {"time_ms": 2001},
        {"mix_pct": 101},
        {"low_cut_hz": 10},
        {"high_cut_hz": 500},
        {"ping_pong": "yes please"},
        {"wobble": 1},  # 모르는 설정
    ],
)
def test_invalid_delay_params_rejected(client, track, params):
    assert add_effect(client, track["id"], "delay", params).status_code == 422


def test_patch_merges_delay_params(client, project, track):
    delay = add_effect(client, track["id"], "delay").json()
    res = client.patch(f"/api/effects/{delay['id']}", json={"params": {"feedback_pct": 70, "time": "free"}}, headers=PRO)
    assert res.status_code == 200
    assert res.json()["params"] == {**DEFAULTS, "feedback_pct": 70, "time": "free"}
    bad = client.patch(f"/api/effects/{delay['id']}", json={"params": {"feedback_pct": 99}}, headers=PRO)
    assert bad.status_code == 422


def test_delay_is_pro_only_like_other_effects(client, track):
    assert add_effect(client, track["id"], "delay", headers={}).status_code == 403


def test_delay_in_chain_with_others(client, project, track):
    for t in ("eq", "delay", "compressor"):
        add_effect(client, track["id"], t)
    assert [e["type"] for e in effects_of(client, project["id"], track["id"])] == ["eq", "delay", "compressor"]


def test_db_constraint_allows_delay_only_with_known_types(migrated_db):
    # 마이그레이션이 CHECK 제약을 바꿨는지 (autogenerate 비교로는 내용 변경을 못 잡아서 직접 확인)
    with engine.connect() as conn:
        rule = conn.execute(
            text("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'ck_effects_type'")
        ).scalar_one()
    assert "'delay'" in rule and "'eq'" in rule and "'compressor'" in rule
