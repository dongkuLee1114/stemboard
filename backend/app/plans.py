from enum import StrEnum

from app.audio import AudioInfo


class Plan(StrEnum):
    FREE = "free"
    PRO = "pro"


class PlanLimitError(ValueError):
    pass


FREE_SAMPLE_RATES = {44100}
FREE_SUBTYPES = {"PCM_16", "PCM_24"}

PRO_MAX_SAMPLE_RATE = 192000
PRO_SUBTYPES = {"PCM_16", "PCM_24", "PCM_32", "FLOAT"}


def check_upload(info: AudioInfo, plan: Plan) -> None:
    """플랜이 허용하지 않는 파일이면 PlanLimitError를 던진다."""
    if plan is Plan.FREE:
        if info.sample_rate not in FREE_SAMPLE_RATES:
            raise PlanLimitError(
                f"무료 플랜은 44.1kHz WAV만 업로드할 수 있습니다 (현재 {info.sample_rate} Hz)"
            )
        if info.subtype not in FREE_SUBTYPES:
            raise PlanLimitError(
                f"무료 플랜은 16/24비트 PCM만 업로드할 수 있습니다 (현재 {info.subtype})"
            )
        return

    if info.sample_rate > PRO_MAX_SAMPLE_RATE:
        raise PlanLimitError(
            f"최대 {PRO_MAX_SAMPLE_RATE} Hz까지 업로드할 수 있습니다 (현재 {info.sample_rate} Hz)"
        )
    if info.subtype not in PRO_SUBTYPES:
        raise PlanLimitError(f"지원하지 않는 비트뎁스입니다 (현재 {info.subtype})")