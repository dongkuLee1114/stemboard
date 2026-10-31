import io

import numpy as np
import soundfile as sf


def wav_bytes(sr=44100, subtype="PCM_24", seconds=0.1, value=0.0) -> bytes:
    buf = io.BytesIO()
    frames = int(sr * seconds)
    sf.write(buf, np.full((frames, 2), value, dtype="float32"), sr, subtype=subtype, format="WAV")
    return buf.getvalue()


def upload(client, data: bytes, name="kick.wav", plan=None):
    headers = {"X-Plan": plan} if plan else {}
    return client.post("/api/stems", files={"file": (name, data, "audio/wav")}, headers=headers)


# ---------- 업로드 성공 ----------

def test_upload_free_wav(client):
    res = upload(client, wav_bytes(seconds=0.5))
    assert res.status_code == 201
    body = res.json()
    assert body["original_filename"] == "kick.wav"
    assert body["sample_rate"] == 44100
    assert body["subtype"] == "PCM_24"
    assert body["duration_sec"] == 0.5
    assert "storage_key" not in body  # 내부 정보는 노출 안 함


def test_upload_pro_high_res(client):
    res = upload(client, wav_bytes(sr=192000, subtype="FLOAT"), plan="pro")
    assert res.status_code == 201
    assert res.json()["sample_rate"] == 192000


# ---------- 거부 ----------

def test_free_rejects_high_res(client, storage):
    res = upload(client, wav_bytes(sr=48000))
    assert res.status_code == 403
    assert "44.1kHz" in res.json()["detail"]
    assert not storage.root.joinpath("stems").exists()  # 거부된 파일은 저장 안 됨


def test_rejects_non_audio(client):
    res = upload(client, b"definitely not a wav", name="fake.wav")
    assert res.status_code == 400


def test_rejects_unknown_plan(client):
    res = upload(client, wav_bytes(), plan="vip")
    assert res.status_code == 422


# ---------- 중복 제거 ----------

def test_same_file_stored_once(client, storage):
    data = wav_bytes(value=0.25)
    a = upload(client, data, name="a.wav").json()
    b = upload(client, data, name="b.wav").json()

    assert a["id"] != b["id"]  # 레코드는 2개
    files = [p for p in storage.root.rglob("*") if p.is_file()]
    assert len(files) == 1  # 실제 파일은 1개


def test_different_files_stored_separately(client, storage):
    upload(client, wav_bytes(value=0.1))
    upload(client, wav_bytes(value=0.2))
    files = [p for p in storage.root.rglob("*") if p.is_file()]
    assert len(files) == 2


# ---------- 조회 ----------

def test_read_stem(client):
    created = upload(client, wav_bytes()).json()
    res = client.get(f"/api/stems/{created['id']}")
    assert res.status_code == 200
    assert res.json() == created


def test_read_missing_stem(client):
    assert client.get("/api/stems/999999").status_code == 404


def test_download_audio_roundtrip(client):
    data = wav_bytes(value=0.5)
    created = upload(client, data).json()
    res = client.get(f"/api/stems/{created['id']}/audio")
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/wav"
    assert res.content == data  # 올린 바이트와 받은 바이트가 완전히 같아야 함


# ---------- 파일명 정리 ----------

def test_filename_strips_path(client):
    res = upload(client, wav_bytes(), name="C:\\Users\\me\\Desktop\\snare.wav")
    assert res.json()["original_filename"] == "snare.wav"