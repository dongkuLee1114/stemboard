"""virtualSpacer 리버브 이펙트"""

import pytest
from sqlalchemy import text

from app.db import engine
from tests.test_effects_api import PRO, add_effect, effects_of, track  # noqa: F401 (fixture)

DEFAULTS = {
    "room_size_pct": 50,
    "decay_s": 0.864,
    "pre_delay_ms": 0,
    "low_cut_hz": 20,
    "high_cut_hz": 20000,
    "width_pct": 100,
    "early_late_pct": 50,
    "mix_pct": 50,
}


def test_add_reverb_with_plugin_defaults(client, project, track):
    res = add_effect(client, track["id"], "reverb")
    assert res.status_code == 201 and res.json()["params"] == DEFAULTS
    assert effects_of(client, project["id"], track["id"])[0]["type"] == "reverb"


@pytest.mark.parametrize(
    "params",
    [
        {"decay_s": 0.3},
        {"decay_s": 12.5},
        {"pre_delay_ms": 201},
        {"low_cut_hz": 10},
        {"low_cut_hz": 600},
        {"high_cut_hz": 2000},
        {"width_pct": 201},
        {"mix_pct": -1},
        {"room_size_pct": 101},
        {"shimmer": True},
    ],
)
def test_invalid_reverb_params_rejected(client, track, params):
    assert add_effect(client, track["id"], "reverb", params).status_code == 422


def test_patch_merges_reverb_params(client, track):
    reverb = add_effect(client, track["id"], "reverb").json()
    res = client.patch(f"/api/effects/{reverb['id']}", json={"params": {"decay_s": 4.2, "width_pct": 150}}, headers=PRO)
    assert res.json()["params"] == {**DEFAULTS, "decay_s": 4.2, "width_pct": 150}


def test_reverb_is_pro_only(client, track):
    assert add_effect(client, track["id"], "reverb", headers={}).status_code == 403


def test_db_constraint_allows_reverb(migrated_db):
    with engine.connect() as conn:
        rule = conn.execute(text("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'ck_effects_type'")).scalar_one()
    assert "'reverb'" in rule and "'delay'" in rule
