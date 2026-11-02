from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# 1~999 BPM. 소수 BPM(예: 128.5)도 허용
Bpm = Field(gt=0, le=999)
TimeSigDen = Literal[1, 2, 4, 8, 16, 32]
StretchModeName = Literal["none", "resample", "stretch"]


class StemOut(BaseModel):
    """API 응답용. 내부 정보(sha256, storage_key)는 밖으로 내보내지 않는다."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    original_filename: str
    sample_rate: int
    channels: int
    frames: int
    subtype: str
    size_bytes: int
    duration_sec: float
    bpm: float | None
    created_at: datetime


class StemUpdate(BaseModel):
    bpm: float | None = Field(default=None, gt=0, le=999)


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    bpm: float = Field(default=120.0, gt=0, le=999)
    time_sig_num: int = Field(default=4, ge=1, le=32)
    time_sig_den: TimeSigDen = 4


class ProjectUpdate(BaseModel):
    """보낸 필드만 바꾼다 (PATCH)."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    bpm: float | None = Field(default=None, gt=0, le=999)
    time_sig_num: int | None = Field(default=None, ge=1, le=32)
    time_sig_den: TimeSigDen | None = None


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    bpm: float
    time_sig_num: int
    time_sig_den: int
    created_at: datetime
    updated_at: datetime


# ---------- 클립 ----------


class ClipOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    track_id: int
    stem_id: int
    start_tick: int
    offset_frames: int
    length_frames: int
    stretch_mode: StretchModeName


class ClipCreate(BaseModel):
    stem_id: int
    start_tick: int = Field(ge=0)
    offset_frames: int = Field(default=0, ge=0)
    # 안 보내면 offset부터 스템 끝까지
    length_frames: int | None = Field(default=None, gt=0)
    stretch_mode: StretchModeName = "none"


class ClipUpdate(BaseModel):
    """보낸 필드만 바꾼다. track_id를 바꾸면 다른 트랙으로 이동."""

    track_id: int | None = None
    start_tick: int | None = Field(default=None, ge=0)
    offset_frames: int | None = Field(default=None, ge=0)
    length_frames: int | None = Field(default=None, gt=0)
    stretch_mode: StretchModeName | None = None


class ClipBatchCreate(ClipCreate):
    track_id: int


class ClipBatchUpdate(ClipUpdate):
    id: int


class ClipBatch(BaseModel):
    """여러 클립을 한 번에 만들기·바꾸기·지우기 (여러 개 선택 편집, 자르기 등). 전부 되거나 전부 안 된다."""

    create: list[ClipBatchCreate] = Field(default_factory=list)
    update: list[ClipBatchUpdate] = Field(default_factory=list)
    delete: list[int] = Field(default_factory=list)


class ClipBatchResult(BaseModel):
    created: list[ClipOut]  # 보낸 create 순서 그대로
    updated: list[ClipOut]  # 보낸 update 순서 그대로
    deleted: list[int]


# ---------- 트랙 ----------


class TrackOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    name: str
    position: int
    gain_db: float
    pan: float
    muted: bool
    locked: bool
    clips: list[ClipOut]


class TrackCreate(BaseModel):
    # 안 보내면 "Track 3"처럼 자동으로 붙인다
    name: str | None = Field(default=None, min_length=1, max_length=100)


class TrackUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    position: int | None = Field(default=None, ge=0)
    gain_db: float | None = Field(default=None, ge=-60, le=12)
    pan: float | None = Field(default=None, ge=-1, le=1)
    muted: bool | None = None
    locked: bool | None = None


class TrackStateChange(BaseModel):
    """여러 트랙을 한 번에 바꿀 때 한 트랙분 (솔로 = 여러 트랙의 켜짐/꺼짐이 동시에 바뀜)"""

    id: int
    muted: bool | None = None
    locked: bool | None = None


class ProjectDetail(ProjectOut):
    """프로젝트를 열 때 한 번에 받는 전체 정보 (스템, 트랙, 클립)."""

    stems: list[StemOut]
    tracks: list[TrackOut]
