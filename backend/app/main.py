from fastapi import APIRouter, Depends, FastAPI
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db import get_db
from app.routers import effects, memos, projects, stems, tracks

app = FastAPI(title="web-daw API")
api = APIRouter(prefix="/api")


@api.get("/health")
def health():
    return {"status": "ok"}


@api.get("/health/db")
def health_db(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"database": "ok"}


api.include_router(projects.router)
api.include_router(stems.router)
api.include_router(tracks.router)
api.include_router(effects.router)
api.include_router(memos.router)
app.include_router(api)
