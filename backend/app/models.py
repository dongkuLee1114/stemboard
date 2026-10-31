from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Float, ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("bpm > 0 AND bpm <= 999", name="ck_projects_bpm_range"),
        CheckConstraint("time_sig_num BETWEEN 1 AND 32", name="ck_projects_time_sig_num"),
        CheckConstraint("time_sig_den IN (1, 2, 4, 8, 16, 32)", name="ck_projects_time_sig_den"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    bpm: Mapped[float] = mapped_column(Float, default=120.0)
    time_sig_num: Mapped[int] = mapped_column(default=4)
    time_sig_den: Mapped[int] = mapped_column(default=4)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # 프로젝트를 지우면 소속 스템 기록도 함께 지워진다 (DB의 ON DELETE CASCADE)
    stems: Mapped[list["Stem"]] = relationship(
        back_populates="project", passive_deletes=True, order_by="Stem.id"
    )


class Stem(Base):
    """업로드된 스템 1건. 실제 오디오는 storage_key 위치에 있고, DB에는 정보만 저장한다.

    같은 파일을 여러 번 올리면 레코드는 여러 개지만 storage_key(=내용 해시)는 같다.
    """

    __tablename__ = "stems"
    __table_args__ = (
        CheckConstraint("bpm IS NULL OR (bpm > 0 AND bpm <= 999)", name="ck_stems_bpm_range"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    storage_key: Mapped[str] = mapped_column(String(255))
    original_filename: Mapped[str] = mapped_column(String(255))
    size_bytes: Mapped[int] = mapped_column(BigInteger)

    sample_rate: Mapped[int]
    channels: Mapped[int]
    frames: Mapped[int] = mapped_column(BigInteger)
    subtype: Mapped[str] = mapped_column(String(16))

    # 스템의 원래 BPM (선택). 있어야 resample/stretch 모드에서 비율을 계산할 수 있다
    bpm: Mapped[float | None] = mapped_column(Float)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    project: Mapped[Project] = relationship(back_populates="stems")

    @property
    def duration_sec(self) -> float:
        return self.frames / self.sample_rate