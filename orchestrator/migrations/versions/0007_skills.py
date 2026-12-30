"""skills"""

from alembic import op
import sqlalchemy as sa


revision = 'a9c3e5d17f42'
down_revision = 'f1d6a83b5c27'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('skills',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('owner_id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(), nullable=False),
    sa.Column('description', sa.Text(), nullable=False),
    sa.Column('body', sa.Text(), nullable=False),
    sa.ForeignKeyConstraint(['owner_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('owner_id', 'name')
    )
    op.create_index('ix_skills_owner_id', 'skills', ['owner_id'], unique=False)
    # Workers that exist already get an empty list. Plain ADD COLUMN, so that
    # SQLite does not rebuild the tables.
    for table in ('workers', 'library_workers'):
        op.add_column(table, sa.Column('skills', sa.JSON(), nullable=False, server_default='[]'))


def downgrade() -> None:
    for table in ('workers', 'library_workers'):
        op.drop_column(table, 'skills')
    op.drop_index('ix_skills_owner_id', table_name='skills')
    op.drop_table('skills')
