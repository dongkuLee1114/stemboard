import hashlib
import secrets
import time

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.deps import get_plan, get_storage, require_pro_for
from app.models import Memo, Project, ProjectMember, Stem, Track, User
from app.permissions import can_access, is_owner
from app.presence import presence
from app.plans import Plan
from app.schemas import (
    RING_MOD_FIELDS,
    JoinRequest,
    LiveState,
    ProjectCreate,
    ProjectDetail,
    ProjectOut,
    ProjectSummary,
    ProjectUpdate,
    ShareLink,
)
from app.storage import Storage

router = APIRouter(prefix="/projects", tags=["projects"])


def get_project_or_404(project_id: int, db: Session) -> Project:
    """프로젝트를 불러온다. 없거나 지금 계정이 볼 수 없는 프로젝트면 404 (트랙·클립·스템… 모두 이걸 거친다)"""
    project = db.get(Project, project_id)
    if project is None or not can_access(db, project):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "프로젝트를 찾을 수 없습니다")
    return project


# 틀린 공유 키를 넣으면 잠깐 기다리게 (키를 마구 대입해 보는 것을 느리게)
WRONG_TOKEN_DELAY = 0.7


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(body: ProjectCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = Project(**body.model_dump(), owner_id=user.id)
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
def list_projects(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """내 프로젝트 + 공유 링크로 들어온 프로젝트 (최근에 만든 순). 다른 계정의 프로젝트는 보이지 않는다"""
    owner = User.__table__.alias("owner")
    joined = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)
    rows = db.execute(
        select(
            Project.id,
            Project.name,
            Project.owner_id,
            owner.c.display_name.label("owner_name"),
            Project.bpm,
            count_of(Stem).label("stem_count"),
            count_of(Track).label("track_count"),
            count_of(Memo).label("memo_count"),
            Project.created_at,
            Project.updated_at,
        )
        .outerjoin(owner, owner.c.id == Project.owner_id)
        .where(or_(Project.owner_id == user.id, Project.id.in_(joined)))
        .order_by(Project.id.desc())
    ).all()
    return [
        ProjectSummary(**{k: v for k, v in row._asdict().items() if k != "owner_id"}, role="owner" if row.owner_id == user.id else "member")
        for row in rows
    ]


# ---------- 링크 공유 ----------


@router.post("/{project_id}/share", response_model=ShareLink)
def share_project(project_id: int, db: Session = Depends(get_db)):
    """공유 링크의 키 (없으면 만든다). 이 프로젝트를 볼 수 있는 사람이면 누구나 링크를 복사할 수 있다"""
    project = get_project_or_404(project_id, db)
    if project.share_token is None:
        project.share_token = secrets.token_urlsafe(24)
        db.commit()
    return ShareLink(project_id=project.id, token=project.share_token)


@router.post("/join", response_model=ProjectOut)
def join_project(body: JoinRequest, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """공유 링크로 들어오기: 키가 맞으면 이 계정을 공동 작업자로 등록 (다음부터는 내 목록에 보인다)"""
    project = db.scalar(select(Project).where(Project.share_token == body.token))
    if project is None:
        time.sleep(WRONG_TOKEN_DELAY)
        raise HTTPException(status.HTTP_404_NOT_FOUND, "공유 링크가 맞지 않거나 더 이상 쓸 수 없어요")
    if project.owner_id != user.id and db.get(ProjectMember, (project.id, user.id)) is None:
        db.add(ProjectMember(project_id=project.id, user_id=user.id))
        db.commit()
    return project


@router.delete("/{project_id}/membership", status_code=status.HTTP_204_NO_CONTENT)
def leave_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """공유받은 프로젝트를 내 목록에서 빼기 (프로젝트 자체는 그대로. 링크로 다시 들어올 수 있다)"""
    member = db.get(ProjectMember, (project_id, user.id))
    if member is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "공유받은 프로젝트가 아닙니다")
    db.delete(member)
    db.commit()


@router.get("/{project_id}", response_model=ProjectDetail)
def read_project(project_id: int, db: Session = Depends(get_db)):
    return get_project_or_404(project_id, db)


# ---------- 실시간 동기화 ----------


def project_version(detail: ProjectDetail) -> str:
    """프로젝트 전체 내용의 지문. 클립·트랙·이펙트·메모·스템·설정 중 무엇이든 바뀌면 달라진다"""
    return hashlib.sha256(detail.model_dump_json().encode()).hexdigest()[:20]


@router.get("/{project_id}/live", response_model=LiveState)
def live(
    project_id: int,
    since: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """브라우저가 2초마다 부른다: '나 아직 보고 있어요' + '바뀐 게 있나요?'.
    since(브라우저가 가진 지문)가 지금과 같으면 프로젝트는 빼고 보내서 가볍다"""
    detail = ProjectDetail.model_validate(get_project_or_404(project_id, db))
    version = project_version(detail)
    viewers = presence.touch(project_id, user.id, user.display_name)
    return LiveState(
        version=version,
        viewers=[{"user_id": v.user_id, "display_name": v.display_name} for v in viewers],
        project=None if since == version else detail,
    )


@router.delete("/{project_id}/live", status_code=status.HTTP_204_NO_CONTENT)
def leave_live(project_id: int, user: User = Depends(get_current_user)):
    """프로젝트 화면을 떠남 (접속자 목록에서 바로 빠진다)"""
    presence.leave(project_id, user.id)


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
    if not is_owner(db, project):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "프로젝트는 만든 사람만 지울 수 있어요 (목록에서 빼기는 가능)")
    # 관계(project.stems)를 불러오지 않고 따로 조회 (불러오면 삭제 때 스템의 project_id를 비우려 해서 실패)
    digests = set(db.scalars(select(Stem.sha256).where(Stem.project_id == project_id)))
    db.delete(project)
    db.commit()
    # 다른 프로젝트가 같은 파일을 쓰지 않으면 저장소(R2)에서도 지운다
    remove_unused_files(digests, db, storage)
