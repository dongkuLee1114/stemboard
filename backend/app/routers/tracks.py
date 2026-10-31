from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Clip, Stem, StretchMode, Track
from app.routers.projects import get_project_or_404
from app.schemas import ClipCreate, ClipOut, ClipUpdate, TrackCreate, TrackOut, TrackUpdate

router = APIRouter(tags=["tracks"])


def apply_update(target, body: BaseModel) -> None:
    """PATCH 공통 처리: 보낸 필드만 바꾸고, null로 비우려는 시도는 막는다."""
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is None:
            raise HTTPException(422, f"{field}는 비울 수 없습니다")
        setattr(target, field, value)


def bad_request(message: str) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, message)


# ---------- 트랙 ----------


def get_track_or_404(track_id: int, db: Session) -> Track:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "트랙을 찾을 수 없습니다")
    return track


@router.post(
    "/projects/{project_id}/tracks", response_model=TrackOut, status_code=status.HTTP_201_CREATED
)
def create_track(project_id: int, body: TrackCreate, db: Session = Depends(get_db)):
    project = get_project_or_404(project_id, db)
    # 맨 아래에 추가: 지금 가장 큰 position + 1
    last = db.scalar(select(func.max(Track.position)).where(Track.project_id == project.id))
    position = 0 if last is None else last + 1
    track = Track(project=project, name=body.name or f"Track {position + 1}", position=position)
    db.add(track)
    db.commit()
    db.refresh(track)
    return track


@router.patch("/tracks/{track_id}", response_model=TrackOut)
def update_track(track_id: int, body: TrackUpdate, db: Session = Depends(get_db)):
    track = get_track_or_404(track_id, db)
    apply_update(track, body)
    db.commit()
    db.refresh(track)
    return track


@router.delete("/tracks/{track_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_track(track_id: int, db: Session = Depends(get_db)):
    db.delete(get_track_or_404(track_id, db))
    db.commit()


# ---------- 클립 ----------


def get_clip_or_404(clip_id: int, db: Session) -> Clip:
    clip = db.get(Clip, clip_id)
    if clip is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "클립을 찾을 수 없습니다")
    return clip


def check_clip_rules(
    track: Track, stem: Stem, offset_frames: int, length_frames: int, stretch_mode: str
) -> None:
    """클립이 지켜야 할 규칙. 생성·수정 모두 이 함수 하나로 검사한다."""
    if stem.project_id != track.project_id:
        raise bad_request("다른 프로젝트의 스템은 배치할 수 없습니다")
    if offset_frames + length_frames > stem.frames:
        raise bad_request(
            f"클립 구간이 스템 길이를 넘습니다 "
            f"(시작 {offset_frames} + 길이 {length_frames} > 스템 {stem.frames} 샘플)"
        )
    if stretch_mode != StretchMode.NONE and stem.bpm is None:
        raise bad_request("원래 BPM이 입력되지 않은 스템은 resample/stretch 모드를 쓸 수 없습니다")


@router.post("/tracks/{track_id}/clips", response_model=ClipOut, status_code=status.HTTP_201_CREATED)
def create_clip(track_id: int, body: ClipCreate, db: Session = Depends(get_db)):
    track = get_track_or_404(track_id, db)
    stem = db.get(Stem, body.stem_id)
    if stem is None:
        raise bad_request("스템을 찾을 수 없습니다")

    length = body.length_frames
    if length is None:
        length = stem.frames - body.offset_frames
        if length <= 0:
            raise bad_request("시작 위치가 스템 길이를 넘습니다")

    check_clip_rules(track, stem, body.offset_frames, length, body.stretch_mode)

    clip = Clip(
        track=track,
        stem=stem,
        start_tick=body.start_tick,
        offset_frames=body.offset_frames,
        length_frames=length,
        stretch_mode=body.stretch_mode,
    )
    db.add(clip)
    db.commit()
    db.refresh(clip)
    return clip


@router.patch("/clips/{clip_id}", response_model=ClipOut)
def update_clip(clip_id: int, body: ClipUpdate, db: Session = Depends(get_db)):
    clip = get_clip_or_404(clip_id, db)

    # 바꾼 뒤의 값으로 규칙을 다시 검사한다 (DB에 쓰기 전에)
    changes = body.model_dump(exclude_unset=True)
    if any(v is None for v in changes.values()):
        raise HTTPException(422, "값을 비울 수 없습니다")

    track = clip.track
    if "track_id" in changes:
        track = get_track_or_404(changes["track_id"], db)
        if track.project_id != clip.track.project_id:
            raise bad_request("다른 프로젝트의 트랙으로는 옮길 수 없습니다")

    check_clip_rules(
        track,
        clip.stem,
        changes.get("offset_frames", clip.offset_frames),
        changes.get("length_frames", clip.length_frames),
        changes.get("stretch_mode", clip.stretch_mode),
    )

    apply_update(clip, body)
    db.commit()
    db.refresh(clip)
    return clip


@router.delete("/clips/{clip_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_clip(clip_id: int, db: Session = Depends(get_db)):
    db.delete(get_clip_or_404(clip_id, db))
    db.commit()