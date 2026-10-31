"""add projects

Revision ID: 0fa202240b2c
Revises: d23df3159556
Create Date: 2026-10-31 21:21:30.708293

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0fa202240b2c'
down_revision: Union[str, Sequence[str], None] = 'd23df3159556'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "projects",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("bpm", sa.Float(), nullable=False),
        sa.Column("time_sig_num", sa.Integer(), nullable=False),
        sa.Column("time_sig_den", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("bpm > 0 AND bpm <= 999", name="ck_projects_bpm_range"),
        sa.CheckConstraint("time_sig_num BETWEEN 1 AND 32", name="ck_projects_time_sig_num"),
        sa.CheckConstraint("time_sig_den IN (1, 2, 4, 8, 16, 32)", name="ck_projects_time_sig_den"),
        sa.PrimaryKeyConstraint("id"),
    )

    op.add_column("stems", sa.Column("bpm", sa.Float(), nullable=True))
    op.create_check_constraint("ck_stems_bpm_range", "stems", "bpm IS NULL OR (bpm > 0 AND bpm <= 999)")

    # project_id는 필수 컬럼이지만, 이미 프로젝트 없이 올라간 스템이 있을 수 있다.
    # 1) 우선 비어 있어도 되는 컬럼으로 추가하고
    op.add_column("stems", sa.Column("project_id", sa.Integer(), nullable=True))

    # 2) 기존 스템이 있으면 'Imported' 프로젝트를 하나 만들어 모두 연결한 뒤
    conn = op.get_bind()
    if conn.execute(sa.text("SELECT EXISTS (SELECT 1 FROM stems)")).scalar():
        project_id = conn.execute(
            sa.text(
                "INSERT INTO projects (name, bpm, time_sig_num, time_sig_den) "
                "VALUES ('Imported', 120, 4, 4) RETURNING id"
            )
        ).scalar_one()
        conn.execute(sa.text("UPDATE stems SET project_id = :pid"), {"pid": project_id})

    # 3) 필수 컬럼으로 바꾸고 외래키를 건다
    op.alter_column("stems", "project_id", nullable=False)
    op.create_index(op.f("ix_stems_project_id"), "stems", ["project_id"], unique=False)
    op.create_foreign_key(
        "fk_stems_project_id_projects", "stems", "projects", ["project_id"], ["id"], ondelete="CASCADE"
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint("fk_stems_project_id_projects", "stems", type_="foreignkey")
    op.drop_index(op.f("ix_stems_project_id"), table_name="stems")
    op.drop_column("stems", "project_id")
    op.drop_constraint("ck_stems_bpm_range", "stems", type_="check")
    op.drop_column("stems", "bpm")
    op.drop_table("projects")