import io

import numpy as np
import pytest
import soundfile as sf

from app.audio import AudioInfo, InvalidAudioError, probe
from app.plans import Plan, PlanLimitError, check_upload


def make_audio(sr=44100, subtype="PCM_24", channels=2, seconds=0.1, fmt="WAV"):
    """테스트용 무음 오디오를 메모리에 만든다 (디스크에 파일을 남기지 않음)."""
    frames = int(sr * seconds)
    buf = io.BytesIO()
    sf.write(buf, np.zeros((frames, channels), dtype="float32"), sr, subtype=subtype, format=fmt)
    buf.seek(0)
    return buf


# ---------- probe: 헤더 읽기 ----------

def test_probe_reads_wav_header():
    info = probe(make_audio(sr=48000, subtype="PCM_24", channels=2, seconds=0.5))
    assert info.sample_rate == 48000
    assert info.channels == 2
    assert info.subtype == "PCM_24"
    assert info.frames == 24000
    assert info.duration_sec == pytest.approx(0.5)


def test_probe_accepts_extensible_wav():
    info = probe(make_audio(subtype="FLOAT", fmt="WAVEX"))
    assert info.subtype == "FLOAT"


def test_probe_rewinds_file():
    buf = make_audio()
    probe(buf)
    assert buf.tell() == 0


def test_probe_rejects_garbage():
    with pytest.raises(InvalidAudioError):
        probe(io.BytesIO(b"this is not audio"))


def test_probe_rejects_non_wav():
    with pytest.raises(InvalidAudioError):
        probe(make_audio(fmt="FLAC", subtype="PCM_16"))


# ---------- check_upload: 플랜 정책 ----------

def info(sr, subtype):
    return AudioInfo(sample_rate=sr, channels=2, frames=sr, subtype=subtype)


@pytest.mark.parametrize("sr, subtype", [(44100, "PCM_16"), (44100, "PCM_24")])
def test_free_allows(sr, subtype):
    check_upload(info(sr, subtype), Plan.FREE)


@pytest.mark.parametrize(
    "sr, subtype",
    [(48000, "PCM_24"), (96000, "PCM_24"), (44100, "FLOAT"), (44100, "PCM_32"), (192000, "FLOAT")],
)
def test_free_rejects(sr, subtype):
    with pytest.raises(PlanLimitError):
        check_upload(info(sr, subtype), Plan.FREE)


@pytest.mark.parametrize(
    "sr, subtype",
    [(44100, "PCM_16"), (48000, "PCM_24"), (96000, "PCM_32"), (192000, "FLOAT")],
)
def test_pro_allows(sr, subtype):
    check_upload(info(sr, subtype), Plan.PRO)


@pytest.mark.parametrize("sr, subtype", [(384000, "FLOAT"), (44100, "DOUBLE")])
def test_pro_rejects(sr, subtype):
    with pytest.raises(PlanLimitError):
        check_upload(info(sr, subtype), Plan.PRO)