import io

import numpy as np
import soundfile as sf


def wav_bytes(sr=44100, subtype="PCM_24", seconds=0.1, value=0.0) -> bytes:
    buf = io.BytesIO()
    frames = int(sr * seconds)
    sf.write(buf, np.full((frames, 2), value, dtype="float32"), sr, subtype=subtype, format="WAV")
    return buf.getvalue()


def upload(client, project_id: int, data: bytes, name="kick.wav", plan=None, bpm=None):
    headers = {"X-Plan": plan} if plan else {}
    form = {"bpm": str(bpm)} if bpm is not None else {}
    return client.post(
        f"/api/projects/{project_id}/stems",
        files={"file": (name, data, "audio/wav")},
        data=form,
        headers=headers,
    )


# ---------- 업로드 성공 ----------

def test_upload_free_wav(client, project):
    res = upload(client, project["id"], wav_bytes(seconds=0.5))
    assert res.status_code == 201
    body = res.json()
    assert body["project_id"] == project["id"]
    assert body["original_filename"] == "kick.wav"
    assert body["sample_rate"] == 44100
    assert body["subtype"] == "PCM_24"
    assert body["duration_sec"] == 0.5
    assert body["bpm"] is None
    assert "storage_key" not in body  # 내부 정보는 노출 안 함


def test_upload_with_bpm(client, project):
    res = upload(client, project["id"], wav_bytes(), bpm=128)
    assert res.json()["bpm"] == 128.0


def test_upload_pro_high_res(client, project):
    res = upload(client, project["id"], wav_bytes(sr=192000, subtype="FLOAT"), plan="pro")
    assert res.status_code == 201
    assert res.json()["sample_rate"] == 192000


def test_uploaded_stem_appears_in_project(client, project):
    upload(client, project["id"], wav_bytes(), name="a.wav")
    upload(client, project["id"], wav_bytes(), name="b.wav")
    stems = client.get(f"/api/projects/{project['id']}").json()["stems"]
    assert [s["original_filename"] for s in stems] == ["a.wav", "b.wav"]


# ---------- 거부 ----------

def test_upload_to_missing_project(client):
    assert upload(client, 999999, wav_bytes()).status_code == 404


def test_free_rejects_high_res(client, project, storage):
    res = upload(client, project["id"], wav_bytes(sr=48000))
    assert res.status_code == 403
    assert "44.1kHz" in res.json()["detail"]
    assert not storage.root.joinpath("stems").exists()  # 거부된 파일은 저장 안 됨


def test_rejects_non_audio(client, project):
    res = upload(client, project["id"], b"definitely not a wav", name="fake.wav")
    assert res.status_code == 400


def test_rejects_unknown_plan(client, project):
    assert upload(client, project["id"], wav_bytes(), plan="vip").status_code == 422


def test_rejects_bad_bpm(client, project):
    assert upload(client, project["id"], wav_bytes(), bpm=0).status_code == 422


# ---------- 중복 제거 ----------

def test_same_file_stored_once(client, project, storage):
    data = wav_bytes(value=0.25)
    a = upload(client, project["id"], data, name="a.wav").json()
    b = upload(client, project["id"], data, name="b.wav").json()

    assert a["id"] != b["id"]  # 레코드는 2개
    files = [p for p in storage.root.rglob("*") if p.is_file()]
    assert len(files) == 1  # 실제 파일은 1개


def test_different_files_stored_separately(client, project, storage):
    upload(client, project["id"], wav_bytes(value=0.1))
    upload(client, project["id"], wav_bytes(value=0.2))
    files = [p for p in storage.root.rglob("*") if p.is_file()]
    assert len(files) == 2


# ---------- 조회 · 수정 ----------

def test_read_stem(client, project):
    created = upload(client, project["id"], wav_bytes()).json()
    res = client.get(f"/api/stems/{created['id']}")
    assert res.status_code == 200
    assert res.json() == created


def test_read_missing_stem(client):
    assert client.get("/api/stems/999999").status_code == 404


def test_set_and_clear_stem_bpm(client, project):
    stem = upload(client, project["id"], wav_bytes()).json()
    url = f"/api/stems/{stem['id']}"

    assert client.patch(url, json={"bpm": 174}).json()["bpm"] == 174.0
    assert client.patch(url, json={}).json()["bpm"] == 174.0  # 안 보내면 그대로
    assert client.patch(url, json={"bpm": None}).json()["bpm"] is None  # null이면 지움


def test_download_audio_roundtrip(client, project):
    data = wav_bytes(value=0.5)
    created = upload(client, project["id"], data).json()
    res = client.get(f"/api/stems/{created['id']}/audio")
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/wav"
    assert res.content == data  # 올린 바이트와 받은 바이트가 완전히 같아야 함


# ---------- 파일명 정리 ----------

def test_filename_strips_path(client, project):
    res = upload(client, project["id"], wav_bytes(), name="C:\\Users\\me\\Desktop\\snare.wav")
    assert res.json()["original_filename"] == "snare.wav"