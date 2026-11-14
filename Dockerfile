# Stemboard 배포 이미지: 화면(React)을 빌드한 뒤, 그 결과를 FastAPI 서버가 함께 보낸다.
# Render가 GitHub에 push될 때마다 이 파일로 새로 빌드한다.

# ---------- 1단계: 화면 빌드 ----------
FROM node:22-slim AS frontend
WORKDIR /frontend
# 패키지 목록이 안 바뀌면 설치 단계는 캐시를 재사용 (빌드가 빨라짐)
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---------- 2단계: 서버 ----------
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app

COPY backend/requirements.txt ./
RUN pip install -r requirements.txt

COPY backend/ ./
COPY --from=frontend /frontend/dist ./static

# 업로드 중인 파일이 잠깐 머무는 곳 (스템 자체는 R2에 저장)
ENV FRONTEND_DIST=/app/static \
    STORAGE_DIR=/tmp/stemboard-storage

# 관리자(root) 권한 없이 실행
RUN useradd --create-home stemboard && chown -R stemboard /app
USER stemboard

EXPOSE 8000
# 1) DB 구조를 최신으로 (이미 최신이면 아무것도 안 함) 2) 서버 시작
# --proxy-headers: Render 앞단이 https를 처리하므로, 원래 요청이 https였다는 정보를 믿는다 (쿠키 Secure 판단)
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
