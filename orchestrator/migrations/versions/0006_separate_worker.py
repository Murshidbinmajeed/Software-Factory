"""separate worker"""

from alembic import op
import sqlalchemy as sa


revision = 'f1d6a83b5c27'
down_revision = 'e7b2c94f1a63'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('runner_status',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('seen_at', sa.Float(), nullable=False),
    sa.Column('programs', sa.JSON(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_table('mcp_checks',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('owner_id', sa.Integer(), nullable=False),
    sa.Column('server', sa.String(), nullable=False),
    sa.Column('status', sa.String(), nullable=False),
    sa.Column('tools', sa.JSON(), nullable=False),
    sa.Column('error', sa.Text(), nullable=False),
    sa.Column('created_at', sa.Float(), nullable=False),
    sa.ForeignKeyConstraint(['owner_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_mcp_checks_owner_id', 'mcp_checks', ['owner_id'], unique=False)


def downgrade() -> None:
    op.drop_table('mcp_checks')
    op.drop_table('runner_status')
