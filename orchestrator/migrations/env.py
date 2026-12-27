"""Alembic runs this to apply or generate migrations. See orchestrator/db.py."""

from alembic import context

from orchestrator.db import Base

with context.config.attributes["engine"].connect() as connection:
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        render_as_batch=connection.dialect.name == "sqlite",  # SQLite cannot alter most columns in place
    )
    with context.begin_transaction():
        context.run_migrations()
    connection.commit()
