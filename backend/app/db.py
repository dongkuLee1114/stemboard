from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings

# pre_ping: 쓰기 전에 연결이 살아 있는지 확인 (Neon은 한동안 안 쓰면 DB를 재워서 연결이 끊긴다)
# recycle: 5분 넘은 연결은 새로 만든다
engine = create_engine(settings.database_url, pool_pre_ping=True, pool_recycle=300)
SessionLocal = sessionmaker(bind=engine, autoflush=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
