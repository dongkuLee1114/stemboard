import io

import numpy as np
import pytest
import soundfile as sf

STEM_FRAMES = 44100  # 테스트 스템 = 44.1kHz 1초


def upload_stem(client, project_id: int, bpm=None, value=0.0) -> dict:
    buf = io.BytesIO()
    sf.write(buf, np.full((STEM_FRAMES, 2), value, dtype="float32"), 44100, subtype="PCM_24", format="WAV")
    res = client.post(
        f"/api/projects/{project_id}/stems",
        files={"file": ("loop.wav", buf.getvalue(), "audio/wav")},
        data={"bpm": str(bpm)} if bpm is not None else {},
    )
    assert res.status_code == 201
    return res.json()


@pytest.fixture
def stem(client, project):
    return upload_stem(client, project["id"])


@pytest.fixture
def track(client, project):
    res = client.post(f"/api/projects/{project['id']}/tracks", json={})
    assert res.status_code == 201
    return res.json()


def add_clip(client, track_id: int, **body):
    return client.post(f"/api/tracks/{track_id}/clips", json=body)


def project_detail(client, project_id: int) -> dict:
    return client.get(f"/api/projects/{project_id}").json()


# ---------- 트랙 ----------

def test_tracks_get_default_names_and_positions(client, project):
    url = f"/api/projects/{project['id']}/tracks"
    a = client.post(url, json={}).json()
    b = client.post(url, json={}).json()
    c = client.post(url, json={"name": "Vocals"}).json()

    assert (a["name"], a["position"]) == ("Track 1", 0)
    assert (b["name"], b["position"]) == ("Track 2", 1)
    assert (c["name"], c["position"]) == ("Vocals", 2)
    assert a["gain_db"] == 0 and a["pan"] == 0 and not a["muted"] and not a["solo"]


def test_create_track_in_missing_project(client):
    assert client.post("/api/projects/999999/tracks", json={}).status_code == 404


def test_project_detail_lists_tracks_in_order(client, project):
    url = f"/api/projects/{project['id']}/tracks"
    for name in ["Drums", "Bass", "Synth"]:
        client.post(url, json={"name": name})
    tracks = project_detail(client, project["id"])["tracks"]
    assert [t["name"] for t in tracks] == ["Drums", "Bass", "Synth"]


def test_update_track_mixer_values(client, track):
    res = client.patch(
        f"/api/tracks/{track['id']}",
        json={"gain_db": -6.5, "pan": -0.3, "muted": True, "solo": True, "name": "Kick"},
    )
    assert res.status_code == 200
    body = res.json()
    assert (body["gain_db"], body["pan"], body["muted"], body["solo"], body["name"]) == (
        -6.5, -0.3, True, True, "Kick",
    )


@pytest.mark.parametrize(
    "payload", [{"pan": 1.5}, {"gain_db": 20}, {"gain_db": -100}, {"name": ""}, {"muted": None}]
)
def test_update_track_validation(client, track, payload):
    assert client.patch(f"/api/tracks/{track['id']}", json=payload).status_code == 422


def test_delete_track_deletes_its_clips(client, project, track, stem):
    add_clip(client, track["id"], stem_id=stem["id"], start_tick=0)
    assert client.delete(f"/api/tracks/{track['id']}").status_code == 204
    assert project_detail(client, project["id"])["tracks"] == []


# ---------- 클립 생성 ----------

def test_clip_defaults_to_whole_stem(client, track, stem):
    res = add_clip(client, track["id"], stem_id=stem["id"], start_tick=960 * 4)
    assert res.status_code == 201
    clip = res.json()
    assert clip["start_tick"] == 3840  # 2마디째 시작 (4/4, 1박=960틱)
    assert clip["offset_frames"] == 0
    assert clip["length_frames"] == STEM_FRAMES
    assert clip["stretch_mode"] == "none"


def test_clip_with_offset_uses_rest_of_stem(client, track, stem):
    clip = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, offset_frames=10000).json()
    assert clip["length_frames"] == STEM_FRAMES - 10000


def test_clip_with_explicit_range(client, track, stem):
    res = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, offset_frames=100, length_frames=200)
    assert (res.json()["offset_frames"], res.json()["length_frames"]) == (100, 200)


def test_clip_exactly_to_stem_end_is_ok(client, track, stem):
    res = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, offset_frames=1, length_frames=STEM_FRAMES - 1)
    assert res.status_code == 201


@pytest.mark.parametrize(
    "body",
    [
        dict(offset_frames=1, length_frames=STEM_FRAMES),  # 1샘플 넘침
        dict(offset_frames=STEM_FRAMES),  # 시작이 스템 끝
        dict(offset_frames=STEM_FRAMES + 5),
    ],
)
def test_clip_cannot_exceed_stem(client, track, stem, body):
    assert add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, **body).status_code == 400


@pytest.mark.parametrize(
    "body",
    [dict(start_tick=-1), dict(start_tick=0, length_frames=0), dict(start_tick=0, stretch_mode="warp")],
)
def test_clip_field_validation(client, track, stem, body):
    assert add_clip(client, track["id"], stem_id=stem["id"], **body).status_code == 422


def test_clip_with_missing_stem(client, track):
    assert add_clip(client, track["id"], stem_id=999999, start_tick=0).status_code == 400


def test_clip_cannot_use_stem_from_other_project(client, track):
    other = client.post("/api/projects", json={"name": "Other"}).json()
    foreign_stem = upload_stem(client, other["id"])
    res = add_clip(client, track["id"], stem_id=foreign_stem["id"], start_tick=0)
    assert res.status_code == 400


def test_resample_requires_stem_bpm(client, project, track, stem):
    no_bpm = add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, stretch_mode="resample")
    assert no_bpm.status_code == 400

    with_bpm = upload_stem(client, project["id"], bpm=128, value=0.1)
    for mode in ["resample", "stretch"]:
        res = add_clip(client, track["id"], stem_id=with_bpm["id"], start_tick=0, stretch_mode=mode)
        assert res.status_code == 201


def test_many_clips_share_one_stem_file(client, project, track, stem, storage):
    """같은 루프를 16번 찍어도 오디오 파일은 1개 (비파괴 참조)."""
    for i in range(16):
        add_clip(client, track["id"], stem_id=stem["id"], start_tick=i * 3840)

    clips = project_detail(client, project["id"])["tracks"][0]["clips"]
    assert len(clips) == 16
    assert [c["start_tick"] for c in clips] == [i * 3840 for i in range(16)]  # 시간순 정렬
    assert len(list(storage.root.glob("stems/*/*.wav"))) == 1  # 오디오 파일만 (피크 파일 제외)


# ---------- 클립 수정 · 삭제 ----------

@pytest.fixture
def clip(client, track, stem):
    return add_clip(client, track["id"], stem_id=stem["id"], start_tick=0).json()


def test_move_clip(client, clip):
    res = client.patch(f"/api/clips/{clip['id']}", json={"start_tick": 1920})
    assert res.status_code == 200
    assert res.json()["start_tick"] == 1920
    assert res.json()["length_frames"] == clip["length_frames"]  # 다른 값은 그대로


def test_trim_clip(client, clip):
    res = client.patch(f"/api/clips/{clip['id']}", json={"offset_frames": 1000, "length_frames": 5000})
    assert (res.json()["offset_frames"], res.json()["length_frames"]) == (1000, 5000)


def test_trim_beyond_stem_is_rejected_and_clip_unchanged(client, project, clip):
    res = client.patch(f"/api/clips/{clip['id']}", json={"offset_frames": 1000})  # 길이는 그대로라 넘침
    assert res.status_code == 400
    saved = project_detail(client, project["id"])["tracks"][0]["clips"][0]
    assert saved["offset_frames"] == 0


def test_move_clip_to_other_track(client, project, clip):
    other_track = client.post(f"/api/projects/{project['id']}/tracks", json={}).json()
    res = client.patch(f"/api/clips/{clip['id']}", json={"track_id": other_track["id"]})
    assert res.status_code == 200
    tracks = project_detail(client, project["id"])["tracks"]
    assert [len(t["clips"]) for t in tracks] == [0, 1]


def test_cannot_move_clip_to_other_project(client, clip):
    other = client.post("/api/projects", json={"name": "Other"}).json()
    other_track = client.post(f"/api/projects/{other['id']}/tracks", json={}).json()
    res = client.patch(f"/api/clips/{clip['id']}", json={"track_id": other_track["id"]})
    assert res.status_code == 400


def test_update_clip_rejects_null(client, clip):
    assert client.patch(f"/api/clips/{clip['id']}", json={"start_tick": None}).status_code == 422


def test_delete_clip(client, clip):
    assert client.delete(f"/api/clips/{clip['id']}").status_code == 204
    assert client.delete(f"/api/clips/{clip['id']}").status_code == 404


# ---------- 스템 BPM과 모드의 관계 ----------

def test_cannot_clear_bpm_while_stretched_clip_exists(client, project, track):
    stem = upload_stem(client, project["id"], bpm=128)
    add_clip(client, track["id"], stem_id=stem["id"], start_tick=0, stretch_mode="stretch")
    res = client.patch(f"/api/stems/{stem['id']}", json={"bpm": None})
    assert res.status_code == 409


def test_can_clear_bpm_when_only_plain_clips(client, project, track):
    stem = upload_stem(client, project["id"], bpm=128)
    add_clip(client, track["id"], stem_id=stem["id"], start_tick=0)
    assert client.patch(f"/api/stems/{stem['id']}", json={"bpm": None}).status_code == 200
