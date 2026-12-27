"""key findings"""

from alembic import op
import sqlalchemy as sa


revision = 'c93e05b1f7d2'
down_revision = 'a41c7d20e5b3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('runs', sa.Column('key_findings', sa.JSON(), nullable=False, server_default='[]'))


def downgrade() -> None:
    op.drop_column('runs', 'key_findings')
