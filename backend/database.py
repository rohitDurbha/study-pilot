import logging
import os
from urllib.parse import urlsplit
from datetime import datetime
from sqlalchemy import create_engine, event, inspect, make_url, text, Column, String, Text, Float, Integer, DateTime, JSON, ForeignKey, LargeBinary
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import declarative_base, sessionmaker, relationship

import web_config

DB_FILENAME = "studybuddy.db"
# The default local file. On Vercel it lives in /tmp, see web_config.data_dir.
DB_PATH = os.path.join(web_config.data_dir(), DB_FILENAME)


def local_db_path(environ=None) -> str:
    return os.path.join(web_config.data_dir(environ), DB_FILENAME)


def libsql_url(url: str) -> str:
    """Turn the URL Turso prints into the SQLAlchemy URL of the libsql dialect.

    Turso shows databases as libsql://name-org.turso.io, which the dialect
    expects as sqlite+libsql://name-org.turso.io?secure=true. A plain http://
    URL (a local libsql server, as CI uses) stays unencrypted. A URL already in
    SQLAlchemy form is returned unchanged.
    """
    url = url.strip()
    if url.startswith("sqlite+libsql://"):
        return url
    parsed = urlsplit(url)
    if parsed.scheme in ("libsql", "https", "wss"):
        secure = "true"
    elif parsed.scheme in ("http", "ws"):
        secure = "false"
    else:
        raise ValueError(f"TURSO_DATABASE_URL must start with libsql://, https:// or http://, got {url!r}")
    if not parsed.netloc:
        raise ValueError(f"TURSO_DATABASE_URL has no host: {url!r}")
    return f"sqlite+libsql://{parsed.netloc}{parsed.path.rstrip('/')}?secure={secure}"


def database_url(environ=None) -> str:
    """Return the database to use, in this order.

    1. DATABASE_URL, any SQLAlchemy URL.
    2. TURSO_DATABASE_URL, a Turso (libsql) database, with TURSO_AUTH_TOKEN.
    3. The local SQLite file in DATA_DIR (next to this module by default,
       /tmp/studypilot on Vercel).

    Free containers lose local files when they restart, so the hosted copy
    points TURSO_DATABASE_URL at durable storage without any code change.
    """
    environ = os.environ if environ is None else environ
    explicit = (environ.get("DATABASE_URL") or "").strip()
    if explicit:
        return explicit
    turso = (environ.get("TURSO_DATABASE_URL") or "").strip()
    if turso:
        return libsql_url(turso)
    return f"sqlite:///{local_db_path(environ)}"


def is_remote(url) -> bool:
    """True when the database lives outside the container, so it survives restarts."""
    parsed = make_url(url)
    return parsed.host is not None or not parsed.drivername.startswith("sqlite")


def enforce_foreign_keys(engine):
    """Turn on SQLite foreign key checks for every new connection.

    libsql (Turso) checks foreign keys by default while Python's sqlite3 does
    not, so the local database enforces them too and a row whose parent is
    missing fails in tests the same way it would on the live site.
    """
    @event.listens_for(engine, "connect")
    def _on_connect(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return engine


def make_engine(url: str, environ=None):
    environ = os.environ if environ is None else environ
    if url.startswith("sqlite+libsql"):
        # The libsql driver takes no timeout argument. Turso needs the auth
        # token, while a local libsql server or file accepts an empty one.
        connect_args = {
            "check_same_thread": False,
            "auth_token": (environ.get("TURSO_AUTH_TOKEN") or "").strip(),
        }
        # Remote connections can be closed by the server while idle, so check
        # them before use instead of failing the next request.
        engine = create_engine(url, echo=False, connect_args=connect_args, pool_pre_ping=is_remote(url))
        # SQLAlchemy wraps LargeBinary values (the RAG vectors) with the
        # driver's Binary type, which libsql_experimental does not define.
        # Plain bytes is what the driver stores as a BLOB.
        if not hasattr(engine.dialect.dbapi, "Binary"):
            engine.dialect.dbapi.Binary = bytes
        return engine
    # gunicorn serves requests from several threads, so SQLite connections
    # may be used outside the thread that opened them and should wait a little
    # for a writer instead of failing with "database is locked".
    if not url.startswith("sqlite"):
        return create_engine(url, echo=False)
    path = make_url(url).database
    if path and path != ":memory:":
        # /tmp/studypilot does not exist yet when a Vercel function starts.
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    engine = create_engine(url, echo=False, connect_args={"check_same_thread": False, "timeout": 30})
    return enforce_foreign_keys(engine)


engine = make_engine(database_url())
SessionLocal = sessionmaker(bind=engine)
Base = declarative_base()


class Document(Base):
    __tablename__ = "documents"

    id = Column(String, primary_key=True)
    filename = Column(String, nullable=False)
    summary = Column(Text)  # Full document summary (kept for agent context)
    concepts = Column(JSON)
    knowledge_graph = Column(JSON)
    created_at = Column(DateTime, default=datetime.utcnow)

    sessions = relationship("StudySession", back_populates="document")
    sections = relationship("DocumentSection", back_populates="document", order_by="DocumentSection.section_order")


class DocumentSection(Base):
    __tablename__ = "document_sections"

    id = Column(String, primary_key=True)
    document_id = Column(String, ForeignKey("documents.id"))
    title = Column(String)
    content = Column(Text)  # Markdown content for this section
    concepts = Column(JSON)  # Concept IDs covered
    prerequisites = Column(JSON)  # Section IDs or concept IDs needed first
    section_order = Column(Integer)
    estimated_read_min = Column(Float, default=3)
    kind = Column(String)  # One of study_kinds.KINDS, empty on rows from before it was stored
    level = Column(String)  # One of study_kinds.LEVELS
    key_ideas = Column(JSON)  # study_visuals.clean_key_ideas, empty on older rows
    visuals = Column(JSON)  # study_visuals.clean_visuals
    created_at = Column(DateTime, default=datetime.utcnow)

    document = relationship("Document", back_populates="sections")
    progress = relationship("SectionProgress", back_populates="section")


class SectionProgress(Base):
    __tablename__ = "section_progress"

    id = Column(Integer, primary_key=True, autoincrement=True)
    document_id = Column(String, ForeignKey("documents.id"))
    section_id = Column(String, ForeignKey("document_sections.id"))
    status = Column(String, default="not_started")  # not_started, in_progress, read, tested, mastered
    quiz_score = Column(Float, nullable=True)
    time_spent_sec = Column(Float, default=0)
    last_accessed = Column(DateTime, nullable=True)

    section = relationship("DocumentSection", back_populates="progress")


class StudySession(Base):
    __tablename__ = "sessions"

    id = Column(String, primary_key=True)
    document_id = Column(String, ForeignKey("documents.id"))
    current_section_id = Column(String, nullable=True)  # Where the student is right now
    started_at = Column(DateTime, default=datetime.utcnow)
    ended_at = Column(DateTime, nullable=True)
    total_focus_time_sec = Column(Float, default=0)
    avg_focus_score = Column(Float, default=0)
    distraction_count = Column(Integer, default=0)
    content_switches = Column(Integer, default=0)
    session_summary = Column(JSON)

    document = relationship("Document", back_populates="sessions")
    focus_events = relationship("FocusEvent", back_populates="session")
    quiz_attempts = relationship("QuizAttempt", back_populates="session")
    transitions = relationship("ContentTransition", back_populates="session")
    distractions = relationship("DistractionEvent", back_populates="session")


class FocusEvent(Base):
    __tablename__ = "focus_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_id = Column(String, ForeignKey("sessions.id"))
    timestamp = Column(DateTime, default=datetime.utcnow)
    focus_score = Column(Float)
    content_type = Column(String)
    section_id = Column(String, nullable=True)

    session = relationship("StudySession", back_populates="focus_events")


class QuizAttempt(Base):
    __tablename__ = "quiz_attempts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_id = Column(String, ForeignKey("sessions.id"))
    section_id = Column(String, nullable=True)
    question_text = Column(Text)
    user_answer = Column(String)
    is_correct = Column(Integer)
    time_spent_ms = Column(Integer)
    concept = Column(String)
    created_at = Column(DateTime, default=datetime.utcnow)

    session = relationship("StudySession", back_populates="quiz_attempts")


class ContentTransition(Base):
    __tablename__ = "content_transitions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_id = Column(String, ForeignKey("sessions.id"))
    from_type = Column(String)
    to_type = Column(String)
    reason = Column(String)
    focus_before = Column(Float)
    focus_after = Column(Float)
    timestamp = Column(DateTime, default=datetime.utcnow)

    session = relationship("StudySession", back_populates="transitions")


class DistractionEvent(Base):
    __tablename__ = "distraction_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_id = Column(String, ForeignKey("sessions.id"))
    started_at = Column(DateTime)
    duration_sec = Column(Float)

    session = relationship("StudySession", back_populates="distractions")


class GeneratedContent(Base):
    __tablename__ = "generated_content"

    id = Column(Integer, primary_key=True, autoincrement=True)
    document_id = Column(String, ForeignKey("documents.id"))
    section_id = Column(String, nullable=True)  # Per-section content
    content_type = Column(String)
    content_json = Column(JSON)
    created_at = Column(DateTime, default=datetime.utcnow)


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_id = Column(String, ForeignKey("sessions.id"))
    role = Column(String)
    content = Column(Text)
    created_at = Column(DateTime, default=datetime.utcnow)


class EvalTestCase(Base):
    __tablename__ = "eval_test_cases"

    id = Column(Integer, primary_key=True, autoincrement=True)
    document_id = Column(String, ForeignKey("documents.id"))
    section_id = Column(String)
    question = Column(Text)
    ground_truth = Column(Text)
    source_chunk_text = Column(Text)
    created_at = Column(DateTime, default=datetime.utcnow)


class EvalRun(Base):
    __tablename__ = "eval_runs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    document_id = Column(String, ForeignKey("documents.id"))
    started_at = Column(DateTime, default=datetime.utcnow)
    completed_at = Column(DateTime, nullable=True)
    status = Column(String, default="running")  # running | completed | failed
    summary = Column(JSON)


class EvalResult(Base):
    __tablename__ = "eval_results"

    id = Column(Integer, primary_key=True, autoincrement=True)
    run_id = Column(Integer, ForeignKey("eval_runs.id"))
    test_case_id = Column(Integer, ForeignKey("eval_test_cases.id"))
    pipeline = Column(String)  # "rag" or "full_context"
    answer = Column(Text)
    accuracy_score = Column(Float)
    relevance_score = Column(Float)
    groundedness_score = Column(Float)
    latency_ms = Column(Integer)
    token_count = Column(Integer)
    retrieved_chunks = Column(JSON)
    created_at = Column(DateTime, default=datetime.utcnow)


class ChunkEmbedding(Base):
    """One retrievable chunk of a document and its embedding vector.

    The RAG pipeline keeps its vectors here instead of in ChromaDB. Each
    vector is stored as raw float32 bytes scaled to unit length, so ranking a
    document's chunks is a single dot product in numpy.
    """

    __tablename__ = "chunk_embeddings"

    id = Column(Integer, primary_key=True, autoincrement=True)
    document_id = Column(String, index=True, nullable=False)
    section_id = Column(String)
    section_title = Column(String)
    chunk_index = Column(Integer)
    text = Column(Text, nullable=False)
    dim = Column(Integer, nullable=False)
    vector = Column(LargeBinary, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class DeletedDocument(Base):
    """The id of a document a student deleted.

    The dashboard keeps a copy of each upload in the browser and sends it back
    to /restore when the backend no longer lists the document. With durable
    storage that would bring a deleted material back from any other browser
    that still holds a copy, so restore refuses the ids kept here.
    """

    __tablename__ = "deleted_documents"

    id = Column(String, primary_key=True)
    deleted_at = Column(DateTime, default=datetime.utcnow)


# Columns added to tables that already exist in hosted databases. create_all
# only creates missing tables, so these are added one by one.
ADDED_COLUMNS = tuple(("document_sections", column) for column in ("kind", "level", "key_ideas", "visuals"))


def add_missing_columns(engine) -> list[str]:
    """Add the columns an older database lacks and return their names."""
    added = []
    existing = {}
    for table, column in ADDED_COLUMNS:
        if table not in existing:
            existing[table] = {c["name"] for c in inspect(engine).get_columns(table)}
        if column in existing[table]:
            continue
        try:
            with engine.begin() as connection:
                connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} VARCHAR"))
            added.append(f"{table}.{column}")
        except (DBAPIError, ValueError):
            # Another function instance can add it between the look and the
            # change, and libsql reports that as a ValueError.
            if column not in {c["name"] for c in inspect(engine).get_columns(table)}:
                raise
    if added:
        logging.info("Added columns %s", ", ".join(added))
    return added


# Create all tables
Base.metadata.create_all(engine)
add_missing_columns(engine)
