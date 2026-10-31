import hashlib
import io

import pytest

from app.storage import LocalStorage, sha256_of, stem_key


@pytest.fixture
def storage(tmp_path):
    return LocalStorage(tmp_path / "storage")


# ---------- LocalStorage ----------

def test_save_and_open_roundtrip(storage):
    storage.save("a/b/file.wav", io.BytesIO(b"hello"))
    with storage.open("a/b/file.wav") as f:
        assert f.read() == b"hello"


def test_exists(storage):
    assert not storage.exists("x.wav")
    storage.save("x.wav", io.BytesIO(b"data"))
    assert storage.exists("x.wav")


def test_save_overwrites(storage):
    storage.save("x.wav", io.BytesIO(b"old"))
    storage.save("x.wav", io.BytesIO(b"new"))
    with storage.open("x.wav") as f:
        assert f.read() == b"new"


def test_save_leaves_no_temp_file(storage):
    storage.save("x.wav", io.BytesIO(b"data"))
    assert [p.name for p in storage.root.iterdir()] == ["x.wav"]


def test_delete(storage):
    storage.save("x.wav", io.BytesIO(b"data"))
    storage.delete("x.wav")
    assert not storage.exists("x.wav")


def test_delete_missing_is_ok(storage):
    storage.delete("nothing.wav")


def test_open_missing_raises(storage):
    with pytest.raises(FileNotFoundError):
        storage.open("nothing.wav")


@pytest.mark.parametrize("key", ["../outside.wav", "a/../../outside.wav"])
def test_rejects_path_traversal(storage, key):
    with pytest.raises(ValueError):
        storage.save(key, io.BytesIO(b"evil"))


def test_rejects_absolute_path(storage, tmp_path):
    with pytest.raises(ValueError):
        storage.save(str(tmp_path / "outside.wav"), io.BytesIO(b"evil"))


# ---------- 해시와 키 ----------

def test_sha256_matches_hashlib_and_rewinds():
    data = b"x" * 3_000_000  # CHUNK_SIZE(1MB)보다 커서 여러 번 나눠 읽는 경로도 확인
    buf = io.BytesIO(data)
    assert sha256_of(buf) == hashlib.sha256(data).hexdigest()
    assert buf.tell() == 0


def test_same_content_same_key():
    a = stem_key(sha256_of(io.BytesIO(b"same stem")))
    b = stem_key(sha256_of(io.BytesIO(b"same stem")))
    c = stem_key(sha256_of(io.BytesIO(b"other stem")))
    assert a == b
    assert a != c


def test_stem_key_format():
    digest = "ab" + "0" * 62
    assert stem_key(digest) == f"stems/ab/{digest}.wav"