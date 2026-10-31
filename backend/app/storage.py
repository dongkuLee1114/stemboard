import hashlib
import shutil
from pathlib import Path
from typing import BinaryIO, Protocol

CHUNK_SIZE = 1024 * 1024  # 1 MB 단위로 읽어서, 큰 스템도 메모리에 통째로 올리지 않음


class Storage(Protocol):
    """파일 저장소 인터페이스. 지금은 LocalStorage, 배포 때 R2Storage를 같은 모양으로 추가한다."""

    def save(self, key: str, data: BinaryIO) -> None: ...
    def exists(self, key: str) -> bool: ...
    def open(self, key: str) -> BinaryIO: ...
    def delete(self, key: str) -> None: ...


class LocalStorage:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        # "../" 같은 키로 저장소 바깥 경로에 접근하는 것을 차단
        if not path.is_relative_to(self.root):
            raise ValueError(f"잘못된 저장 키: {key}")
        return path

    def save(self, key: str, data: BinaryIO) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        # 임시 파일에 다 쓴 뒤 이름을 바꿔서, 업로드가 중간에 끊겨도 깨진 파일이 남지 않게 함
        tmp = path.with_name(path.name + ".part")
        with tmp.open("wb") as f:
            shutil.copyfileobj(data, f, CHUNK_SIZE)
        tmp.replace(path)

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()

    def open(self, key: str) -> BinaryIO:
        return self._path(key).open("rb")

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


def sha256_of(file: BinaryIO) -> str:
    """파일 내용의 SHA-256 해시. 읽은 뒤 파일 위치는 처음으로 되돌린다."""
    h = hashlib.sha256()
    for chunk in iter(lambda: file.read(CHUNK_SIZE), b""):
        h.update(chunk)
    file.seek(0)
    return h.hexdigest()


def stem_key(digest: str) -> str:
    """내용 해시로 저장 키를 만든다. 같은 내용이면 같은 키 → 중복 저장이 생기지 않음."""
    return f"stems/{digest[:2]}/{digest}.wav"