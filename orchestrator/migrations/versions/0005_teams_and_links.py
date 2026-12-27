"""teams and links"""

from alembic import op
import sqlalchemy as sa


revision = 'e7b2c94f1a63'
down_revision = 'd5f8a27c4e10'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('library_teams',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('owner_id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(), nullable=False),
    sa.Column('about', sa.Text(), nullable=False),
    sa.Column('workers', sa.JSON(), nullable=False),
    sa.ForeignKeyConstraint(['owner_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('owner_id', 'name')
    )
    op.create_index('ix_library_teams_owner_id', 'library_teams', ['owner_id'], unique=False)
    op.create_table('links',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('project_id', sa.Integer(), nullable=False),
    sa.Column('target_id', sa.Integer(), nullable=False),
    sa.Column('description', sa.Text(), nullable=False),
    sa.Column('approval', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['target_id'], ['projects.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('project_id', 'target_id')
    )
    op.create_index('ix_links_project_id', 'links', ['project_id'], unique=False)
    op.create_index('ix_links_target_id', 'links', ['target_id'], unique=False)
    op.create_table('requests',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('run_id', sa.Integer(), nullable=False),
    sa.Column('task_key', sa.String(), nullable=False),
    sa.Column('made_run_id', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['run_id'], ['runs.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['made_run_id'], ['runs.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('run_id', 'task_key')
    )
    op.create_index('ix_requests_run_id', 'requests', ['run_id'], unique=False)
    op.create_index('ix_requests_made_run_id', 'requests', ['made_run_id'], unique=False)
    for table in ('workers', 'library_workers'):
        op.add_column(table, sa.Column('folder', sa.String(), nullable=False, server_default=''))
    op.add_column('runs', sa.Column('kind', sa.String(), nullable=False, server_default='goal'))
    op.add_column('runs', sa.Column('sender', sa.String(), nullable=False, server_default=''))


def downgrade() -> None:
    op.drop_column('runs', 'sender')
    op.drop_column('runs', 'kind')
    for table in ('workers', 'library_workers'):
        op.drop_column(table, 'folder')
    for table in ('requests', 'links', 'library_teams'):
        op.drop_table(table)
