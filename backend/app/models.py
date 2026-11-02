from datetime import datetime
from enum import StrEnum

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Float, ForeignKey, String, false, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

PPQ = 960  # 1박(4분음표) = 960틱. 클립의 타임라인 위치 단위


class StretchMode(StrEnum):
    NONE = "none"  # 오디오 길이 고정. BPM이 바뀌면 시작 위치만 그리드를 따라감
    RESAMPLE = "resample"  # 속도+피치 같이 변경 (턴테이블처럼)
    STRETCH = "stretch"  # 피치 유지, 길이만 변경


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
    tracks: Mapped[list["Track"]] = relationship(
        back_populates="project", passive_deletes=True, order_by="(Track.position, Track.id)"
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


class Track(Base):
    __tablename__ = "tracks"
    __table_args__ = (
        CheckConstraint("gain_db BETWEEN -60 AND 12", name="ck_tracks_gain_db_range"),
        CheckConstraint("pan BETWEEN -1 AND 1", name="ck_tracks_pan_range"),
        CheckConstraint("position >= 0", name="ck_tracks_position"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    position: Mapped[int] = mapped_column(default=0)  # 위에서부터의 순서
    gain_db: Mapped[float] = mapped_column(Float, default=0.0)
    pan: Mapped[float] = mapped_column(Float, default=0.0)  # -1(왼쪽) ~ 1(오른쪽)
    muted: Mapped[bool] = mapped_column(default=False)
    # 잠금: 다른 트랙을 솔로해도 이 트랙은 자동으로 꺼지지 않는다 (FL Studio 방식)
    locked: Mapped[bool] = mapped_column(default=False, server_default=false())

    project: Mapped[Project] = relationship(back_populates="tracks")
    clips: Mapped[list["Clip"]] = relationship(
        back_populates="track", passive_deletes=True, order_by="(Clip.start_tick, Clip.id)"
    )


class Clip(Base):
    """플레이리스트 위의 오디오 조각 하나. 오디오를 복사하지 않고 스템의 한 구간을 '참조'한다.

    - 타임라인 위치: start_tick (박자 단위, PPQ 기준)
    - 원본 구간: offset_frames부터 length_frames만큼 (샘플 단위)
    """

    __tablename__ = "clips"
    __table_args__ = (
        CheckConstraint("start_tick >= 0", name="ck_clips_start_tick"),
        CheckConstraint("offset_frames >= 0", name="ck_clips_offset_frames"),
        CheckConstraint("length_frames > 0", name="ck_clips_length_frames"),
        CheckConstraint(
            "stretch_mode IN ('none', 'resample', 'stretch')", name="ck_clips_stretch_mode"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), index=True)
    stem_id: Mapped[int] = mapped_column(ForeignKey("stems.id", ondelete="CASCADE"), index=True)

    start_tick: Mapped[int] = mapped_column(BigInteger)
    offset_frames: Mapped[int] = mapped_column(BigInteger, default=0)
    length_frames: Mapped[int] = mapped_column(BigInteger)
    stretch_mode: Mapped[str] = mapped_column(String(16), default=StretchMode.NONE.value)

    track: Mapped[Track] = relationship(back_populates="clips")
    stem: Mapped[Stem] = relationship()
