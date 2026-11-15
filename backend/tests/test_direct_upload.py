"""브라우저 → R2 직접 업로드 (가짜 S3 moto로 R2를 흉내 낸다)"""

import base64
import hashlib
import io

import pytest
import requests
import soundfile as sf

from app.config import settings
from app.peaks import compute_peaks
from tests.test_r2_storage import keys, r2, r2_client  # noqa: F401  (fixture 재사용)
from tests.test_stems_api import wav_bytes


def declared(data: bytes, name="kick.wav", **over):
    """브라우저가 파일을 읽어서 보낼 정보와 같은 것"""
    info = sf.info(io.BytesIO(data))
    body = {
        "filename": name,
        "size_bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "sample_rate": info.samplerate,
        "channels": info.channels,
        "frames": info.frames,
        "subtype": info.subtype,
    }
    return {**body, **over}


def peaks_b64(data: bytes) -> str:
    return base64.b64encode(compute_peaks(io.BytesIO(data))).decode()


@pytest.fixture
def proj(r2_client):
    return r2_client.post("/api/projects", json={"name": "Direct", "bpm": 120}).json()


def start(client, project_id, body, plan=None):
    headers = {"X-Plan": plan} if plan else {}
    return client.post(f"/api/projects/{project_id}/stems/direct", json=body, headers=headers)


def complete(client, project_id, body, plan=None):
    headers = {"X-Plan": plan} if plan else {}
    return client.post(f"/api/projects/{project_id}/stems/direct/complete", json=body, headers=headers)


def put(ticket, data: bytes):
    res = requests.put(ticket["url"], data=data, headers=ticket["headers"])
    assert res.status_code == 200, res.text


# ---------- 정상 흐름 ----------


def test_full_direct_upload(r2_client, r2, proj):
    data = wav_bytes(seconds=0.5, value=0.25)
    body = declared(data, bpm=128)
    ticket = start(r2_client, proj["id"], body).json()
    assert ticket["mode"] == "upload"
    assert ticket["headers"] == {"Content-Type": "audio/wav"}
    put(ticket, data)

    peaks = peaks_b64(data)
    res = complete(r2_client, proj["id"], {**body, "peaks": peaks})
    assert res.status_code == 201
    stem = res.json()
    assert stem["original_filename"] == "kick.wav"
    assert stem["size_bytes"] == len(data) and stem["bpm"] == 128 and stem["duration_sec"] == 0.5

    # 서버를 통해 들을 수 있고, 파형은 브라우저가 보낸 그대로
    assert r2_client.get(f"/api/stems/{stem['id']}/audio").content == data
    assert r2_client.get(f"/api/stems/{stem['id']}/peaks").content == base64.b64decode(peaks)
    assert [k.split("/")[0] for k in keys(r2)] == ["peaks", "stems"]


def test_same_content_is_not_uploaded_twice(r2_client, r2, proj):
    data = wav_bytes(seconds=0.2)
    body = declared(data)
    put(start(r2_client, proj["id"], body).json(), data)
    assert complete(r2_client, proj["id"], body).status_code == 201

    again = start(r2_client, proj["id"], {**body, "filename": "copy.wav"}).json()
    assert again == {"mode": "exists", "url": None, "headers": {}}
    assert complete(r2_client, proj["id"], {**body, "filename": "copy.wav"}).status_code == 201
    detail = r2_client.get(f"/api/projects/{proj['id']}").json()
    assert [s["original_filename"] for s in detail["stems"]] == ["kick.wav", "copy.wav"]
    assert len(keys(r2)) == 1  # 파일 하나를 같이 쓴다 (파형은 lazily)


def test_local_storage_tells_browser_to_use_server(client, project):
    data = wav_bytes()
    res = client.post(f"/api/projects/{project['id']}/stems/direct", json=declared(data))
    assert res.json()["mode"] == "server"


def test_bad_peaks_are_ignored_and_computed_later(r2_client, r2, proj):
    data = wav_bytes(seconds=0.5, value=0.5)
    body = declared(data)
    put(start(r2_client, proj["id"], body).json(), data)
    res = complete(r2_client, proj["id"], {**body, "peaks": base64.b64encode(b"\x01\x02\x03").decode()})
    assert res.status_code == 201
    assert not any(k.startswith("peaks/") for k in keys(r2))
    got = r2_client.get(f"/api/stems/{res.json()['id']}/peaks").content
    assert got == compute_peaks(io.BytesIO(data))


# ---------- 막아야 하는 경우 ----------


def test_complete_before_upload_is_409(r2_client, proj):
    body = declared(wav_bytes())
    start(r2_client, proj["id"], body)
    res = complete(r2_client, proj["id"], body)
    assert res.status_code == 409


def test_size_mismatch_is_422(r2_client, proj):
    data = wav_bytes(seconds=0.3)
    body = declared(data)
    put(start(r2_client, proj["id"], body).json(), data[:-100])
    assert complete(r2_client, proj["id"], body).status_code == 422


def test_non_wav_content_rejected_and_removed(r2_client, r2, proj):
    data = wav_bytes(seconds=0.2)
    fake = b"ID3" + b"\x00" * (len(data) - 3)  # 크기는 같지만 WAV가 아님
    body = declared(data)
    put(start(r2_client, proj["id"], body).json(), fake)
    res = complete(r2_client, proj["id"], body)
    assert res.status_code == 400
    assert keys(r2) == []


def test_free_plan_rules_checked_before_upload(r2_client, proj):
    data = wav_bytes(sr=48000)
    res = start(r2_client, proj["id"], declared(data))
    assert res.status_code == 403 and "44.1kHz" in res.json()["detail"]
    assert start(r2_client, proj["id"], declared(data), plan="pro").json()["mode"] == "upload"


def test_free_plan_rules_checked_again_on_complete(r2_client, proj):
    data = wav_bytes(sr=48000)
    body = declared(data)
    put(start(r2_client, proj["id"], body, plan="pro").json(), data)
    assert complete(r2_client, proj["id"], body).status_code == 403


def test_too_large_rejected(r2_client, proj, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_mb", 1)
    body = declared(wav_bytes(), size_bytes=2 * 1024 * 1024, frames=10)
    assert start(r2_client, proj["id"], body).status_code == 413


def test_frames_bigger_than_file_rejected(r2_client, proj):
    data = wav_bytes(seconds=0.1)
    body = declared(data, frames=10_000_000)
    assert start(r2_client, proj["id"], body).status_code == 422


@pytest.mark.parametrize("sha", ["xyz", "A" * 64, "0" * 63])
def test_bad_sha_rejected(r2_client, proj, sha):
    assert start(r2_client, proj["id"], declared(wav_bytes(), sha256=sha)).status_code == 422


def test_missing_project_404(r2_client):
    assert start(r2_client, 999999, declared(wav_bytes())).status_code == 404


def test_direct_upload_needs_login(real_client, db):
    from app.models import Project

    project = Project(name="P")
    db.add(project)
    db.flush()
    res = real_client.post(f"/api/projects/{project.id}/stems/direct", json=declared(wav_bytes()))
    assert res.status_code == 401 and res.json()["code"] == "login_required"
