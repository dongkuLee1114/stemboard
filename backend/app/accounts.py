"""계정 만들기·바꾸기 명령어 (회원가입 화면 대신).

    python -m app.accounts create free free --plan free
    python -m app.accounts create pro pro --plan pro --name "Pro 체험"
    python -m app.accounts list
    python -m app.accounts delete free
    python -m app.accounts claim pro      # 주인이 없는 예전 프로젝트(로그인 기능 전에 만든 것)를 pro에게

배포 DB(Neon)에 만들 때는 같은 창에서 DATABASE_URL만 잠깐 Neon 주소로 바꿔서 실행한다.
같은 아이디로 다시 create하면 비밀번호·플랜·이름을 새 값으로 바꾼다.
"""

import argparse
import sys

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.auth import hash_password
from app.db import engine
from app.models import LoginSession, Project, User


def upsert_user(db: Session, username: str, password: str, plan: str, name: str | None, language: str) -> tuple[User, bool]:
    username = username.strip().lower()
    user = db.scalar(select(User).where(User.username == username))
    created = user is None
    if user is None:
        user = User(username=username)
        db.add(user)
    else:
        # 비밀번호·플랜이 바뀌면 이미 로그인해 있던 브라우저도 다시 로그인하게
        db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    user.password_hash = hash_password(password)
    user.plan = plan
    user.display_name = (name or username)[:40]
    user.language = language
    db.commit()
    return user, created


def claim_orphans(db: Session, user: User) -> int:
    """주인이 없는 프로젝트(로그인 기능 전에 만든 것)를 이 계정의 것으로"""
    result = db.execute(update(Project).where(Project.owner_id.is_(None)).values(owner_id=user.id))
    db.commit()
    return result.rowcount


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.accounts", description="Stemboard 계정 관리")
    sub = parser.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create", help="계정 만들기 (이미 있으면 새 값으로 바꿈)")
    c.add_argument("username")
    c.add_argument("password")
    c.add_argument("--plan", choices=["free", "pro"], default="free")
    c.add_argument("--name", help="화면에 보일 이름 (기본: 아이디)")
    c.add_argument("--language", choices=["ko", "en", "ja"], default="ko")
    sub.add_parser("list", help="계정 목록")
    d = sub.add_parser("delete", help="계정 지우기")
    d.add_argument("username")
    c2 = sub.add_parser("claim", help="주인 없는 예전 프로젝트를 이 계정의 것으로")
    c2.add_argument("username")
    args = parser.parse_args(argv)

    with Session(engine) as db:
        if args.cmd == "create":
            user, created = upsert_user(db, args.username, args.password, args.plan, args.name, args.language)
            print(f"{'만듦' if created else '바꿈'}: {user.username} ({user.plan}, 이름 '{user.display_name}')")
        elif args.cmd == "list":
            users = db.scalars(select(User).order_by(User.id)).all()
            if not users:
                print("계정이 없습니다")
            for u in users:
                print(f"{u.id:>3}  {u.username:<20} {u.plan:<5} {u.language}  {u.display_name}")
        elif args.cmd == "delete":
            user = db.scalar(select(User).where(User.username == args.username.strip().lower()))
            if user is None:
                print(f"없는 계정: {args.username}")
                return 1
            db.delete(user)
            db.commit()
            print(f"지움: {user.username}")
        elif args.cmd == "claim":
            user = db.scalar(select(User).where(User.username == args.username.strip().lower()))
            if user is None:
                print(f"없는 계정: {args.username}")
                return 1
            print(f"{claim_orphans(db, user)}개 프로젝트를 {user.username}의 것으로 지정했습니다")
    return 0


if __name__ == "__main__":
    sys.exit(main())
