import io
from typing import Annotated

from fastapi import APIRouter, Depends, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import Response, StreamingResponse
import logging

from sqlalchemy import delete, exists, func, select
from sqlalchemy.orm import Session

from app.audio import InvalidAudioError, probe
from app.db import get_db
from app.deps import get_plan, get_storage
from app.models import Clip, Stem, StretchMode, Track
from app.peaks import SAMPLES_PER_PEAK, compute_peaks, peaks_key
from app.plans import Plan, PlanLimitError, check_upload
from app.routers.projects import get_project_or_404
from app.schemas import StemOut, StemsDeleted, StemUpdate
from app.storage import Storage, open_seekable, sha256_of, stem_key

router = APIRouter(tags=["stems"])
log = logging.getLogger(__name__)


def clean_filename(name: str | None) -> str:
    """경로가 섞인 파일명에서 마지막 이름만 남기고 길이를 제한한다."""
    base = (name or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    return (base or "untitled.wav")[:255]


@router.post(
    "/projects/{project_id}/stems", response_model=StemOut, status_code=status.HTTP_201_CREATED
)
def upload_stem(
    project_id: int,
    file: UploadFile,
    bpm: Annotated[float | None, Form(gt=0, le=999)] = None,
    db: Session = Depends(get_db),
    storage: Storage = Depends(get_storage),
    plan: Plan = Depends(get_plan),
):
    project = get_project_or_404(project_id, db)
    data = file.file

    # 1) WAV인지, 헤더 정보는 무엇인지
    try:
        info = probe(data)
    except InvalidAudioError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from e

    # 2) 플랜 규칙에 맞는지
    try:
        check_upload(info, plan)
    except PlanLimitError as e:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(e)) from e

    # 3) 내용 해시로 저장 (이미 같은 파일이 있으면 저장 생략 → 중복 제거)
    digest = sha256_of(data)
    key = stem_key(digest)
    size = data.seek(0, 2)
    data.seek(0)
    if not storage.exists(key):
        storage.save(key, data)

    # 파형용 피크도 미리 만들어 둔다 (같은 내용이면 한 번만)
    if not storage.exists(peaks_key(digest)):
        storage.save(peaks_key(digest), io.BytesIO(compute_peaks(data)))

    # 4) DB에 정보 기록
    stem = Stem(
        project=project,
        sha256=digest,
        storage_key=key,
        original_filename=clean_filename(file.filename),
        size_bytes=size,
        sample_rate=info.sample_rate,
        channels=info.channels,
        frames=info.frames,
        subtype=info.subtype,
        bpm=bpm,
    )
    db.add(stem)
    db.commit()
    db.refresh(stem)
    return stem


def get_stem_or_404(stem_id: int, db: Session) -> Stem:
    stem = db.get(Stem, stem_id)
    if stem is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "스템을 찾을 수 없습니다")
    return stem


@router.get("/stems/{stem_id}", response_model=StemOut)
def read_stem(stem_id: int, db: Session = Depends(get_db)):
    return get_stem_or_404(stem_id, db)


@router.patch("/stems/{stem_id}", response_model=StemOut)
def update_stem(stem_id: int, body: StemUpdate, db: Session = Depends(get_db)):
    """스템 원래 BPM 입력/수정. null을 보내면 BPM 정보를 지운다."""
    stem = get_stem_or_404(stem_id, db)
    if "bpm" in body.model_fields_set:
        if body.bpm is None and db.scalar(
            select(
                exists().where(Clip.stem_id == stem.id, Clip.stretch_mode != StretchMode.NONE)
            )
        ):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "resample/stretch 모드로 쓰이는 클립이 있어서 BPM을 지울 수 없습니다",
            )
        stem.bpm = body.bpm
    db.commit()
    db.refresh(stem)
    return stem


# 캐시 정책: 브라우저가 저장해 두되, 쓸 때마다 "아직 같은 내용이냐"고 서버에 확인한다 (no-cache).
# 내용이 같으면 서버는 304(본문 없음)만 돌려줘서 빠르다.
# 스템 번호(id)는 DB를 초기화하면 1부터 다시 쓰이기 때문에, 번호만 보고 '절대 안 바뀜'으로 캐시하면
# 예전 스템의 데이터가 새 스템에 잘못 보인다. 그래서 '내용 해시'를 ETag(내용 지문)로 쓴다.
REVALIDATE = "private, no-cache"


def content_etag(kind: str, digest: str) -> str:
    return f'"{kind}-{digest}"'


def not_modified(request: Request, etag: str) -> bool:
    """브라우저가 가진 사본이 지금 내용과 같은지 (If-None-Match 헤더로 확인)"""
    return etag in (request.headers.get("if-none-match") or "")


def iter_chunks(file, chunk_size: int = 1024 * 1024):
    """파일을 1MB씩 읽어 보낸다.

    파일 객체를 그대로 StreamingResponse에 넘기면 '줄 단위'로 읽는데, 오디오 같은 바이너리는
    줄바꿈 문자가 아무 데나 있어서 아주 잘게 쪼개져 전송이 몇 배 느려진다.
    """
    with file:
        while chunk := file.read(chunk_size):
            yield chunk


@router.get("/stems/{stem_id}/audio")
def read_stem_audio(
    stem_id: int,
    request: Request,
    db: Session = Depends(get_db),
    storage: Storage = Depends(get_storage),
):
    stem = get_stem_or_404(stem_id, db)
    key, size = stem.storage_key, stem.size_bytes
    etag = content_etag("audio", stem.sha256)

    # 전송은 오래 걸릴 수 있다 (브라우저가 재생 중 연결을 붙잡고 있는 경우 등).
    # 그동안 DB 트랜잭션이 열려 있으면 stems 테이블이 잠겨 마이그레이션이 멈추므로, 먼저 닫는다.
    db.close()

    headers = {"ETag": etag, "Cache-Control": REVALIDATE}
    if not_modified(request, etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return StreamingResponse(
        iter_chunks(storage.open(key)),
        media_type="audio/wav",
        headers={**headers, "Content-Length": str(size)},
    )


@router.get("/stems/{stem_id}/peaks")
def read_stem_peaks(
    stem_id: int,
    request: Request,
    db: Session = Depends(get_db),
    storage: Storage = Depends(get_storage),
):
    """파형 그리기용 피크 데이터 (int8 [min, max] 반복). 바이너리로 보낸다."""
    stem = get_stem_or_404(stem_id, db)
    audio_key, key = stem.storage_key, peaks_key(stem.sha256)
    etag = content_etag("peaks", stem.sha256)
    db.close()  # 아래 계산이 오래 걸릴 수 있어서 DB 연결을 먼저 돌려준다

    headers = {"X-Samples-Per-Peak": str(SAMPLES_PER_PEAK), "ETag": etag, "Cache-Control": REVALIDATE}
    if not_modified(request, etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)

    # 피크 기능 이전에 올라온 스템은 처음 요청할 때 만들어 저장한다
    if not storage.exists(key):
        with open_seekable(storage, audio_key) as f:
            storage.save(key, io.BytesIO(compute_peaks(f)))

    with storage.open(key) as f:
        data = f.read()
    return Response(data, media_type="application/octet-stream", headers=headers)


# ---------- 삭제 ----------


def remove_unused_files(digests: set[str], db: Session, storage: Storage) -> None:
    """지운 스템의 오디오·피크 파일을, 더 이상 그 내용을 쓰는 스템이 없을 때만 지운다.

    같은 파일을 여러 번(다른 프로젝트 포함) 올리면 파일 하나를 같이 쓰기 때문에 바로 지우면 안 된다.
    DB 커밋이 끝난 뒤에 부른다. 파일을 못 지워도(윈도우에서 재생 중인 파일, 저장소 연결 오류 등) 삭제는 성공으로 치고
    파일만 남겨 둔다 — 쓰는 스템이 없는 파일은 소리에 영향이 없다.
    """
    still_used = set(db.scalars(select(Stem.sha256).where(Stem.sha256.in_(digests))))
    for digest in digests - still_used:
        for key in (stem_key(digest), peaks_key(digest)):
            try:
                storage.delete(key)
            except Exception as e:  # 윈도우 파일 잠금(OSError), R2 네트워크 오류 등
                log.warning("스템 파일을 지우지 못했습니다 (%s): %s", key, e)


@router.delete("/stems/{stem_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_stem(stem_id: int, db: Session = Depends(get_db), storage: Storage = Depends(get_storage)):
    """스템 삭제. 이 스템을 쓰는 클립도 함께 지워진다."""
    stem = get_stem_or_404(stem_id, db)
    digest = stem.sha256
    db.execute(delete(Clip).where(Clip.stem_id == stem.id))
    db.delete(stem)
    db.commit()
    remove_unused_files({digest}, db, storage)


@router.delete("/projects/{project_id}/stems", response_model=StemsDeleted)
def delete_all_stems(
    project_id: int,
    with_tracks: bool = False,
    db: Session = Depends(get_db),
    storage: Storage = Depends(get_storage),
):
    """프로젝트의 스템 전체 삭제 (클립도 전부). with_tracks=true면 트랙(믹서·이펙트 설정 포함)도 지운다."""
    project = get_project_or_404(project_id, db)
    stem_ids = select(Stem.id).where(Stem.project_id == project.id)
    digests = set(db.scalars(select(Stem.sha256).where(Stem.project_id == project.id)))
    clips = db.scalar(select(func.count()).select_from(Clip).where(Clip.stem_id.in_(stem_ids)))

    db.execute(delete(Clip).where(Clip.stem_id.in_(stem_ids)))
    stems = db.execute(delete(Stem).where(Stem.project_id == project.id)).rowcount
    tracks = 0
    if with_tracks:
        tracks = db.execute(delete(Track).where(Track.project_id == project.id)).rowcount
    db.commit()
    remove_unused_files(digests, db, storage)
    return StemsDeleted(stems=stems, clips=clips, tracks=tracks)
