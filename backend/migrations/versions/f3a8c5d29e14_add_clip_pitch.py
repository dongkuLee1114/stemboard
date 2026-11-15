"""add clip pitch (semitones)

클립마다 피치(반음)를 둔다. 기존 클립은 0 (그대로).

Revision ID: f3a8c5d29e14
Revises: e7f1a9c3b6d2
Create Date: 2026-11-16 08:45:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'f3a8c5d29e14'
down_revision: Union[str, Sequence[str], None] = 'e7f1a9c3b6d2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('clips', sa.Column('pitch_semitones', sa.Float(), server_default='0', nullable=False))
    op.create_check_constraint('ck_clips_pitch_semitones', 'clips', 'pitch_semitones BETWEEN -24 AND 24')


def downgrade() -> None:
    op.drop_constraint('ck_clips_pitch_semitones', 'clips', type_='check')
    op.drop_column('clips', 'pitch_semitones')
