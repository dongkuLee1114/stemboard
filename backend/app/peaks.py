"""파형 표시용 피크 데이터.

스템 전체를 브라우저로 보내 디코딩하지 않고도 파형을 그릴 수 있도록,
일정 구간(SAMPLES_PER_PEAK 샘플)마다 최솟값·최댓값만 뽑아 아주 작은 데이터로 만든다.
3분짜리 스템도 수십 KB 정도다.
"""

from typing import BinaryIO

import numpy as np
import soundfile as sf

SAMPLES_PER_PEAK = 256  # 44.1kHz 기준 1초에 약 172개


def compute_peaks(file: BinaryIO, samples_per_peak: int = SAMPLES_PER_PEAK) -> bytes:
    """[min0, max0, min1, max1, ...] 순서의 int8 바이트열을 돌려준다 (-127 ~ 127).

    스테레오 이상은 채널 평균(모노)으로 합친다. 파일은 블록 단위로 읽어서
    192kHz 긴 스템도 메모리를 많이 쓰지 않는다.
    """
    file.seek(0)
    out: list[np.ndarray] = []
    carry = np.empty(0, dtype=np.float32)  # 블록 경계에서 남은 샘플

    for block in sf.blocks(file, blocksize=samples_per_peak * 4096, dtype="float32", always_2d=True):
        mono = np.concatenate([carry, block.mean(axis=1)])
        whole = len(mono) // samples_per_peak * samples_per_peak
        if whole:
            chunks = mono[:whole].reshape(-1, samples_per_peak)
            out.append(np.stack([chunks.min(axis=1), chunks.max(axis=1)], axis=1).ravel())
        carry = mono[whole:]

    if len(carry):  # 마지막 남은 조각도 피크 하나로
        out.append(np.array([carry.min(), carry.max()], dtype=np.float32))

    file.seek(0)
    if not out:
        return b""
    values = np.clip(np.concatenate(out), -1.0, 1.0)
    return np.round(values * 127).astype(np.int8).tobytes()


def peaks_key(digest: str) -> str:
    return f"peaks/{digest[:2]}/{digest}.peaks"
