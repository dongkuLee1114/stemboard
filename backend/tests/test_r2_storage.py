"""R2Storage: 가짜 S3(moto)로 LocalStorage와 똑같이 동작하는지, API 전체가 R2 위에서도 되는지 확인"""

import io

import boto3
import pytest
from moto import mock_aws

from app.routers.stems import iter_chunks
from app.storage import R2Storage, open_seekable

from tests.test_stems_api import upload, wav_bytes

BUCKET = "stemboard-test"


@pytest.fixture
def r2():
    with mock_aws():
        client = boto3.client("s3", region_name="us-east-1", aws_access_key_id="test", aws_secret_access_key="test")
        client.create_bucket(Bucket=BUCKET)
        yield R2Storage(client, BUCKET)


def keys(r2: R2Storage) -> list[str]:
    res = r2.client.list_objects_v2(Bucket=BUCKET)
    return sorted(o["Key"] for o in res.get("Contents", []))


# ---------- 저장소 기본 동작 (LocalStorage 테스트와 같은 내용) ----------


def test_save_and_open_roundtrip(r2):
    r2.save("a/b/file.wav", io.BytesIO(b"hello"))
    with r2.open("a/b/file.wav") as f:
        assert f.read() == b"hello"


def test_exists(r2):
    assert not r2.exists("x.wav")
    r2.save("x.wav", io.BytesIO(b"data"))
    assert r2.exists("x.wav")


def test_save_overwrites(r2):
    r2.save("x.wav", io.BytesIO(b"old"))
    r2.save("x.wav", io.BytesIO(b"new"))
    with r2.open("x.wav") as f:
        assert f.read() == b"new"


def test_delete_and_delete_missing(r2):
    r2.save("x.wav", io.BytesIO(b"data"))
    r2.delete("x.wav")
    assert not r2.exists("x.wav")
    r2.delete("x.wav")  # 없어도 에러 없음


def test_open_missing_raises_file_not_found(r2):
    with pytest.raises(FileNotFoundError):
        r2.open("nothing.wav")


@pytest.mark.parametrize("key", ["../outside.wav", "a/../../outside.wav", "/abs.wav", ""])
def test_rejects_bad_keys(r2, key):
    with pytest.raises(ValueError):
        r2.save(key, io.BytesIO(b"evil"))


def test_large_file_multipart_upload(r2):
    # 8MB를 넘으면 boto3가 여러 조각(multipart)으로 나눠 올린다 → 다시 합쳐서 같은지
    data = bytes(range(256)) * (9 * 4096)  # 9MB
    r2.save("big.wav", io.BytesIO(data))
    with r2.open("big.wav") as f:
        assert f.read() == data


def test_open_seekable_allows_rewinding(r2):
    r2.save("x.wav", io.BytesIO(b"0123456789"))
    with open_seekable(r2, "x.wav") as f:
        assert f.read(4) == b"0123"
        f.seek(0)
        assert f.read() == b"0123456789"


def test_streams_in_chunks(r2):
    data = b"z" * (3 * 1024 * 1024 + 5)
    r2.save("x.wav", io.BytesIO(data))
    chunks = list(iter_chunks(r2.open("x.wav")))
    assert b"".join(chunks) == data
    assert len(chunks) == 4


def test_connect_uses_r2_endpoint():
    s = R2Storage.connect("abc123", "key", "secret", "bucket")
    assert s.client.meta.endpoint_url == "https://abc123.r2.cloudflarestorage.com"
    assert s.client.meta.region_name == "auto"
    assert s.bucket == "bucket"


# ---------- API 전체를 R2 위에서 ----------


@pytest.fixture
def r2_client(db, r2):
    from fastapi.testclient import TestClient

    from app.auth import get_current_user
    from app.db import get_db
    from app.deps import get_storage
    from app.main import app
    from tests.conftest import header_user

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_storage] = lambda: r2
    app.dependency_overrides[get_current_user] = header_user
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_upload_play_peaks_delete_on_r2(r2_client, r2):
    # (오디오는 R2 주소로 보내는 게 기본이라, 여기서는 서버가 직접 보내는 경로 via=server로 확인)
    project = r2_client.post("/api/projects", json={"name": "R2", "bpm": 120}).json()
    data = wav_bytes(seconds=0.5, value=0.25)
    stem = upload(r2_client, project["id"], data).json()
    stored = keys(r2)
    assert len(stored) == 2 and stored[0].startswith("peaks/") and stored[1].startswith("stems/")

    audio = r2_client.get(f"/api/stems/{stem['id']}/audio?via=server")
    assert audio.status_code == 200
    assert audio.content == data
    assert audio.headers["content-length"] == str(len(data))

    peaks = r2_client.get(f"/api/stems/{stem['id']}/peaks")
    assert peaks.status_code == 200 and len(peaks.content) > 0

    assert r2_client.delete(f"/api/stems/{stem['id']}").status_code == 204
    assert keys(r2) == []


def test_lazy_peaks_on_r2(r2_client, r2):
    # 피크 파일이 없는 예전 스템: R2에서 받아 되감기 되는 사본으로 계산한 뒤 저장
    project = r2_client.post("/api/projects", json={"name": "R2", "bpm": 120}).json()
    stem = upload(r2_client, project["id"], wav_bytes(seconds=0.5, value=0.5)).json()
    peaks_key = next(k for k in keys(r2) if k.startswith("peaks/"))
    r2.delete(peaks_key)
    res = r2_client.get(f"/api/stems/{stem['id']}/peaks")
    assert res.status_code == 200 and len(res.content) > 0
    assert r2.exists(peaks_key)


def test_save_keeps_source_file_open_and_rewound(r2):
    # 업로드 처리는 저장한 뒤 같은 파일로 파형을 계산한다 → 저장 후에도 열려 있고 처음 위치여야 함
    src = io.BytesIO(b"abcdef")
    r2.save("x.wav", src)
    assert not src.closed
    assert src.read() == b"abcdef"


# ---------- 직접 업로드용 기능 ----------


def test_presigned_put_then_size_and_head(r2):
    import requests

    url = r2.presigned_put("stems/ab/x.wav", "audio/wav")

    assert requests.put(url, data=b"RIFF1234WAVEfmt ", headers={"Content-Type": "audio/wav"}).status_code == 200
    assert r2.size("stems/ab/x.wav") == 16
    assert r2.read_head("stems/ab/x.wav", 12) == (b"RIFF1234WAVE", 16)
    assert r2.read_head("stems/ab/missing.wav", 12) is None


def test_real_r2_presigned_url_shape():
    # 네트워크 없이 서명만 만들어 본다: R2 주소, 서명 v4, 1시간, 체크섬 강제 없음(브라우저가 못 붙이는 헤더)
    url = R2Storage.connect("abc123", "key", "secret", "stemboard-audio").presigned_put("stems/ab/x.wav", "audio/wav")
    assert url.startswith("https://abc123.r2.cloudflarestorage.com/stemboard-audio/stems/ab/x.wav?")
    assert "X-Amz-Algorithm=AWS4-HMAC-SHA256" in url and "X-Amz-Expires=3600" in url
    assert "checksum" not in url.lower()
    assert "content-type" in url.lower()  # 서명에 Content-Type이 포함됨 → 브라우저가 같은 값을 보내야 함


def test_size_missing_is_none(r2):
    assert r2.size("nothing.wav") is None


def test_presigned_put_rejects_bad_key(r2):
    with pytest.raises(ValueError):
        r2.presigned_put("../evil.wav", "audio/wav")


# ---------- 브라우저가 R2에서 바로 받는 주소 ----------


def test_presigned_get_downloads_with_cache_headers(r2):
    import requests

    r2.save("stems/ab/x.wav", io.BytesIO(b"RIFFdataWAVE"))
    url = r2.presigned_get("stems/ab/x.wav", "audio/wav")
    res = requests.get(url)
    assert res.status_code == 200 and res.content == b"RIFFdataWAVE"
    assert res.headers["Content-Type"] == "audio/wav"
    assert res.headers["Cache-Control"] == "private, max-age=31536000, immutable"


def test_presigned_get_reuses_url_for_a_day_then_renews():
    t = [1_000_000.0]
    s = R2Storage.connect("abc123", "key", "secret", "stemboard-audio")
    s.clock = lambda: t[0]
    first = s.presigned_get("stems/ab/x.wav", "audio/wav")
    t[0] += 3600
    assert s.presigned_get("stems/ab/x.wav", "audio/wav") == first  # 같은 주소 → 브라우저 캐시 그대로
    t[0] += 24 * 3600
    s.presigned_get("stems/ab/x.wav", "audio/wav")
    # 하루가 지나면 새로 발급 (기록된 발급 시각이 바뀜. 서명 자체는 실제 시계 기준이라 여기선 시각만 확인)
    assert s._get_urls["stems/ab/x.wav"][1] == t[0]
    assert "X-Amz-Expires=604800" in first  # 7일
    assert first.startswith("https://abc123.r2.cloudflarestorage.com/stemboard-audio/stems/ab/x.wav?")


def test_presigned_get_rejects_bad_key(r2):
    with pytest.raises(ValueError):
        r2.presigned_get("../x.wav", "audio/wav")
