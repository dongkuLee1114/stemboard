"""add delay effect

이펙트 종류에 'delay'를 추가한다 (CHECK 제약 조건을 새로 만든다).
autogenerate는 CHECK 제약의 내용 변경을 감지하지 못해서 직접 작성했다.

Revision ID: 5d1e7a3c9b20
Revises: 0ec1015ec008
Create Date: 2026-11-15 13:20:00

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = '5d1e7a3c9b20'
down_revision: Union[str, Sequence[str], None] = '0ec1015ec008'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint('ck_effects_type', 'effects', type_='check')
    op.create_check_constraint('ck_effects_type', 'effects', "type IN ('eq', 'compressor', 'delay')")


def downgrade() -> None:
    # 되돌리면 딜레이가 들어갈 자리가 없어지므로 먼저 지운다
    op.execute("DELETE FROM effects WHERE type = 'delay'")
    op.drop_constraint('ck_effects_type', 'effects', type_='check')
    op.create_check_constraint('ck_effects_type', 'effects', "type IN ('eq', 'compressor')")
