from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_plan
from app.models import MAX_EFFECTS_PER_TRACK, Effect
from app.plans import Plan
from app.routers.tracks import bad_request, get_track_or_404
from app.schemas import EFFECT_PARAMS, EffectCreate, EffectOrder, EffectOut, EffectUpdate

router = APIRouter(tags=["effects"])


def require_pro(plan: Plan) -> None:
    # (어떤 트랙·이펙트인지 먼저 확인한 다음에 부른다 → 남의 프로젝트면 플랜과 상관없이 404)
    """이펙트는 Pro 전용. 추가·설정 변경은 막고, 지우기와 순서 바꾸기는 Free도 허용한다."""
    if plan is not Plan.PRO:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "이펙트는 Pro 플랜에서 사용할 수 있습니다")


def validated_params(effect_type: str, params: dict) -> dict:
    """종류별 규칙(범위, 모르는 값 금지)으로 검사하고, 빠진 값은 기본값으로 채운다."""
    try:
        return EFFECT_PARAMS[effect_type](**params).model_dump()
    except ValidationError as e:
        problems = "; ".join(f"{'.'.join(map(str, err['loc']))}: {err['msg']}" for err in e.errors())
        raise HTTPException(422, f"이펙트 설정값이 올바르지 않습니다 ({problems})") from e


def get_effect_or_404(effect_id: int, db: Session) -> Effect:
    effect = db.get(Effect, effect_id)
    if effect is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "이펙트를 찾을 수 없습니다")
    get_track_or_404(effect.track_id, db)  # 볼 수 있는 프로젝트의 이펙트인지
    return effect


def renumber(effects: list[Effect]) -> None:
    for i, effect in enumerate(effects):
        effect.position = i


@router.post(
    "/tracks/{track_id}/effects",
    response_model=EffectOut,
    status_code=status.HTTP_201_CREATED,
)
def create_effect(track_id: int, body: EffectCreate, db: Session = Depends(get_db), plan: Plan = Depends(get_plan)):
    track = get_track_or_404(track_id, db)
    require_pro(plan)
    count = db.scalar(select(func.count()).select_from(Effect).where(Effect.track_id == track.id))
    if count >= MAX_EFFECTS_PER_TRACK:
        raise bad_request(f"트랙 하나에는 이펙트를 {MAX_EFFECTS_PER_TRACK}개까지 넣을 수 있습니다")

    effect = Effect(
        track_id=track.id,
        position=count,  # 맨 아래에 추가
        type=body.type,
        enabled=True,
        params=validated_params(body.type, body.params),
    )
    db.add(effect)
    db.commit()
    db.refresh(effect)
    return effect


@router.patch("/effects/{effect_id}", response_model=EffectOut)
def update_effect(effect_id: int, body: EffectUpdate, db: Session = Depends(get_db), plan: Plan = Depends(get_plan)):
    effect = get_effect_or_404(effect_id, db)
    require_pro(plan)
    changes = body.model_dump(exclude_unset=True)
    if any(v is None for v in changes.values()):
        raise HTTPException(422, "값을 비울 수 없습니다")

    if "params" in changes:
        # 지금 값 위에 보낸 값만 덮어쓰고 전체를 다시 검사
        effect.params = validated_params(effect.type, {**effect.params, **changes["params"]})
    if "enabled" in changes:
        effect.enabled = changes["enabled"]
    db.commit()
    db.refresh(effect)
    return effect


@router.delete("/effects/{effect_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_effect(effect_id: int, db: Session = Depends(get_db)):
    effect = get_effect_or_404(effect_id, db)
    track = effect.track
    db.delete(effect)
    db.flush()
    db.refresh(track)
    renumber(track.effects)  # 빈 자리 없이 0, 1, 2 …
    db.commit()


@router.put("/tracks/{track_id}/effects/order", response_model=list[EffectOut])
def reorder_effects(track_id: int, body: EffectOrder, db: Session = Depends(get_db)):
    track = get_track_or_404(track_id, db)
    by_id = {e.id: e for e in track.effects}
    if sorted(body.ids) != sorted(by_id):
        raise bad_request("이 트랙의 이펙트 전체를 한 번씩 보내야 합니다")
    ordered = [by_id[i] for i in body.ids]
    renumber(ordered)
    db.commit()
    return ordered
