# Stemboard

서로 다른 나라와 시간대의 프로듀서가 함께 곡을 만드는 웹 기반 DAW입니다.
스템(WAV)을 올려 플레이리스트에 배치하고, 이펙트를 걸고, 번역되는 메모로 작업을 넘겨받을 수 있습니다.

<!-- 화면 캡처를 docs/screenshot.png 로 넣은 뒤 아래 줄의 주석을 해제하세요.
![Stemboard 플레이리스트 화면](docs/screenshot.png)
-->

## 주요 기능

- **플레이리스트 편집**: 클립 배치, 자르기, 복사, 다중 선택, 실행 취소/다시 실행
- **타임 스트레치와 피치**: 피치를 유지한 채 길이를 바꾸는 WSOLA 방식
- **이펙트**: EQ(실시간 스펙트럼), 컴프레서, 딜레이, 리버브
- **링 모듈레이션 사이드체인(RMSC)**: 킥 같은 트랙의 파형만큼 다른 트랙의 볼륨을 샘플 단위로 비움
- **메모와 번역**: 타임라인에 붙이는 메모를 한국어, 영어, 일본어로 번역(Gemini)
- **협업**: 공유 링크, 접속자 표시, 2초 간격 변경 사항 동기화
- **내보내기**: 재생과 같은 오디오 그래프로 믹스를 오프라인 렌더링
- **요금제별 제한**: Free/Pro에 따라 업로드 포맷과 사용 가능한 기능을 서버에서 제한

## 구조

```mermaid
flowchart LR
    subgraph B[브라우저]
        UI[React 화면] --> AE[Web Audio 엔진<br/>이펙트 · RMSC · 믹스]
    end
    UI -- REST API --> API[FastAPI]
    API --> DB[(PostgreSQL)]
    API -- 메모 번역 --> G[Gemini API]
    API -. 서명된 주소 발급 .-> UI
    UI -- 스템 직접 업로드/다운로드 --> R2[(Cloudflare R2)]
```

## 구현 포인트

**스템 직접 업로드**
큰 WAV 파일이 서버를 거치면 느려서, 서버는 요금제 규칙만 확인하고 서명된 주소를 발급합니다. 파일은 브라우저가 R2로 바로 올립니다. 실패하면 서버를 거치는 방식으로 자동 전환합니다.

**C++ 리버브를 웹으로 이식**
직접 만든 VST3 플러그인 [virtualSpacer](https://github.com/dongkuLee1114/virtualSpacer)를 AudioWorklet으로 옮겼습니다. 원본 C++ 코드로 만든 기준 출력과 웹 버전의 출력을 테스트에서 비교합니다.

**원본을 건드리지 않는 편집**
클립은 스템의 위치와 구간만 저장합니다. 자르거나 복사해도 오디오 파일은 바뀌거나 늘어나지 않습니다.

**계정과 권한**
비밀번호는 Argon2로, 세션 토큰은 해시로 저장합니다. 권한이 없는 프로젝트는 404로 응답해 존재 여부도 드러나지 않습니다.

## 기술 스택

| 영역 | 사용 기술 |
|---|---|
| 프론트엔드 | React 19, TypeScript, Vite, Web Audio API, AudioWorklet |
| 백엔드 | Python 3.13, FastAPI, SQLAlchemy, Alembic |
| 데이터 | PostgreSQL 17, Cloudflare R2 |
| 배포 | Docker, Render, Neon |
| 테스트 | pytest, Vitest |

## 로컬에서 실행하기 (Windows PowerShell)

필요한 것: Docker, Python 3.13, Node.js 22

```powershell
# 1. DB
docker compose up -d

# 2. 백엔드 (http://127.0.0.1:8000)
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
Copy-Item .env.example .env
alembic upgrade head
python -m app.accounts create <아이디> "<비밀번호>" --plan pro
uvicorn app.main:app --reload

# 3. 프론트엔드 (새 터미널)
cd frontend
npm ci
npm run dev
```

메모 번역을 쓰려면 `backend/.env`에 `GEMINI_API_KEY`를 넣어야 합니다. 배포 방법은 [DEPLOY.md](DEPLOY.md)에 있습니다.

## 테스트

백엔드 413개, 프론트엔드 310개의 테스트가 있습니다.

```powershell
docker compose exec db createdb -U webdaw webdaw_test   # 처음 한 번만
cd backend
pytest

cd ../frontend
npm test
```

## 참고

학술제 시연을 위해 만든 프로젝트이며 실제 서비스로 운영하지 않습니다. 요금제도 시연용이라 결제 기능은 없습니다.
