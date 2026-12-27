"""vault"""

from alembic import op
import sqlalchemy as sa


revision = 'd5f8a27c4e10'
down_revision = 'c93e05b1f7d2'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('vault',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('key_id', sa.String(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )


def downgrade() -> None:
    op.drop_table('vault')
