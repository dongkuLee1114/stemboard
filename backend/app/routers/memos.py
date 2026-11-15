from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.deps import get_translator
from app.models import Memo, MemoTranslation, Track, User, text_digest
from app.routers.projects import get_project_or_404
from app.schemas import MemoCreate, MemoOut, MemoUpdate, TranslateRequest, TranslationResult
from app.translate import TranslationError, Translator

router = APIRouter(tags=["memos"])


def get_memo_or_404(memo_id: int, db: Session) -> Memo:
    memo = db.get(Memo, memo_id)
    if memo is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "메모를 찾을 수 없습니다")
    get_project_or_404(memo.project_id, db)  # 볼 수 있는 프로젝트의 메모인지
    return memo


def check_track(track_id: int | None, project_id: int, db: Session) -> None:
    if track_id is None:
        return
    track = db.get(Track, track_id)
    if track is None or track.project_id != project_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "이 프로젝트의 트랙이 아닙니다")


@router.post("/projects/{project_id}/memos", response_model=MemoOut, status_code=status.HTTP_201_CREATED)
def create_memo(
    project_id: int, body: MemoCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    project = get_project_or_404(project_id, db)
    check_track(body.track_id, project.id, db)
    memo = Memo(project_id=project.id, **body.model_dump(exclude={"author"}))
    memo.author = user.display_name  # 작성자 = 로그인한 계정
    db.add(memo)
    db.commit()
    db.refresh(memo)
    return memo


@router.patch("/memos/{memo_id}", response_model=MemoOut)
def update_memo(memo_id: int, body: MemoUpdate, db: Session = Depends(get_db)):
    memo = get_memo_or_404(memo_id, db)
    changes = body.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if value is None and field != "track_id":
            raise HTTPException(422, f"{field}는 비울 수 없습니다")
    if "track_id" in changes:
        check_track(changes["track_id"], memo.project_id, db)
    for field, value in changes.items():
        setattr(memo, field, value)
    db.commit()
    db.refresh(memo)
    return memo


@router.delete("/memos/{memo_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_memo(memo_id: int, db: Session = Depends(get_db)):
    db.delete(get_memo_or_404(memo_id, db))
    db.commit()


@router.post("/memos/{memo_id}/translations", response_model=TranslationResult)
def translate_memo(
    memo_id: int,
    body: TranslateRequest,
    db: Session = Depends(get_db),
    translator: Translator | None = Depends(get_translator),
):
    """메모 번역. 같은 내용을 같은 언어로 이미 번역했으면 저장해 둔 것을 돌려준다 (Gemini를 다시 부르지 않음)."""
    memo = get_memo_or_404(memo_id, db)
    digest = text_digest(memo.text)
    saved = db.scalar(
        select(MemoTranslation).where(MemoTranslation.memo_id == memo.id, MemoTranslation.lang == body.target)
    )
    if saved is not None and saved.source_digest == digest:
        return TranslationResult(memo_id=memo.id, lang=body.target, text=saved.text, cached=True)

    if translator is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "번역 키가 설정되지 않았어요. backend/.env에 GEMINI_API_KEY를 넣고 서버를 다시 켜주세요",
        )

    # 번역은 시간이 걸릴 수 있어서, 그동안 DB를 붙잡고 있지 않게 내용만 꺼내 두고 트랜잭션을 끝낸다
    text = memo.text
    db.commit()
    try:
        result = translator.translate(text, body.target)
    except TranslationError as e:
        raise HTTPException(e.status, e.message) from e

    saved = db.scalar(
        select(MemoTranslation).where(MemoTranslation.memo_id == memo_id, MemoTranslation.lang == body.target)
    )
    if saved is None:
        db.add(MemoTranslation(memo_id=memo_id, lang=body.target, source_digest=digest, text=result[:4000]))
    else:
        saved.source_digest = digest
        saved.text = result[:4000]
    db.commit()
    return TranslationResult(memo_id=memo_id, lang=body.target, text=result, cached=False)
