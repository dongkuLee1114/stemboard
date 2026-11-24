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


class StemDirectInit(BaseModel):
    """브라우저 직접 업로드 1단계: 브라우저가 파일을 읽어서 알아낸 정보"""

    filename: str = Field(min_length=1, max_length=1000)
    size_bytes: int = Field(gt=44)  # WAV 헤더(44바이트)보다는 커야 함
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    sample_rate: int = Field(gt=0, le=768000)
    channels: int = Field(ge=1, le=32)
    frames: int = Field(ge=0)
    subtype: str = Field(min_length=1, max_length=20)
    bpm: float | None = Field(default=None, gt=0, le=999)


class StemDirectComplete(StemDirectInit):
    """2단계(올린 뒤): 같은 정보 + 브라우저가 계산한 파형 피크 (int8 바이트열을 base64로)"""

    peaks: str | None = Field(default=None, max_length=8_000_000)


class DirectUploadTicket(BaseModel):
    """upload: url로 PUT한 뒤 complete를 부른다 / exists: 같은 내용이 이미 있어서 바로 complete /
    server: 이 서버는 직접 업로드를 못 하니(로컬 저장소) 예전처럼 서버로 올린다"""

    mode: Literal["upload", "exists", "server"]
    url: str | None = None
    headers: dict[str, str] = {}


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
    master_gain_db: float | None = Field(default=None, ge=-60, le=6)
    # 아래는 링 모듈레이션 설정 (Pro 전용)
    rm_on: bool | None = None
    rm_mix: float | None = Field(default=None, ge=0, le=1)
    rm_drive_db: float | None = Field(default=None, ge=0, le=24)
    rm_lpf_hz: float | None = Field(default=None, ge=20, le=20000)
    rm_attack_ms: float | None = Field(default=None, ge=0, le=100)
    rm_release_ms: float | None = Field(default=None, ge=0, le=1000)


RING_MOD_FIELDS = {"rm_on", "rm_mix", "rm_drive_db", "rm_lpf_hz", "rm_attack_ms", "rm_release_ms"}


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    bpm: float
    time_sig_num: int
    time_sig_den: int
    master_gain_db: float
    rm_on: bool
    rm_mix: float
    rm_drive_db: float
    rm_lpf_hz: float
    rm_attack_ms: float
    rm_release_ms: float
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
    pitch_semitones: float


# 피치 범위 (반음). 두 옥타브 위아래
PITCH_LIMIT = 24


class ClipCreate(BaseModel):
    stem_id: int
    start_tick: int = Field(ge=0)
    offset_frames: int = Field(default=0, ge=0)
    # 안 보내면 offset부터 스템 끝까지
    length_frames: int | None = Field(default=None, gt=0)
    stretch_mode: StretchModeName = "none"
    pitch_semitones: float = Field(default=0, ge=-PITCH_LIMIT, le=PITCH_LIMIT)


class ClipUpdate(BaseModel):
    """보낸 필드만 바꾼다. track_id를 바꾸면 다른 트랙으로 이동."""

    track_id: int | None = None
    start_tick: int | None = Field(default=None, ge=0)
    offset_frames: int | None = Field(default=None, ge=0)
    length_frames: int | None = Field(default=None, gt=0)
    stretch_mode: StretchModeName | None = None
    pitch_semitones: float | None = Field(default=None, ge=-PITCH_LIMIT, le=PITCH_LIMIT)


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


class StemsDeleted(BaseModel):
    """전체 삭제 결과: 지운 개수"""

    stems: int
    clips: int
    tracks: int


# ---------- 이펙트 ----------

EffectTypeName = Literal["eq", "compressor", "delay", "reverb"]


EQ_BAND_COUNT = 8

EqBandType = Literal["low_cut", "low_shelf", "peak", "notch", "high_shelf", "high_cut"]


class EqBand(BaseModel):
    """파라메트릭 EQ의 밴드 하나"""

    model_config = ConfigDict(extra="forbid")

    on: bool = True
    type: EqBandType = "peak"
    freq_hz: float = Field(default=1000, ge=20, le=20000)
    gain_db: float = Field(default=0, ge=-18, le=18)  # Peak·Shelf에서만 쓰임
    q: float = Field(default=1, ge=0.1, le=18)  # Shelf에서는 안 쓰임


def default_eq_bands() -> list[EqBand]:
    """처음 넣었을 때의 8밴드. 게인이 0이라 켜져 있어도 소리는 그대로이고, 컷 밴드는 꺼져 있다."""
    layout = [
        ("low_cut", 30, False, 0.71),
        ("low_shelf", 80, True, 0.71),
        ("peak", 200, True, 1),
        ("peak", 500, True, 1),
        ("peak", 1500, True, 1),
        ("peak", 4000, True, 1),
        ("high_shelf", 10000, True, 0.71),
        ("high_cut", 18000, False, 0.71),
    ]
    return [EqBand(on=on, type=t, freq_hz=f, q=q) for t, f, on, q in layout]


class EqParams(BaseModel):
    """8밴드 파라메트릭 EQ. 밴드는 항상 8개 (바꿀 때도 8개 전부 보낸다)"""

    model_config = ConfigDict(extra="forbid")

    bands: list[EqBand] = Field(
        default_factory=default_eq_bands, min_length=EQ_BAND_COUNT, max_length=EQ_BAND_COUNT
    )


class CompressorParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    threshold_db: float = Field(default=-24, ge=-60, le=0)
    ratio: float = Field(default=4, ge=1, le=20)
    attack_ms: float = Field(default=3, ge=0, le=1000)
    release_ms: float = Field(default=250, ge=10, le=1000)
    knee_db: float = Field(default=6, ge=0, le=40)
    makeup_db: float = Field(default=0, ge=0, le=24)


# 딜레이 시간: 박자 단위 (D = 점음표 ×1.5, T = 셋잇단 ×2/3) 또는 ms(free)
DelayTime = Literal[
    "1/1", "1/2", "1/2D", "1/2T", "1/4", "1/4D", "1/4T", "1/8", "1/8D", "1/8T", "1/16", "1/16D", "1/16T", "1/32", "free"
]


class DelayParams(BaseModel):
    """딜레이. 시간은 프로젝트 BPM에 맞추거나(기본) ms로 직접 정한다"""

    model_config = ConfigDict(extra="forbid")

    time: DelayTime = "1/8D"
    time_ms: float = Field(default=375, ge=10, le=2000)  # time이 free일 때만 쓴다
    feedback_pct: float = Field(default=40, ge=0, le=95)  # 100이면 끝없이 커지므로 95까지
    ping_pong: bool = False
    low_cut_hz: float = Field(default=100, ge=20, le=2000)  # 반복될수록 저음을 깎는다 (20 = 끔)
    high_cut_hz: float = Field(default=8000, ge=1000, le=20000)  # 반복될수록 고음을 깎는다 (20000 = 끔)
    mix_pct: float = Field(default=30, ge=0, le=100)


class ReverbParams(BaseModel):
    """virtualSpacer (Dankidz의 VST3 리버브를 웹으로 옮긴 것). 기본값은 원본 플러그인의 기본값.
    원본은 0~1 값을 쓰고, 여기서는 화면에 보이는 단위로 저장한다 (브라우저가 0~1로 바꿔서 계산)."""

    model_config = ConfigDict(extra="forbid")

    room_size_pct: float = Field(default=50, ge=0, le=100)
    decay_s: float = Field(default=0.864, ge=0.4, le=12)  # 원본: 0.4 + d² × 11.6
    pre_delay_ms: float = Field(default=0, ge=0, le=200)
    low_cut_hz: float = Field(default=20, ge=20, le=500)
    high_cut_hz: float = Field(default=20000, ge=3000, le=20000)
    width_pct: float = Field(default=100, ge=0, le=200)  # 0 = 잔향이 모노, 100 = 그대로, 200 = 두 배로 넓게
    early_late_pct: float = Field(default=50, ge=0, le=100)  # 0 = 초기 반사만, 100 = 잔향 꼬리만
    mix_pct: float = Field(default=50, ge=0, le=100)


EFFECT_PARAMS: dict[str, type[BaseModel]] = {
    "eq": EqParams,
    "compressor": CompressorParams,
    "delay": DelayParams,
    "reverb": ReverbParams,
}


class EffectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    track_id: int
    position: int
    type: EffectTypeName
    enabled: bool
    params: dict


class EffectCreate(BaseModel):
    type: EffectTypeName
    # 안 보내면 기본값. 보낸 값만 기본값 위에 덮어쓴다
    params: dict = Field(default_factory=dict)


class EffectUpdate(BaseModel):
    enabled: bool | None = None
    # 보낸 값만 바꾼다 (나머지는 그대로)
    params: dict | None = None


class EffectOrder(BaseModel):
    """트랙의 이펙트 id를 원하는 순서대로 전부"""

    ids: list[int]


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
    sidechain: bool
    ring_mod: bool
    clips: list[ClipOut]
    effects: list[EffectOut]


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
    # 링 모듈레이션 사이드체인 (Pro 전용)
    sidechain: bool | None = None
    ring_mod: bool | None = None


SIDECHAIN_FIELDS = {"sidechain", "ring_mod"}


class TrackStateChange(BaseModel):
    """여러 트랙을 한 번에 바꿀 때 한 트랙분 (솔로 = 여러 트랙의 켜짐/꺼짐이 동시에 바뀜)"""

    id: int
    muted: bool | None = None
    locked: bool | None = None


# ---------- 메모 ----------

LangCode = Literal["ko", "en", "ja"]


class MemoTranslationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    lang: LangCode
    text: str


class MemoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    track_id: int | None
    tick: int
    author: str
    text: str
    todo: bool
    done: bool
    created_at: datetime
    updated_at: datetime
    # 지금 내용 기준으로 이미 해 둔 번역 (다시 열어도 바로 보이게)
    translations: list[MemoTranslationOut] = Field(validation_alias="current_translations")


class MemoCreate(BaseModel):
    tick: int = Field(ge=0)
    track_id: int | None = None
    # 예전 화면 호환용: 보내도 무시한다. 작성자는 로그인한 계정 이름
    author: str | None = Field(default=None, max_length=40)
    text: str = Field(min_length=1, max_length=2000)
    todo: bool = False


class MemoUpdate(BaseModel):
    """보낸 값만 바꾼다. track_id는 null을 보내면 '프로젝트 전체 메모'로"""

    tick: int | None = Field(default=None, ge=0)
    track_id: int | None = None
    text: str | None = Field(default=None, min_length=1, max_length=2000)
    todo: bool | None = None
    done: bool | None = None


class TranslateRequest(BaseModel):
    target: LangCode


class TranslationResult(BaseModel):
    memo_id: int
    lang: LangCode
    text: str
    # True면 저장해 둔 번역을 그대로 돌려준 것 (Gemini를 부르지 않음)
    cached: bool


class ProjectSummary(BaseModel):
    """프로젝트 목록의 한 줄"""

    id: int
    name: str
    # owner: 내가 만든 프로젝트 / member: 공유 링크로 들어온 프로젝트
    role: Literal["owner", "member"]
    owner_name: str | None
    bpm: float
    stem_count: int
    track_count: int
    memo_count: int
    created_at: datetime
    updated_at: datetime


class ShareLink(BaseModel):
    """공유 링크에 붙는 키 (/p/{project_id}?share={token})"""

    project_id: int
    token: str


class JoinRequest(BaseModel):
    token: str = Field(min_length=10, max_length=64)


class ViewerOut(BaseModel):
    user_id: int
    display_name: str


class LiveState(BaseModel):
    """실시간 동기화: 프로젝트 지문(version)과 지금 보고 있는 사람들.
    보낸 since가 지금 version과 다르면(누군가 바꿨으면) 전체 프로젝트도 함께 보낸다"""

    version: str
    viewers: list[ViewerOut]
    project: "ProjectDetail | None" = None


class ProjectDetail(ProjectOut):
    """프로젝트를 열 때 한 번에 받는 전체 정보 (스템, 트랙, 클립, 메모)."""

    stems: list[StemOut]
    tracks: list[TrackOut]
    memos: list[MemoOut]


LiveState.model_rebuild()
