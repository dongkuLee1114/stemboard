from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import access
from app.config import settings
from app.db import get_db
from app.routers import effects, memos, projects, stems, tracks

app = FastAPI(title="Stemboard API")
api = APIRouter(prefix="/api")


@api.get("/health")
def health():
    return {"status": "ok"}


@api.get("/health/db")
def health_db(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"database": "ok"}


api.include_router(access.router)
api.include_router(projects.router)
api.include_router(stems.router)
api.include_router(tracks.router)
api.include_router(effects.router)
api.include_router(memos.router)
app.include_router(api)


@app.middleware("http")
async def guard(request: Request, call_next):
    """모든 요청 앞에서: 1) 초대 코드 확인 2) 너무 큰 업로드는 받기 전에 거절"""
    if access.needs_invite(request.url.path) and not access.has_access(request):
        return JSONResponse(
            {"detail": "초대 코드를 입력해주세요", "code": "invite_required"},
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    length = request.headers.get("content-length", "")
    if length.isdigit() and int(length) > settings.max_upload_mb * 1024 * 1024:
        return JSONResponse(
            {"detail": f"파일이 너무 커요 (최대 {settings.max_upload_mb}MB)"},
            status_code=413,  # Content Too Large
        )
    return await call_next(request)


# 해시가 붙은 빌드 파일(assets/index-3f2a.js 등)은 내용이 바뀌면 이름도 바뀐다 → 1년 캐시
IMMUTABLE = "public, max-age=31536000, immutable"
# index.html은 새 배포를 바로 받도록 매번 확인
REVALIDATE = "no-cache"


def mount_frontend(target: FastAPI, dist: Path) -> None:
    """빌드된 프론트엔드(frontend/dist)를 같은 서버에서 보낸다.

    /api 가 아닌 주소는 실제 파일이 있으면 그 파일, 없으면 index.html (화면 안의 주소는 React가 처리).
    """
    root = dist.resolve()
    index = root / "index.html"
    if not index.is_file():
        raise RuntimeError(f"FRONTEND_DIST에 index.html이 없습니다: {root} (frontend에서 npm run build 했는지 확인)")

    # HEAD도 받는다 (접속 확인 도구들이 본문 없이 HEAD로 확인하는 경우)
    @target.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def frontend(path: str):
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")
        file = (root / path).resolve()
        if path and file.is_relative_to(root) and file.is_file():
            cache = IMMUTABLE if path.startswith("assets/") else REVALIDATE
            return FileResponse(file, headers={"Cache-Control": cache})
        return FileResponse(index, headers={"Cache-Control": REVALIDATE})


if settings.frontend_dist:
    mount_frontend(app, settings.frontend_dist)
