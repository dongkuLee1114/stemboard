import hashlib
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    String,
    UniqueConstraint,
    false,
    func,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

PPQ = 960  # 1박(4분음표) = 960틱. 클립의 타임라인 위치 단위


MAX_EFFECTS_PER_TRACK = 10  # FL Studio 믹서 슬롯 수와 같게


class EffectType(StrEnum):
    EQ = "eq"
    COMPRESSOR = "compressor"
    DELAY = "delay"
    REVERB = "reverb"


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

    # 마스터 볼륨 (모든 트랙이 합쳐진 뒤)
    master_gain_db: Mapped[float] = mapped_column(Float, default=0.0, server_default="0")

    # 링 모듈레이션 사이드체인 (프로젝트 전체 설정, Pro 전용)
    # SC 트랙들의 소리(모듈레이터)를 RM 트랙들의 소리에 곱한다
    rm_on: Mapped[bool] = mapped_column(default=True, server_default=true())
    rm_mix: Mapped[float] = mapped_column(Float, default=1.0, server_default="1")  # 0 ~ 1 (Dry/Wet)
    rm_drive_db: Mapped[float] = mapped_column(Float, default=0.0, server_default="0")  # 모듈레이터 크기
    rm_lpf_hz: Mapped[float] = mapped_column(Float, default=20000.0, server_default="20000")  # 모듈레이터를 부드럽게
    # 정류한 SC에 거는 엔벨로프 (0이면 즉시 = 순수 RMSC)
    rm_attack_ms: Mapped[float] = mapped_column(Float, default=0.0, server_default="0")
    rm_release_ms: Mapped[float] = mapped_column(Float, default=0.0, server_default="0")

    # 만든 계정. 다른 계정은 공유 링크로 들어와야(project_members) 볼 수 있다
    # (로그인 기능 전에 만든 프로젝트는 비어 있음 → python -m app.accounts claim 으로 주인 지정)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True, default=None)
    # 링크 공유 키 (처음 '링크 복사'를 누를 때 만든다. 추측할 수 없는 무작위 문자열)
    share_token: Mapped[str | None] = mapped_column(String(64), unique=True, default=None)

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
    memos: Mapped[list["Memo"]] = relationship(
        back_populates="project", passive_deletes=True, order_by="(Memo.tick, Memo.id)"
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
    # SC: 이 트랙의 소리를 링 모듈레이터 입력으로 보낸다 (볼륨·뮤트와 상관없이, 페이더 앞에서)
    sidechain: Mapped[bool] = mapped_column(default=False, server_default=false())
    # RM: 이 트랙이 링 모듈레이션을 받는다 (기본은 모든 트랙이 받음)
    ring_mod: Mapped[bool] = mapped_column(default=True, server_default=true())

    project: Mapped[Project] = relationship(back_populates="tracks")
    clips: Mapped[list["Clip"]] = relationship(
        back_populates="track", passive_deletes=True, order_by="(Clip.start_tick, Clip.id)"
    )
    # 위에서 아래 순서로 소리가 통과한다
    effects: Mapped[list["Effect"]] = relationship(
        back_populates="track", passive_deletes=True, order_by="(Effect.position, Effect.id)"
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
        CheckConstraint(
            "pitch_semitones BETWEEN -24 AND 24", name="ck_clips_pitch_semitones"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), index=True)
    stem_id: Mapped[int] = mapped_column(ForeignKey("stems.id", ondelete="CASCADE"), index=True)

    start_tick: Mapped[int] = mapped_column(BigInteger)
    offset_frames: Mapped[int] = mapped_column(BigInteger, default=0)
    length_frames: Mapped[int] = mapped_column(BigInteger)
    stretch_mode: Mapped[str] = mapped_column(String(16), default=StretchMode.NONE.value)
    # 피치 (반음). 길이는 그대로 두고 높이만 바꾼다. 템포 맞춤(resample/stretch)과 함께 쓸 수 있다
    pitch_semitones: Mapped[float] = mapped_column(Float, default=0, server_default="0")

    track: Mapped[Track] = relationship(back_populates="clips")
    stem: Mapped[Stem] = relationship()


class Effect(Base):
    """트랙에 꽂는 이펙트 하나 (EQ, 컴프레서 …). 설정값은 종류마다 달라서 JSON으로 저장한다."""

    __tablename__ = "effects"
    __table_args__ = (
        CheckConstraint("type IN ('eq', 'compressor', 'delay', 'reverb')", name="ck_effects_type"),
        CheckConstraint("position >= 0", name="ck_effects_position"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(default=0)
    type: Mapped[str] = mapped_column(String(32))
    enabled: Mapped[bool] = mapped_column(default=True)
    params: Mapped[dict] = mapped_column(JSON, default=dict)

    track: Mapped[Track] = relationship(back_populates="effects")


class Memo(Base):
    """타임라인 위치에 남기는 메모 (할 일로 표시하면 완료 체크 가능). 공동작업자에게 남기는 쪽지."""

    __tablename__ = "memos"
    __table_args__ = (CheckConstraint("tick >= 0", name="ck_memos_tick"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    # 특정 트랙에 대한 메모면 그 트랙 (트랙을 지우면 프로젝트 전체 메모로 남는다)
    track_id: Mapped[int | None] = mapped_column(ForeignKey("tracks.id", ondelete="SET NULL"))
    tick: Mapped[int] = mapped_column(BigInteger)
    author: Mapped[str] = mapped_column(String(40))
    text: Mapped[str] = mapped_column(String(2000))
    todo: Mapped[bool] = mapped_column(default=False)
    done: Mapped[bool] = mapped_column(default=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    project: Mapped[Project] = relationship(back_populates="memos")
    translations: Mapped[list["MemoTranslation"]] = relationship(
        back_populates="memo", passive_deletes=True, order_by="MemoTranslation.lang"
    )

    @property
    def current_translations(self) -> list["MemoTranslation"]:
        """지금 내용과 같은 원문으로 만든 번역만 (내용을 고치면 예전 번역은 숨긴다)"""
        digest = text_digest(self.text)
        return [t for t in self.translations if t.source_digest == digest]


def text_digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class MemoTranslation(Base):
    """메모 번역 결과. 같은 메모·같은 언어·같은 원문이면 다시 번역하지 않고 이걸 쓴다 (무료 한도 절약)."""

    __tablename__ = "memo_translations"
    __table_args__ = (UniqueConstraint("memo_id", "lang", name="uq_memo_translations_memo_lang"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    memo_id: Mapped[int] = mapped_column(ForeignKey("memos.id", ondelete="CASCADE"), index=True)
    lang: Mapped[str] = mapped_column(String(8))
    source_digest: Mapped[str] = mapped_column(String(64))
    text: Mapped[str] = mapped_column(String(4000))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    memo: Mapped[Memo] = relationship(back_populates="translations")


# ---------- 계정 ----------


class User(Base):
    """로그인 계정. 비밀번호는 원문이 아니라 되돌릴 수 없는 해시(argon2)로만 저장한다."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("plan IN ('free', 'pro')", name="ck_users_plan"),
        CheckConstraint("language IN ('ko', 'en', 'ja')", name="ck_users_language"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # 로그인 아이디 (소문자로 저장)
    username: Mapped[str] = mapped_column(String(40), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    # 화면·메모 작성자에 보이는 이름
    display_name: Mapped[str] = mapped_column(String(40))
    plan: Mapped[str] = mapped_column(String(8), default="free", server_default="free")
    # 선호 언어 (나중에 메모 자동 번역의 기준)
    language: Mapped[str] = mapped_column(String(8), default="ko", server_default="ko")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class LoginSession(Base):
    """로그인 상태 하나 (브라우저 하나). 쿠키에는 무작위 토큰, DB에는 그 해시만 둔다
    → DB가 보여도 남의 로그인을 흉내 낼 수 없다. 로그아웃하면 이 줄을 지운다."""

    __tablename__ = "sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    user: Mapped[User] = relationship()


class ProjectMember(Base):
    """공유 링크로 들어온 계정 (주인이 아닌 공동 작업자). 한 번 들어오면 그 사람 목록에 남는다"""

    __tablename__ = "project_members"

    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

