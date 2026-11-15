import hashlib
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any, BinaryIO, Protocol, runtime_checkable

CHUNK_SIZE = 1024 * 1024  # 1 MB 단위로 읽어서, 큰 스템도 메모리에 통째로 올리지 않음


class Storage(Protocol):
    """파일 저장소 인터페이스. 개발할 땐 LocalStorage(폴더), 배포할 땐 R2Storage(Cloudflare R2)."""

    def save(self, key: str, data: BinaryIO) -> None: ...
    def exists(self, key: str) -> bool: ...
    def open(self, key: str) -> BinaryIO: ...
    def delete(self, key: str) -> None: ...


@runtime_checkable
class DirectUploads(Protocol):
    """브라우저가 서버를 거치지 않고 저장소에 바로 올릴 수 있는 저장소 (R2).

    서버는 '이 키에 1시간 동안 올려도 된다'는 서명된 주소만 만들어 주고, 파일은 브라우저 → R2로 간다.
    """

    def presigned_put(self, key: str, content_type: str, expires: int = 3600) -> str: ...
    def presigned_get(self, key: str, content_type: str) -> str: ...
    def size(self, key: str) -> int | None: ...
    def read_head(self, key: str, length: int) -> tuple[bytes, int] | None: ...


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


class _KeepOpen:
    """close()를 무시하는 파일 대리자 (나머지는 원래 파일 그대로)"""

    def __init__(self, file: BinaryIO) -> None:
        self._file = file

    def __getattr__(self, name: str) -> Any:
        return getattr(self._file, name)

    def close(self) -> None:
        pass


class R2Storage:
    """Cloudflare R2 (S3와 같은 방식의 파일 저장소).

    배포 서버(Render)의 디스크는 재시작·재배포할 때마다 비워지기 때문에, 스템은 여기에 둔다.
    client는 boto3 S3 클라이언트 (테스트에서는 가짜 S3를 넣는다).
    """

    # 다운로드 주소는 최대 7일(서명 방식의 한계) 유효. 하루 동안은 같은 주소를 다시 준다
    # → 주소가 같아야 브라우저 캐시가 그대로 쓰인다 (주소가 바뀌면 캐시도 새로 받음)
    GET_URL_EXPIRES = 7 * 24 * 3600
    GET_URL_REUSE = 24 * 3600

    def __init__(self, client: Any, bucket: str, clock=time.time) -> None:
        self.client = client
        self.bucket = bucket
        self.clock = clock
        self._get_urls: dict[str, tuple[str, float]] = {}

    @classmethod
    def connect(
        cls, account_id: str, access_key_id: str, secret_access_key: str, bucket: str, endpoint_url: str | None = None
    ) -> "R2Storage":
        import boto3
        from botocore.config import Config

        client = boto3.client(
            "s3",
            endpoint_url=endpoint_url or f"https://{account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name="auto",
            config=Config(
                signature_version="s3v4",
                connect_timeout=10,
                read_timeout=60,
                retries={"max_attempts": 3, "mode": "standard"},
                # 최신 boto3가 기본으로 붙이는 체크섬 헤더를 꼭 필요할 때만 (S3 호환 저장소와 충돌 방지)
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
            ),
        )
        return cls(client, bucket)

    @staticmethod
    def _check(key: str) -> str:
        # LocalStorage와 같은 규칙: 키에 상위 폴더(..)나 절대 경로가 섞이면 거부
        if not key or key.startswith("/") or ".." in key.split("/"):
            raise ValueError(f"잘못된 저장 키: {key}")
        return key

    def save(self, key: str, data: BinaryIO) -> None:
        # 큰 파일은 자동으로 여러 조각으로 나눠 올린다. 다 올라가야 보이므로 깨진 파일이 남지 않음.
        # boto3는 다 올린 뒤 파일을 닫아 버리는데, 업로드 처리에서는 같은 파일로 파형도 계산해야 해서 열어 둔다
        start = data.tell()
        self.client.upload_fileobj(_KeepOpen(data), self.bucket, self._check(key))
        data.seek(start)

    def exists(self, key: str) -> bool:
        from botocore.exceptions import ClientError

        try:
            self.client.head_object(Bucket=self.bucket, Key=self._check(key))
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return False
            raise
        return True

    def open(self, key: str) -> BinaryIO:
        """읽기용 스트림 (앞에서부터 차례로만 읽을 수 있음. 되감기가 필요하면 open_seekable)"""
        from botocore.exceptions import ClientError

        try:
            res = self.client.get_object(Bucket=self.bucket, Key=self._check(key))
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                raise FileNotFoundError(key) from e
            raise
        return res["Body"]

    def delete(self, key: str) -> None:
        # 없는 키를 지워도 에러가 나지 않는다 (LocalStorage의 missing_ok와 같음)
        self.client.delete_object(Bucket=self.bucket, Key=self._check(key))

    # ---------- 브라우저 직접 업로드 ----------

    def presigned_put(self, key: str, content_type: str, expires: int = 3600) -> str:
        """이 주소로 PUT하면 key에 저장된다 (expires초 동안만 유효, 같은 Content-Type으로 보내야 함)"""
        return self.client.generate_presigned_url(
            "put_object",
            Params={"Bucket": self.bucket, "Key": self._check(key), "ContentType": content_type},
            ExpiresIn=expires,
        )

    def presigned_get(self, key: str, content_type: str) -> str:
        """브라우저가 R2에서 바로 받는 주소 (서버를 거치지 않음).

        파일 키가 내용의 해시라서 같은 키의 내용은 절대 바뀌지 않는다 → 브라우저가 영구 캐시해도 안전.
        """
        self._check(key)
        now = self.clock()
        cached = self._get_urls.get(key)
        if cached and now - cached[1] < self.GET_URL_REUSE:
            return cached[0]
        url = self.client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.bucket,
                "Key": key,
                "ResponseContentType": content_type,
                "ResponseCacheControl": "private, max-age=31536000, immutable",
            },
            ExpiresIn=self.GET_URL_EXPIRES,
        )
        self._get_urls[key] = (url, now)
        return url

    def size(self, key: str) -> int | None:
        """저장된 파일 크기 (없으면 None)"""
        from botocore.exceptions import ClientError

        try:
            res = self.client.head_object(Bucket=self.bucket, Key=self._check(key))
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        return int(res["ContentLength"])

    def read_head(self, key: str, length: int) -> tuple[bytes, int] | None:
        """파일 앞부분과 전체 크기를 한 번에 (WAV 헤더 확인용. 전체를 받지 않아서 빠름). 없으면 None"""
        from botocore.exceptions import ClientError

        try:
            res = self.client.get_object(Bucket=self.bucket, Key=self._check(key), Range=f"bytes=0-{length - 1}")
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        with res["Body"] as body:
            head = body.read()
        # Content-Range: bytes 0-11/123456 → 전체 크기 123456
        total = int(res["ContentRange"].rsplit("/", 1)[1]) if res.get("ContentRange") else int(res["ContentLength"])
        return head, total


def open_seekable(storage: Storage, key: str) -> BinaryIO:
    """되감기(seek)가 되는 사본을 연다. 오디오 분석(soundfile)은 파일 안을 앞뒤로 오가며 읽기 때문.

    8MB까지는 메모리, 그보다 크면 임시 파일에 담는다. 다 쓰면 close()하면 사라진다.
    """
    copy = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)
    with storage.open(key) as src:
        shutil.copyfileobj(src, copy, CHUNK_SIZE)
    copy.seek(0)
    return copy  # type: ignore[return-value]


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
