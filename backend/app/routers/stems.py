from typing import Annotated

from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.audio import InvalidAudioError, probe
from app.db import get_db
from app.deps import get_plan, get_storage
from app.models import Clip, Stem, StretchMode
from app.plans import Plan, PlanLimitError, check_upload
from app.routers.projects import get_project_or_404
from app.schemas import StemOut, StemUpdate
from app.storage import Storage, sha256_of, stem_key

router = APIRouter(tags=["stems"])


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


@router.get("/stems/{stem_id}/audio")
def read_stem_audio(
    stem_id: int,
    db: Session = Depends(get_db),
    storage: Storage = Depends(get_storage),
):
    stem = get_stem_or_404(stem_id, db)
    key, size = stem.storage_key, stem.size_bytes

    # 전송은 오래 걸릴 수 있다 (브라우저가 재생 중 연결을 붙잡고 있는 경우 등).
    # 그동안 DB 트랜잭션이 열려 있으면 stems 테이블이 잠겨 마이그레이션이 멈추므로, 먼저 닫는다.
    db.close()

    return StreamingResponse(
        storage.open(key),
        media_type="audio/wav",
        headers={"Content-Length": str(size)},
    )