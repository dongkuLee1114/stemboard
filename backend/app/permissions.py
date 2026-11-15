"""누가 어떤 프로젝트를 볼 수 있는지.

로그인 확인(auth.get_current_user)이 그 요청의 DB 세션에 '지금 계정'을 붙여 두고(db.info),
프로젝트를 불러오는 함수들(get_project_or_404 등)이 여기서 확인한다.
볼 수 없는 프로젝트는 '없음(404)'으로 답한다 → 번호를 바꿔 넣어 남의 프로젝트가 있는지도 알 수 없게.
"""

from sqlalchemy.orm import Session

from app.models import Project, ProjectMember, User

_KEY = "stemboard_user"


def bind_user(db: Session, user: User) -> None:
    db.info[_KEY] = user


def acting_user(db: Session) -> User | None:
    return db.info.get(_KEY)


def is_owner(db: Session, project: Project) -> bool:
    user = acting_user(db)
    return user is not None and project.owner_id == user.id


def can_access(db: Session, project: Project) -> bool:
    """주인이거나, 공유 링크로 들어온 적이 있는 계정"""
    user = acting_user(db)
    if user is None:
        return False
    if project.owner_id == user.id:
        return True
    return db.get(ProjectMember, (project.id, user.id)) is not None
