import io

import numpy as np
import pytest
import soundfile as sf

from app.peaks import compute_peaks


def wav(data: np.ndarray, sr=44100, subtype="PCM_24") -> io.BytesIO:
    buf = io.BytesIO()
    sf.write(buf, data.astype("float32"), sr, subtype=subtype, format="WAV")
    buf.seek(0)
    return buf


def decode(raw: bytes) -> np.ndarray:
    return np.frombuffer(raw, dtype=np.int8).reshape(-1, 2)  # [[min, max], ...]


def test_peak_count_and_rounding_up():
    # 1000샘플 / 256 = 3.9 → 피크 4개 (마지막 조각 포함)
    peaks = decode(compute_peaks(wav(np.zeros((1000, 2))), samples_per_peak=256))
    assert len(peaks) == 4


def test_silence_is_zero():
    peaks = decode(compute_peaks(wav(np.zeros((4096, 2)))))
    assert np.all(peaks == 0)


def test_min_max_of_sine():
    t = np.arange(44100) / 44100
    sine = 0.5 * np.sin(2 * np.pi * 100 * t)  # 진폭 0.5 → 약 ±64
    peaks = decode(compute_peaks(wav(np.stack([sine, sine], axis=1)), samples_per_peak=4410))
    assert peaks[:, 0].min() == pytest.approx(-64, abs=1)
    assert peaks[:, 1].max() == pytest.approx(64, abs=1)


def test_stereo_is_mixed_to_mono():
    left = np.full(512, 0.8)
    right = np.full(512, 0.0)
    peaks = decode(compute_peaks(wav(np.stack([left, right], axis=1)), samples_per_peak=256))
    assert np.all(peaks == round(0.4 * 127))  # 평균 0.4


def test_clipping_is_bounded():
    peaks = decode(compute_peaks(wav(np.full((512, 1), 1.0), subtype="FLOAT"), samples_per_peak=256))
    assert peaks.max() == 127


def test_large_block_boundary_is_seamless():
    """블록 경계(256*4096 샘플)를 넘는 파일도 피크 개수가 정확해야 한다."""
    frames = 256 * 4096 + 300
    peaks = decode(compute_peaks(wav(np.zeros((frames, 1)), subtype="PCM_16")))
    assert len(peaks) == -(-frames // 256)  # 올림 나눗셈


def test_rewinds_file():
    buf = wav(np.zeros((1000, 2)))
    compute_peaks(buf)
    assert buf.tell() == 0
