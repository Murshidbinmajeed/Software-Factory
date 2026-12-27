"""mcp servers"""

from alembic import op
import sqlalchemy as sa


revision = 'a41c7d20e5b3'
down_revision = '402b92b8a9b9'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('mcp_servers',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('owner_id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(), nullable=False),
    sa.Column('description', sa.Text(), nullable=False),
    sa.Column('kind', sa.String(), nullable=False),
    sa.Column('command', sa.String(), nullable=False),
    sa.Column('args', sa.JSON(), nullable=False),
    sa.Column('env', sa.JSON(), nullable=False),
    sa.Column('url', sa.String(), nullable=False),
    sa.Column('headers', sa.JSON(), nullable=False),
    sa.ForeignKeyConstraint(['owner_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('owner_id', 'name')
    )
    op.create_index('ix_mcp_servers_owner_id', 'mcp_servers', ['owner_id'], unique=False)
    # Workers that exist already get an empty list. Plain ADD COLUMN, so that
    # SQLite does not rebuild the tables.
    for table in ('workers', 'library_workers'):
        op.add_column(table, sa.Column('mcp', sa.JSON(), nullable=False, server_default='[]'))


def downgrade() -> None:
    for table in ('workers', 'library_workers'):
        op.drop_column(table, 'mcp')
    op.drop_index('ix_mcp_servers_owner_id', table_name='mcp_servers')
    op.drop_table('mcp_servers')
