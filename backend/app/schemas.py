from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

TimeSigDen = Literal[1, 2, 4, 8, 16, 32]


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


class ProjectDetail(ProjectOut):
    """프로젝트를 열 때 한 번에 받는 전체 정보. 트랙·클립은 다음 단계에서 추가된다."""

    stems: list[StemOut]