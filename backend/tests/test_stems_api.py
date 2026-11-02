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
    files = list(storage.root.glob("stems/*/*.wav"))  # 오디오 파일만 (피크 파일 제외)
    assert len(files) == 1  # 실제 파일은 1개


def test_different_files_stored_separately(client, project, storage):
    upload(client, project["id"], wav_bytes(value=0.1))
    upload(client, project["id"], wav_bytes(value=0.2))
    files = list(storage.root.glob("stems/*/*.wav"))  # 오디오 파일만 (피크 파일 제외)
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


# ---------- 파형 피크 ----------

def test_peaks_endpoint(client, project):
    stem = upload(client, project["id"], wav_bytes(seconds=0.5, value=0.5)).json()
    res = client.get(f"/api/stems/{stem['id']}/peaks")
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/octet-stream"
    spp = int(res.headers["x-samples-per-peak"])
    assert len(res.content) == 2 * -(-stem["frames"] // spp)  # 피크마다 [min, max] 2바이트
    assert max(res.content) == 64  # 0.5 * 127 = 63.5 → 64 (부호 없는 바이트로 읽어도 양수 구간은 같음)


def test_peaks_are_made_once_per_content(client, project, storage):
    data = wav_bytes(value=0.3)
    upload(client, project["id"], data, name="a.wav")
    upload(client, project["id"], data, name="b.wav")
    assert len(list(storage.root.glob("peaks/*/*.peaks"))) == 1


def test_peaks_created_lazily_for_old_stems(client, project, storage):
    stem = upload(client, project["id"], wav_bytes()).json()
    for f in storage.root.glob("peaks/*/*.peaks"):
        f.unlink()  # 피크 기능 이전에 올라온 스템인 척
    assert client.get(f"/api/stems/{stem['id']}/peaks").status_code == 200
    assert len(list(storage.root.glob("peaks/*/*.peaks"))) == 1


def test_peaks_missing_stem(client):
    assert client.get("/api/stems/999999/peaks").status_code == 404


def test_iter_chunks_reads_in_large_blocks_and_closes():
    import io as _io

    from app.routers.stems import iter_chunks

    data = b"\n".join([b"x"] * 100_000)  # 줄바꿈이 아주 많은 데이터
    f = _io.BytesIO(data)
    chunks = list(iter_chunks(f, chunk_size=64 * 1024))
    assert b"".join(chunks) == data
    assert len(chunks) == -(-len(data) // (64 * 1024))  # 줄 단위가 아니라 블록 단위
    assert f.closed


# ---------- 캐시 (내용 지문 ETag) ----------

def test_peaks_and_audio_are_revalidated_by_content(client, project):
    stem = upload(client, project["id"], wav_bytes(value=0.3)).json()
    for path in ["peaks", "audio"]:
        url = f"/api/stems/{stem['id']}/{path}"
        first = client.get(url)
        assert first.headers["cache-control"] == "private, no-cache"  # 쓸 때마다 서버에 확인
        etag = first.headers["etag"]

        again = client.get(url, headers={"If-None-Match": etag})
        assert again.status_code == 304  # 같은 내용이면 본문 없이
        assert again.content == b""


def test_same_id_with_different_content_gets_different_etag(client, project, db):
    """DB를 초기화해서 같은 번호가 다른 스템에 다시 쓰여도, 브라우저의 예전 사본은 쓰이지 않아야 한다."""
    from sqlalchemy import text

    old = upload(client, project["id"], wav_bytes(value=0.1)).json()
    old_etag = client.get(f"/api/stems/{old['id']}/peaks").headers["etag"]

    # 같은 번호로 다른 내용의 스템을 만든다 (DB 초기화 후 번호가 재사용된 상황)
    client.delete(f"/api/projects/{project['id']}")
    db.execute(text(f"ALTER SEQUENCE stems_id_seq RESTART WITH {int(old['id'])}"))  # DDL은 매개변수 바인딩 불가
    p2 = client.post("/api/projects", json={"name": "after reset"}).json()
    new = upload(client, p2["id"], wav_bytes(value=0.9)).json()
    assert new["id"] == old["id"]

    res = client.get(f"/api/stems/{new['id']}/peaks", headers={"If-None-Match": old_etag})
    assert res.status_code == 200  # 예전 지문으로는 304가 나오지 않는다
    assert res.headers["etag"] != old_etag
