"""ask_passes: USDC payments for unlimited Ask questions

Revision ID: 0009
Revises: 0008
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ask_passes",
        sa.Column("signature", sa.String(length=128), nullable=False),
        sa.Column("wallet", sa.String(length=64), nullable=False),
        sa.Column("usdc", sa.Float(), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("signature"),
    )
    op.create_index("ix_ask_passes_wallet", "ask_passes", ["wallet"])


def downgrade() -> None:
    op.drop_table("ask_passes")
