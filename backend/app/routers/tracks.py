from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_plan, require_pro_for
from app.models import Clip, Stem, StretchMode, Track
from app.plans import Plan
from app.routers.projects import get_project_or_404
from app.schemas import (
    SIDECHAIN_FIELDS,
    ClipBatch,
    ClipBatchResult,
    ClipCreate,
    ClipOut,
    ClipUpdate,
    TrackCreate,
    TrackOut,
    TrackStateChange,
    TrackUpdate,
)

router = APIRouter(tags=["tracks"])


def apply_update(target, body: BaseModel, exclude: set[str] | None = None) -> None:
    """PATCH 공통 처리: 보낸 필드만 바꾸고, null로 비우려는 시도는 막는다."""
    for field, value in body.model_dump(exclude_unset=True, exclude=exclude).items():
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
    get_project_or_404(track.project_id, db)  # 볼 수 있는 프로젝트의 트랙인지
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


@router.patch("/projects/{project_id}/tracks", response_model=list[TrackOut])
def update_tracks(project_id: int, changes: list[TrackStateChange], db: Session = Depends(get_db)):
    """여러 트랙의 켜짐/꺼짐·잠금을 한 번에 바꾼다 (솔로).

    전부 성공하거나 전부 실패한다. 중간에 하나만 저장되면 '반쯤 솔로된' 상태가 남기 때문이다.
    """
    get_project_or_404(project_id, db)
    ids = [c.id for c in changes]
    if len(ids) != len(set(ids)):
        raise bad_request("같은 트랙이 두 번 들어 있습니다")

    tracks = {t.id: t for t in db.scalars(select(Track).where(Track.id.in_(ids)))}

    # 1) 먼저 전부 검사하고
    for change in changes:
        track = tracks.get(change.id)
        if track is None or track.project_id != project_id:
            raise bad_request(f"이 프로젝트의 트랙이 아닙니다 (id {change.id})")
        if any(v is None for v in change.model_dump(exclude_unset=True).values()):
            raise HTTPException(422, "값을 비울 수 없습니다")

    # 2) 문제가 없을 때만 한꺼번에 바꾼다
    for change in changes:
        apply_update(tracks[change.id], change, exclude={"id"})

    db.commit()
    for track in tracks.values():
        db.refresh(track)
    return [tracks[i] for i in ids]


@router.patch("/tracks/{track_id}", response_model=TrackOut)
def update_track(
    track_id: int, body: TrackUpdate, db: Session = Depends(get_db), plan: Plan = Depends(get_plan)
):
    track = get_track_or_404(track_id, db)
    require_pro_for(SIDECHAIN_FIELDS, body.model_fields_set, plan, "사이드체인")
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
    get_project_or_404(clip.track.project_id, db)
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


def validate_new_clip(track: Track, body: ClipCreate, db: Session) -> dict:
    """새 클립이 규칙에 맞는지 검사하고, 저장할 값을 돌려준다 (아직 DB는 건드리지 않음)."""
    stem = db.get(Stem, body.stem_id)
    if stem is None:
        raise bad_request("스템을 찾을 수 없습니다")

    length = body.length_frames
    if length is None:
        length = stem.frames - body.offset_frames
        if length <= 0:
            raise bad_request("시작 위치가 스템 길이를 넘습니다")

    check_clip_rules(track, stem, body.offset_frames, length, body.stretch_mode)
    return dict(
        track_id=track.id,
        stem_id=stem.id,
        start_tick=body.start_tick,
        offset_frames=body.offset_frames,
        length_frames=length,
        stretch_mode=body.stretch_mode,
        pitch_semitones=body.pitch_semitones,
    )


def validate_clip_update(clip: Clip, body: ClipUpdate, db: Session) -> dict:
    """바꾼 뒤의 모습으로 규칙을 검사하고, 바꿀 값을 돌려준다 (아직 DB는 건드리지 않음)."""
    changes = body.model_dump(exclude_unset=True, exclude={"id"})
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
    return changes


@router.post("/tracks/{track_id}/clips", response_model=ClipOut, status_code=status.HTTP_201_CREATED)
def create_clip(track_id: int, body: ClipCreate, db: Session = Depends(get_db)):
    track = get_track_or_404(track_id, db)
    clip = Clip(**validate_new_clip(track, body, db))
    db.add(clip)
    db.commit()
    db.refresh(clip)
    return clip


@router.patch("/clips/{clip_id}", response_model=ClipOut)
def update_clip(clip_id: int, body: ClipUpdate, db: Session = Depends(get_db)):
    clip = get_clip_or_404(clip_id, db)
    for field, value in validate_clip_update(clip, body, db).items():
        setattr(clip, field, value)
    db.commit()
    db.refresh(clip)
    return clip


@router.delete("/clips/{clip_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_clip(clip_id: int, db: Session = Depends(get_db)):
    db.delete(get_clip_or_404(clip_id, db))
    db.commit()


@router.post("/projects/{project_id}/clips/batch", response_model=ClipBatchResult)
def batch_clips(project_id: int, body: ClipBatch, db: Session = Depends(get_db)):
    """여러 클립을 한 번에 만들기·바꾸기·지우기.

    여러 개를 옮기다 일부만 저장되면 배치가 어긋난 채로 남으므로,
    전부 먼저 검사한 다음 문제가 없을 때만 한꺼번에 저장한다.
    """
    get_project_or_404(project_id, db)

    ids = [u.id for u in body.update] + body.delete
    if len(ids) != len(set(ids)):
        raise bad_request("같은 클립이 두 번 들어 있습니다")

    clips = {c.id: c for c in db.scalars(select(Clip).where(Clip.id.in_(ids)))}
    for clip_id in ids:
        clip = clips.get(clip_id)
        if clip is None or clip.track.project_id != project_id:
            raise bad_request(f"이 프로젝트의 클립이 아닙니다 (id {clip_id})")

    # 1) 전부 검사
    new_rows = []
    for item in body.create:
        track = db.get(Track, item.track_id)
        if track is None or track.project_id != project_id:
            raise bad_request(f"이 프로젝트의 트랙이 아닙니다 (id {item.track_id})")
        new_rows.append(validate_new_clip(track, item, db))
    updates = [(clips[u.id], validate_clip_update(clips[u.id], u, db)) for u in body.update]

    # 2) 문제가 없을 때만 한꺼번에 반영
    for clip_id in body.delete:
        db.delete(clips[clip_id])
    for clip, changes in updates:
        for field, value in changes.items():
            setattr(clip, field, value)
    created = [Clip(**row) for row in new_rows]
    db.add_all(created)
    db.commit()

    for clip in created + [c for c, _ in updates]:
        db.refresh(clip)
    return {"created": created, "updated": [c for c, _ in updates], "deleted": body.delete}
