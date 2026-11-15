"""add reverb effect (virtualSpacer)

이펙트 종류에 'reverb'를 추가한다 (CHECK 제약 조건을 새로 만든다).

Revision ID: e7f1a9c3b6d2
Revises: c4b9e2d17a55
Create Date: 2026-11-16 08:00:00

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'e7f1a9c3b6d2'
down_revision: Union[str, Sequence[str], None] = 'c4b9e2d17a55'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint('ck_effects_type', 'effects', type_='check')
    op.create_check_constraint('ck_effects_type', 'effects', "type IN ('eq', 'compressor', 'delay', 'reverb')")


def downgrade() -> None:
    op.execute("DELETE FROM effects WHERE type = 'reverb'")
    op.drop_constraint('ck_effects_type', 'effects', type_='check')
    op.create_check_constraint('ck_effects_type', 'effects', "type IN ('eq', 'compressor', 'delay')")
