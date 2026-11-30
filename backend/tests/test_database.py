"""The database location comes from DATABASE_URL with a local SQLite default."""

from sqlalchemy import inspect, text

import database


def test_database_url_defaults_to_the_local_sqlite_file():
    assert database.database_url({}) == f"sqlite:///{database.DB_PATH}"
    assert database.database_url({"DATABASE_URL": "   "}) == f"sqlite:///{database.DB_PATH}"


def test_database_url_uses_the_environment_when_set():
    url = "sqlite:////data/studypilot.db"
    assert database.database_url({"DATABASE_URL": f" {url} "}) == url


def test_make_engine_builds_the_schema_at_any_sqlite_path(tmp_path):
    engine = database.make_engine(f"sqlite:///{tmp_path / 'other.db'}")
    database.Base.metadata.create_all(bind=engine)

    assert (tmp_path / "other.db").exists()
    assert "documents" in inspect(engine).get_table_names()


def test_sqlite_connections_can_cross_threads(tmp_path):
    import threading

    engine = database.make_engine(f"sqlite:///{tmp_path / 'threads.db'}")
    errors = []

    def query():
        try:
            with engine.connect() as conn:
                conn.execute(text("select 1"))
        except Exception as exc:  # pragma: no cover - only reached on failure
            errors.append(exc)

    threads = [threading.Thread(target=query) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []


def test_turso_urls_become_libsql_dialect_urls():
    assert database.libsql_url("libsql://study-pilot-rohit.turso.io") == (
        "sqlite+libsql://study-pilot-rohit.turso.io?secure=true"
    )
    assert database.libsql_url("https://db.turso.io/") == "sqlite+libsql://db.turso.io?secure=true"
    assert database.libsql_url("http://localhost:8080") == "sqlite+libsql://localhost:8080?secure=false"
    already = "sqlite+libsql://db.turso.io?secure=true"
    assert database.libsql_url(already) == already


def test_unusable_turso_urls_are_refused():
    import pytest

    with pytest.raises(ValueError):
        database.libsql_url("postgres://db.example.com")
    with pytest.raises(ValueError):
        database.libsql_url("libsql://")


def test_database_url_prefers_database_url_then_turso_then_the_local_file():
    turso = {"TURSO_DATABASE_URL": "libsql://db.turso.io"}
    assert database.database_url(turso) == "sqlite+libsql://db.turso.io?secure=true"
    assert database.database_url({**turso, "DATABASE_URL": "sqlite:////data/x.db"}) == "sqlite:////data/x.db"
    assert database.database_url({"TURSO_DATABASE_URL": "  "}) == f"sqlite:///{database.DB_PATH}"


def test_remote_databases_are_told_apart_from_container_files():
    assert database.is_remote("sqlite+libsql://db.turso.io?secure=true")
    assert database.is_remote("postgresql://user@host/db")
    assert not database.is_remote(f"sqlite:///{database.DB_PATH}")
    assert not database.is_remote("sqlite+libsql:////tmp/local.db")
    assert not database.is_remote("sqlite://")


def test_libsql_engine_passes_the_turso_token(monkeypatch):
    from types import SimpleNamespace

    seen = {}

    def fake_create_engine(url, **kwargs):
        seen["url"], seen["kwargs"] = url, kwargs
        return SimpleNamespace(dialect=SimpleNamespace(dbapi=SimpleNamespace(Binary=bytes)))

    monkeypatch.setattr(database, "create_engine", fake_create_engine)
    database.make_engine("sqlite+libsql://db.turso.io?secure=true", {"TURSO_AUTH_TOKEN": " tok "})

    assert seen["kwargs"]["connect_args"] == {"check_same_thread": False, "auth_token": "tok"}
    assert seen["kwargs"]["pool_pre_ping"] is True


def test_the_schema_and_json_columns_work_through_the_libsql_driver(tmp_path):
    engine = database.make_engine(f"sqlite+libsql:///{tmp_path / 'libsql.db'}", {})
    database.Base.metadata.create_all(bind=engine)
    Session = database.sessionmaker(bind=engine)

    with Session() as session:
        session.add(database.Document(id="d1", filename="notes.pdf", concepts=["osmosis"], knowledge_graph={"nodes": [1]}))
        session.commit()
    with Session() as session:
        stored = session.get(database.Document, "d1")
        assert stored.concepts == ["osmosis"]
        assert stored.knowledge_graph == {"nodes": [1]}
    engine.dispose()


def test_local_sqlite_refuses_rows_whose_parent_is_missing(tmp_path):
    import pytest
    from sqlalchemy.exc import IntegrityError

    engine = database.make_engine(f"sqlite:///{tmp_path / 'fk.db'}")
    database.Base.metadata.create_all(bind=engine)
    with database.sessionmaker(bind=engine)() as session:
        session.add(database.DocumentSection(id="s1", document_id="missing", title="Orphan", section_order=0))
        with pytest.raises(IntegrityError):
            session.commit()
    engine.dispose()
