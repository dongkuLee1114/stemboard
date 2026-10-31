from datetime import datetime

from sqlalchemy import BigInteger, DateTime, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class Stem(Base):
    """업로드된 스템 1건. 실제 오디오는 storage_key 위치에 있고, DB에는 정보만 저장한다.

    같은 파일을 여러 번 올리면 레코드는 여러 개지만 storage_key(=내용 해시)는 같다.
    """

    __tablename__ = "stems"

    id: Mapped[int] = mapped_column(primary_key=True)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    storage_key: Mapped[str] = mapped_column(String(255))
    original_filename: Mapped[str] = mapped_column(String(255))
    size_bytes: Mapped[int] = mapped_column(BigInteger)

    sample_rate: Mapped[int]
    channels: Mapped[int]
    frames: Mapped[int] = mapped_column(BigInteger)
    subtype: Mapped[str] = mapped_column(String(16))

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    @property
    def duration_sec(self) -> float:
        return self.frames / self.sample_rate    