"""클립 피치(반음): 저장·수정·배치·범위 검사"""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.test_tracks_api import add_clip, project_detail, stem, track  # noqa: F401 (fixture)


def test_new_clip_has_no_pitch_change(client, project, track, stem):
    clip = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0).json()
    assert clip["pitch_semitones"] == 0


def test_create_and_update_pitch(client, project, track, stem):
    clip = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, pitch_semitones=-3).json()
    assert clip["pitch_semitones"] == -3

    res = client.patch(f"/api/clips/{clip['id']}", json={"pitch_semitones": 7.5})
    assert res.status_code == 200
    assert res.json()["pitch_semitones"] == 7.5
    # 다른 값은 그대로
    assert res.json()["start_tick"] == 0 and res.json()["stretch_mode"] == "none"
    assert project_detail(client, project["id"])["tracks"][0]["clips"][0]["pitch_semitones"] == 7.5


def test_pitch_works_without_stem_bpm(client, project, track, stem):
    """피치는 템포 맞춤과 달리 스템 BPM이 없어도 쓸 수 있다"""
    assert stem["bpm"] is None
    assert add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, pitch_semitones=12).status_code == 201


@pytest.mark.parametrize("value", [-24.01, 25, 100])
def test_pitch_out_of_range_rejected(client, project, track, stem, value):
    assert add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, pitch_semitones=value).status_code == 422
    clip = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0).json()
    assert client.patch(f"/api/clips/{clip['id']}", json={"pitch_semitones": value}).status_code == 422


def test_pitch_cannot_be_null(client, project, track, stem):
    clip = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0).json()
    assert client.patch(f"/api/clips/{clip['id']}", json={"pitch_semitones": None}).status_code == 422


def test_batch_create_and_update_pitch(client, project, track, stem):
    url = f"/api/projects/{project['id']}/clips/batch"
    created = client.post(
        url,
        json={"create": [{"track_id": track["id"], "stem_id": stem["id"], "start_tick": 0, "pitch_semitones": 5}]},
    ).json()["created"]
    assert created[0]["pitch_semitones"] == 5
    res = client.post(url, json={"update": [{"id": created[0]["id"], "pitch_semitones": -12}]})
    assert res.status_code == 200
    assert res.json()["updated"][0]["pitch_semitones"] == -12


def test_db_rejects_out_of_range_pitch(db, client, project, track, stem):
    """화면·API를 거치지 않아도 DB가 막는다 (CHECK 제약 조건)"""
    clip = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0).json()
    with pytest.raises(IntegrityError):
        db.execute(text("UPDATE clips SET pitch_semitones = 30 WHERE id = :id"), {"id": clip["id"]})
        db.flush()
