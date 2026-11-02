"""replace track solo with locked

Revision ID: 959643f1f67a
Revises: 098c44efbe2f
Create Date: 2026-11-02 14:31:49.468555

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '959643f1f67a'
down_revision: Union[str, Sequence[str], None] = '098c44efbe2f'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """솔로 표시 대신 FL Studio 방식으로: 솔로는 다른 트랙들을 끄는 동작이 되고, 트랙에는 '잠금'만 남긴다."""
    op.add_column(
        "tracks", sa.Column("locked", sa.Boolean(), nullable=False, server_default=sa.false())
    )
    op.drop_column("tracks", "solo")


def downgrade() -> None:
    """Downgrade schema."""
    op.add_column(
        "tracks", sa.Column("solo", sa.Boolean(), nullable=False, server_default=sa.false())
    )
    op.drop_column("tracks", "locked")