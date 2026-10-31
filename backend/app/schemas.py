from datetime import datetime

from pydantic import BaseModel, ConfigDict


class StemOut(BaseModel):
    """API 응답용. 내부 정보(sha256, storage_key)는 밖으로 내보내지 않는다."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    original_filename: str
    sample_rate: int
    channels: int
    frames: int
    subtype: str
    size_bytes: int
    duration_sec: float
    created_at: datetime