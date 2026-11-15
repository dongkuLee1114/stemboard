from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_plan, get_storage, require_pro_for
from app.models import Memo, Project, Stem, Track
from app.plans import Plan
from app.schemas import RING_MOD_FIELDS, ProjectCreate, ProjectDetail, ProjectOut, ProjectSummary, ProjectUpdate
from app.storage import Storage

router = APIRouter(prefix="/projects", tags=["projects"])


def get_project_or_404(project_id: int, db: Session) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "프로젝트를 찾을 수 없습니다")
    return project


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(body: ProjectCreate, db: Session = Depends(get_db)):
    project = Project(**body.model_dump())
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


def count_of(model):
    """프로젝트별 개수를 세는 하위 쿼리"""
    return (
        select(func.count()).select_from(model).where(model.project_id == Project.id).correlate(Project).scalar_subquery()
    )


@router.get("", response_model=list[ProjectSummary])
def list_projects(db: Session = Depends(get_db)):
    """프로젝트 목록 (최근에 만든 순). 지금은 초대 코드를 아는 사람끼리 모든 프로젝트를 함께 본다"""
    rows = db.execute(
        select(
            Project.id,
            Project.name,
            Project.bpm,
            count_of(Stem).label("stem_count"),
            count_of(Track).label("track_count"),
            count_of(Memo).label("memo_count"),
            Project.created_at,
            Project.updated_at,
        ).order_by(Project.id.desc())
    ).all()
    return [ProjectSummary(**row._asdict()) for row in rows]


@router.get("/{project_id}", response_model=ProjectDetail)
def read_project(project_id: int, db: Session = Depends(get_db)):
    return get_project_or_404(project_id, db)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: int, body: ProjectUpdate, db: Session = Depends(get_db), plan: Plan = Depends(get_plan)
):
    project = get_project_or_404(project_id, db)
    changes = body.model_dump(exclude_unset=True)
    require_pro_for(RING_MOD_FIELDS, set(changes), plan, "링 모듈레이션")
    for field, value in changes.items():
        if value is None:
            raise HTTPException(422, f"{field}는 비울 수 없습니다")
        setattr(project, field, value)
    db.commit()
    db.refresh(project)
    return project


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: int, db: Session = Depends(get_db), storage: Storage = Depends(get_storage)):
    from app.routers.stems import remove_unused_files  # stems가 이 파일을 쓰므로 여기서 불러온다 (순환 방지)

    project = get_project_or_404(project_id, db)
    # 관계(project.stems)를 불러오지 않고 따로 조회 (불러오면 삭제 때 스템의 project_id를 비우려 해서 실패)
    digests = set(db.scalars(select(Stem.sha256).where(Stem.project_id == project_id)))
    db.delete(project)
    db.commit()
    # 다른 프로젝트가 같은 파일을 쓰지 않으면 저장소(R2)에서도 지운다
    remove_unused_files(digests, db, storage)
