from dataclasses import dataclass
from typing import BinaryIO

import soundfile as sf

# 일반 WAV와 확장 헤더 WAV(WAVE_FORMAT_EXTENSIBLE). DAW가 24비트·float를 뽑을 때 후자를 자주 씀
WAV_FORMATS = {"WAV", "WAVEX"}


class InvalidAudioError(ValueError):
    pass


@dataclass(frozen=True)
class AudioInfo:
    sample_rate: int
    channels: int
    frames: int
    subtype: str  # PCM_16, PCM_24, PCM_32, FLOAT, DOUBLE ...

    @property
    def duration_sec(self) -> float:
        return self.frames / self.sample_rate


def probe(file: BinaryIO) -> AudioInfo:
    """파일 헤더만 읽어 오디오 정보를 반환한다. 읽은 뒤 파일 위치는 처음으로 되돌린다."""
    try:
        info = sf.info(file)
    except sf.SoundFileError as e:
        raise InvalidAudioError("오디오 파일을 읽을 수 없습니다") from e
    finally:
        file.seek(0)

    if info.format not in WAV_FORMATS:
        raise InvalidAudioError(f"WAV 파일만 업로드할 수 있습니다 (현재 {info.format})")

    return AudioInfo(
        sample_rate=info.samplerate,
        channels=info.channels,
        frames=info.frames,
        subtype=info.subtype,
    )