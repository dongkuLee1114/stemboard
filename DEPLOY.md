# Stemboard 배포 메모

| 역할 | 서비스 | 설정 위치 |
|---|---|---|
| 서버 + 화면 | Render (Docker, Singapore, Free) | `render.yaml`, `Dockerfile` |
| DB | Neon Postgres (Singapore) | Render 환경변수 `DATABASE_URL` |
| 오디오 파일 | Cloudflare R2 버킷 `stemboard-audio` (APAC) | Render 환경변수 `R2_*` |
| 메모 번역 | Gemini | Render 환경변수 `GEMINI_API_KEY` |

- `main`에 push하면 Render가 자동으로 다시 빌드·배포한다 (5~10분).
- 서버가 켜질 때 `alembic upgrade head`가 먼저 실행된다 (DB 구조 자동 갱신).
- 비밀값은 GitHub에 올리지 않는다. Render 화면 → 서비스 → Environment에서만 관리한다.
- 접근: 로그인 계정 (회원가입 화면 없음). 계정은 명령어로 만든다:
  ```powershell
  cd backend
  $env:DATABASE_URL = "<Neon 주소>"
  python -m app.accounts create <아이디> "<비밀번호>" --plan free
  python -m app.accounts create <아이디> "<비밀번호>" --plan pro
  python -m app.accounts list
  Remove-Item Env:DATABASE_URL
  ```
  같은 아이디로 다시 create하면 비밀번호·플랜이 바뀌고, 그 계정의 기존 로그인은 끊긴다.
- 프로젝트는 만든 계정의 것. 다른 계정은 '링크 복사'로 만든 공유 링크(`/p/{id}?share=<키>`)로 들어와야 하고,
  한 번 들어오면 그 사람 목록의 '공유받은 프로젝트'에 남는다. 주인만 지울 수 있다.
- 로그인 기능 전에 만든 프로젝트는 주인이 없어서 아무에게도 안 보인다 → `python -m app.accounts claim <아이디>`

## 스템 업로드 흐름

1. 브라우저가 WAV를 읽어서 포맷·해시·파형을 계산한다 (`frontend/src/wav.ts`).
2. 서버(`POST /api/projects/{id}/stems/direct`)가 플랜 규칙을 확인하고, R2에 올릴 서명된 주소(1시간 유효)를 준다.
3. 브라우저가 파일을 **R2에 바로** PUT 한다 (서버를 거치지 않음 → 빠름).
4. 서버(`.../stems/direct/complete`)가 크기·WAV 헤더를 확인하고 기록한다.

3번이 실패하면(예: R2 CORS 미설정) 자동으로 예전 방식(서버 경유)으로 올린다. 느리지만 동작은 한다.
로컬 개발(`STORAGE_BACKEND=local`)에서는 항상 예전 방식이다.

## 스템 받기 (재생)

- 올린 사람: 방금 올린 파일을 브라우저가 그대로 다시 써서(다운로드 없음) 배치·재생이 바로 된다.
- 다른 브라우저: `/api/stems/{id}/audio`가 R2 다운로드 주소로 넘겨준다(307). 파일 내용이 바뀌지 않는 구조라 브라우저가 영구 캐시한다.
- R2에서 못 받으면(CORS에 GET이 없는 등) 자동으로 `?via=server`(서버 경유)로 다시 받는다.

## R2 CORS (업로드 PUT · 다운로드 GET)

Cloudflare → R2 → `stemboard-audio` → Settings → CORS Policy:

```json
[
  {
    "AllowedOrigins": ["https://<Render 주소>.onrender.com"],
    "AllowedMethods": ["GET", "PUT"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

## 무료 플랜 주의

- 15분 동안 접속이 없으면 서버가 잠든다. 다음 첫 접속은 1분 가까이 걸린다 → 시연 5분 전에 한 번 접속해 둘 것.

## 이펙트

EQ · Compressor · Delay · virtualSpacer(리버브)는 모두 브라우저에서 계산한다 (서버는 설정값만 저장).
virtualSpacer는 원본 VST3 C++ 코드를 옮긴 것이고, `tools/virtualspacer-reference/`로 원본과 비교할 수 있다.
