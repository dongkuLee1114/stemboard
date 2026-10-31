import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.models import Project, Stem


def make_project(**overrides) -> Project:
    values = dict(name="Test Project", bpm=128.0)
    values.update(overrides)
    return Project(**values)


def make_stem(project: Project | None, **overrides) -> Stem:
    values = dict(
        project=project,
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


def count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


# ---------- 프로젝트 ----------

def test_project_defaults(db):
    db.add(Project(name="Defaults"))
    db.commit()
    project = db.scalars(select(Project)).one()
    assert project.bpm == 120.0
    assert (project.time_sig_num, project.time_sig_den) == (4, 4)
    assert project.created_at is not None


@pytest.mark.parametrize(
    "overrides",
    [dict(bpm=0), dict(bpm=1000), dict(time_sig_num=0), dict(time_sig_den=3)],
)
def test_project_constraints(db, overrides):
    """API 검증을 우회해도 DB가 이상한 값을 막는다."""
    db.add(make_project(**overrides))
    with pytest.raises(IntegrityError):
        db.commit()


# ---------- 스템 ----------

def test_insert_and_read_stem(db):
    project = make_project()
    db.add(make_stem(project))
    db.commit()

    stem = db.scalars(select(Stem)).one()
    assert stem.project_id == project.id
    assert stem.bpm is None  # BPM은 선택 입력
    assert stem.created_at is not None


def test_stem_requires_project(db):
    db.add(make_stem(project=None))
    with pytest.raises(IntegrityError):
        db.commit()


def test_same_content_can_have_multiple_records(db):
    """같은 파일을 두 번 올리면 레코드는 2개, 저장 키는 같다 (오디오는 한 번만 저장)."""
    project = make_project()
    db.add_all([make_stem(project, original_filename="a.wav"), make_stem(project, original_filename="b.wav")])
    db.commit()

    stems = db.scalars(select(Stem)).all()
    assert len(stems) == 2
    assert stems[0].storage_key == stems[1].storage_key


def test_large_values_fit(db):
    """192kHz 32bit float 스템은 frames와 용량이 int32 범위를 넘을 수 있다."""
    db.add(make_stem(make_project(), sample_rate=192000, subtype="FLOAT", frames=3_000_000_000, size_bytes=24_000_000_000))
    db.commit()
    assert db.scalars(select(Stem)).one().size_bytes == 24_000_000_000


def test_deleting_project_deletes_its_stems(db):
    keep, remove = make_project(name="keep"), make_project(name="remove")
    db.add_all([make_stem(keep), make_stem(remove), make_stem(remove)])
    db.commit()

    db.delete(remove)
    db.commit()
    db.expire_all()
    assert count(db, Stem) == 1


def test_each_test_starts_empty(db):
    """앞 테스트에서 넣은 데이터가 롤백되어 남아 있지 않아야 한다."""
    assert count(db, Project) == 0
    assert count(db, Stem) == 0