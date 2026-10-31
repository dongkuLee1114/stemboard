from sqlalchemy import func, select

from app.models import Stem


def make_stem(**overrides) -> Stem:
    values = dict(
        sha256="ab" + "0" * 62,
        storage_key="stems/ab/" + "ab" + "0" * 62 + ".wav",
        original_filename="kick.wav",
        size_bytes=1234,
        sample_rate=44100,
        channels=2,
        frames=44100,
        subtype="PCM_24",
    )
    values.update(overrides)
    return Stem(**values)


def count_stems(db) -> int:
    return db.scalar(select(func.count()).select_from(Stem))


def test_insert_and_read_stem(db):
    db.add(make_stem())
    db.commit()

    stem = db.scalars(select(Stem)).one()
    assert stem.id is not None
    assert stem.original_filename == "kick.wav"
    assert stem.sample_rate == 44100
    assert stem.created_at is not None  # DB가 자동으로 채움


def test_same_content_can_have_multiple_records(db):
    """같은 파일을 두 번 올리면 레코드는 2개, 저장 키는 같다 (오디오는 한 번만 저장)."""
    db.add_all([make_stem(original_filename="a.wav"), make_stem(original_filename="b.wav")])
    db.commit()

    stems = db.scalars(select(Stem)).all()
    assert len(stems) == 2
    assert stems[0].storage_key == stems[1].storage_key


def test_large_values_fit(db):
    """192kHz 32bit float 스템은 frames와 용량이 int32 범위를 넘을 수 있다."""
    db.add(make_stem(sample_rate=192000, subtype="FLOAT", frames=3_000_000_000, size_bytes=24_000_000_000))
    db.commit()
    assert db.scalars(select(Stem)).one().size_bytes == 24_000_000_000


def test_each_test_starts_empty(db):
    """앞 테스트에서 넣은 데이터가 롤백되어 남아 있지 않아야 한다."""
    assert count_stems(db) == 0