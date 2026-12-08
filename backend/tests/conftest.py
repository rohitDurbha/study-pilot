import os
import sys

# Make the backend modules importable as top level modules, the same way
# main.py imports its neighbours.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def fresh_engine():
    """Return an engine on an empty copy of the schema for one test.

    By default this is an in-memory SQLite database. Set TEST_DATABASE_URL to
    run the same tests against another database, for example a local libsql
    server (sqlite+libsql://localhost:8080?secure=false), the driver the Space
    uses for Turso. Every table is dropped and created again, so never point
    it at a database that holds real data.
    """
    import database
    from sqlalchemy import create_engine
    from sqlalchemy.pool import StaticPool

    url = os.environ.get("TEST_DATABASE_URL", "").strip()
    if url:
        engine = database.make_engine(database.libsql_url(url) if url.startswith(("libsql:", "http")) else url)
        database.Base.metadata.drop_all(engine)
    else:
        engine = database.enforce_foreign_keys(
            create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        )
    database.Base.metadata.create_all(engine)
    return engine


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def fresh_model_budget():
    """Give every test its own model budget, so calls in one test never count against another."""
    import model_budget

    model_budget.reset_budget(model_budget.ModelBudget(model_budget.BudgetLimits()))
    yield
    model_budget.reset_budget(None)
