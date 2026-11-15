"""add project owners and sharing

프로젝트의 주인(owner_id), 공유 링크 키(share_token), 링크로 들어온 공동 작업자(project_members).
로그인 기능 전에 만든 프로젝트는 주인이 비어 있다 → python -m app.accounts claim <아이디>

Revision ID: c4b9e2d17a55
Revises: 8e2c4f1a6d37
Create Date: 2026-11-16 07:40:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c4b9e2d17a55'
down_revision: Union[str, Sequence[str], None] = '8e2c4f1a6d37'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('projects', sa.Column('owner_id', sa.Integer(), nullable=True))
    op.add_column('projects', sa.Column('share_token', sa.String(length=64), nullable=True))
    op.create_index(op.f('ix_projects_owner_id'), 'projects', ['owner_id'], unique=False)
    op.create_unique_constraint(op.f('projects_share_token_key'), 'projects', ['share_token'])
    op.create_foreign_key(op.f('projects_owner_id_fkey'), 'projects', 'users', ['owner_id'], ['id'], ondelete='SET NULL')
    op.create_table(
        'project_members',
        sa.Column('project_id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('joined_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('project_id', 'user_id'),
    )
    op.create_index(op.f('ix_project_members_user_id'), 'project_members', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_project_members_user_id'), table_name='project_members')
    op.drop_table('project_members')
    op.drop_constraint(op.f('projects_owner_id_fkey'), 'projects', type_='foreignkey')
    op.drop_constraint(op.f('projects_share_token_key'), 'projects', type_='unique')
    op.drop_index(op.f('ix_projects_owner_id'), table_name='projects')
    op.drop_column('projects', 'share_token')
    op.drop_column('projects', 'owner_id')
