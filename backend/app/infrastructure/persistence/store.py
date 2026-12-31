"""SQLite 저장소. 혼자 쓰는 로컬 앱이라 파일 하나로 충분하다."""

import json
import sqlite3
import zlib
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any, cast

from app.domain.analysis.graph import CodeGraph
from app.domain.errors import AppError
from app.domain.ports import Analysis, AttemptRecord, NewQuestion, Question, QuestionType

# 순서대로 한 번씩 적용한다. 이미 나간 항목은 고치지 말고 뒤에 추가한다.
_MIGRATIONS = [
    """
    create table analyses (
      id             integer primary key,
      owner          text not null collate nocase,
      name           text not null collate nocase,
      commit_sha     text not null,
      status         text not null default 'queued'
                     check (status in ('queued', 'running', 'done', 'failed')),
      error_code     text,
      error_message  text,
      file_count     integer,
      failed_count   integer,
      stage_timings  text not null default '{}',
      created_at     text not null default current_timestamp,
      updated_at     text not null default current_timestamp,
      last_opened_at text not null default current_timestamp,
      unique (owner, name, commit_sha)
    );
    create table code_graphs (
      analysis_id    integer primary key references analyses(id) on delete cascade,
      schema_version integer not null,
      graph          blob not null
    );
    create table sources (
      analysis_id integer not null references analyses(id) on delete cascade,
      path        text not null,
      content     blob not null,
      primary key (analysis_id, path)
    ) without rowid;
    create table questions (
      id             integer primary key,
      analysis_id    integer not null references analyses(id) on delete cascade,
      type           text not null check (type in ('impact', 'feature_location')),
      target_node_id text,
      prompt         text not null,
      answer_files   text not null,
      rationale      text,
      status         text not null default 'active' check (status in ('active', 'rejected')),
      created_at     text not null default current_timestamp
    );
    create index questions_analysis_type_idx on questions (analysis_id, type);
    create table attempts (
      id             integer primary key,
      question_id    integer not null references questions(id) on delete cascade,
      selected_files text not null,
      reason         text,
      location_score real not null,
      reason_score   real,
      feedback       text,
      created_at     text not null default current_timestamp
    );
    create index attempts_question_idx on attempts (question_id);
    create table llm_calls (
      id            integer primary key,
      purpose       text not null,
      model         text not null,
      input_tokens  integer,
      cached_tokens integer,
      output_tokens integer,
      latency_ms    integer not null,
      status        text not null,
      created_at    text not null default current_timestamp
    );
    """,
]


class SqliteStore:
    def __init__(self, path: Path) -> None:
        self._path = path

    def migrate(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            db.execute("pragma journal_mode = wal")
            version = db.execute("pragma user_version").fetchone()[0]
            for number, script in enumerate(_MIGRATIONS[version:], start=version + 1):
                db.executescript(f"begin; {script} pragma user_version = {number}; commit;")

    def requeue_interrupted(self) -> None:
        """앱이 꺼지면서 끊긴 작업을 다시 줄 세운다. 시작할 때 한 번 부른다."""
        with self._connect() as db:
            db.execute("update analyses set status = 'queued' where status = 'running'")

    def ping(self) -> None:
        try:
            with self._connect() as db:
                db.execute("select count(*) from analyses")
        except sqlite3.Error as exc:
            raise AppError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="데이터 파일을 열 수 없습니다. CodeMap을 다시 실행해 주세요.",
                detail=f"{type(exc).__name__}: {exc}",
            ) from exc

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        db = sqlite3.connect(self._path, timeout=10)
        try:
            db.row_factory = sqlite3.Row
            db.execute("pragma foreign_keys = on")
            with db:
                yield db
        finally:
            db.close()

    # --- 분석 ---

    def request_analysis(self, owner: str, name: str, commit_sha: str, version: int) -> int:
        """같은 커밋은 재사용한다. 실패했거나 옛 형식의 그래프면 다시 줄 세운다."""
        with self._connect() as db:
            db.execute(
                "insert into analyses (owner, name, commit_sha) values (?, ?, ?)"
                " on conflict (owner, name, commit_sha) do nothing",
                (owner, name, commit_sha),
            )
            row = db.execute(
                "select a.id, a.status, g.schema_version from analyses a"
                " left join code_graphs g on g.analysis_id = a.id"
                " where owner = ? and name = ? and commit_sha = ?",
                (owner, name, commit_sha),
            ).fetchone()
            stale = row["status"] == "done" and row["schema_version"] != version
            if row["status"] == "failed" or stale:
                db.execute(
                    "update analyses set status = 'queued', error_code = null,"
                    " error_message = null, updated_at = current_timestamp where id = ?",
                    (row["id"],),
                )
            return int(row["id"])

    def analysis(self, analysis_id: int) -> Analysis | None:
        with self._connect() as db:
            row = db.execute(f"{_SELECT_ANALYSIS} where id = ?", (analysis_id,)).fetchone()
        return cast(Analysis, dict(row)) if row else None

    def recent_analyses(self, limit: int) -> list[Analysis]:
        with self._connect() as db:
            rows = db.execute(
                f"{_SELECT_ANALYSIS} order by last_opened_at desc, id desc limit ?", (limit,)
            ).fetchall()
        return [cast(Analysis, dict(row)) for row in rows]

    def queue_position(self, analysis_id: int) -> int:
        """앞에 남은 작업 수."""
        with self._connect() as db:
            row = db.execute(
                "select count(*) from analyses where status in ('queued', 'running') and id < ?",
                (analysis_id,),
            ).fetchone()
        return int(row[0])

    def claim(self) -> Analysis | None:
        with self._connect() as db:
            row = db.execute(
                "update analyses set status = 'running', updated_at = current_timestamp"
                " where id = (select id from analyses where status = 'queued' order by id limit 1)"
                " returning id, owner, name, commit_sha, status, error_code, error_message,"
                " file_count, failed_count, created_at"
            ).fetchone()
        return cast(Analysis, dict(row)) if row else None

    def finish(
        self,
        analysis_id: int,
        version: int,
        graph: CodeGraph,
        sources: Mapping[str, bytes],
        questions: list[NewQuestion],
        timings: Mapping[str, int],
    ) -> None:
        packed = zlib.compress(json.dumps(graph, ensure_ascii=False).encode())
        with self._connect() as db:
            db.execute(
                "insert or replace into code_graphs (analysis_id, schema_version, graph)"
                " values (?, ?, ?)",
                (analysis_id, version, packed),
            )
            db.executemany(
                "insert or replace into sources (analysis_id, path, content) values (?, ?, ?)",
                [(analysis_id, path, zlib.compress(text)) for path, text in sources.items()],
            )
            # 다시 분석한 경우: 푼 적 없는 옛 문제만 새 문제로 바꿔 풀이 기록을 지키고,
            # 푼 문제는 더 내지 않는다.
            db.execute(
                "delete from questions where analysis_id = ?"
                " and id not in (select question_id from attempts)",
                (analysis_id,),
            )
            db.execute(
                "update questions set status = 'rejected' where analysis_id = ?", (analysis_id,)
            )
            for question in questions:
                self._insert_question(db, analysis_id, question, "active")
            db.execute(
                "update analyses set status = 'done', file_count = ?, failed_count = ?,"
                " stage_timings = ?, updated_at = current_timestamp where id = ?",
                (len(sources), len(graph["failed_files"]), json.dumps(timings), analysis_id),
            )

    def fail(self, analysis_id: int, code: str, message: str) -> None:
        with self._connect() as db:
            db.execute(
                "update analyses set status = 'failed', error_code = ?, error_message = ?,"
                " updated_at = current_timestamp where id = ?",
                (code, message, analysis_id),
            )

    def graph(self, analysis_id: int) -> CodeGraph | None:
        with self._connect() as db:
            row = db.execute(
                "select graph from code_graphs where analysis_id = ?", (analysis_id,)
            ).fetchone()
            if row is None:
                return None
            db.execute(
                "update analyses set last_opened_at = current_timestamp where id = ?",
                (analysis_id,),
            )
        return cast(CodeGraph, json.loads(zlib.decompress(row["graph"])))

    def source(self, analysis_id: int, path: str) -> str | None:
        with self._connect() as db:
            row = db.execute(
                "select content from sources where analysis_id = ? and path = ?",
                (analysis_id, path),
            ).fetchone()
        return zlib.decompress(row["content"]).decode("utf-8", errors="replace") if row else None

    # --- 문제와 풀이 ---

    def next_question(self, analysis_id: int, type_: QuestionType) -> Question | None:
        """가장 적게, 가장 오래전에 푼 문제부터."""
        with self._connect() as db:
            row = db.execute(
                f"{_SELECT_QUESTION} q where analysis_id = ? and type = ? and status = 'active'"
                " order by (select count(*) from attempts where question_id = q.id),"
                " (select max(id) from attempts where question_id = q.id), id limit 1",
                (analysis_id, type_),
            ).fetchone()
        return _question(row) if row else None

    def question(self, question_id: int) -> Question | None:
        with self._connect() as db:
            row = db.execute(f"{_SELECT_QUESTION} where id = ?", (question_id,)).fetchone()
        return _question(row) if row else None

    def add_question(self, analysis_id: int, question: NewQuestion, rejected: bool) -> int:
        with self._connect() as db:
            return self._insert_question(
                db, analysis_id, question, "rejected" if rejected else "active"
            )

    @staticmethod
    def _insert_question(
        db: sqlite3.Connection, analysis_id: int, question: NewQuestion, status: str
    ) -> int:
        cursor = db.execute(
            "insert into questions"
            " (analysis_id, type, target_node_id, prompt, answer_files, rationale, status)"
            " values (?, ?, ?, ?, ?, ?, ?)",
            (
                analysis_id,
                question["type"],
                question["target_node_id"],
                question["prompt"],
                json.dumps(question["answer_files"], ensure_ascii=False),
                question["rationale"],
                status,
            ),
        )
        return int(cursor.lastrowid or 0)

    def question_prompts(self, analysis_id: int, type_: QuestionType) -> list[str]:
        with self._connect() as db:
            rows = db.execute(
                "select prompt from questions where analysis_id = ? and type = ?",
                (analysis_id, type_),
            ).fetchall()
        return [row["prompt"] for row in rows]

    def add_attempt(
        self,
        question_id: int,
        selected: list[str],
        reason: str | None,
        location_score: float,
        reason_score: float | None,
        feedback: str | None,
    ) -> int:
        with self._connect() as db:
            cursor = db.execute(
                "insert into attempts (question_id, selected_files, reason, location_score,"
                " reason_score, feedback) values (?, ?, ?, ?, ?, ?)",
                (
                    question_id,
                    json.dumps(selected, ensure_ascii=False),
                    reason,
                    location_score,
                    reason_score,
                    feedback,
                ),
            )
            return int(cursor.lastrowid or 0)

    def attempts(self, limit: int) -> list[AttemptRecord]:
        with self._connect() as db:
            rows = db.execute(
                "select t.id, t.question_id, q.analysis_id, a.owner, a.name, q.type, q.prompt,"
                " t.location_score, t.reason_score, t.created_at from attempts t"
                " join questions q on q.id = t.question_id"
                " join analyses a on a.id = q.analysis_id order by t.id desc limit ?",
                (limit,),
            ).fetchall()
        return [cast(AttemptRecord, dict(row)) for row in rows]

    # --- LLM 호출 기록 ---

    def record_llm_call(self, call: Mapping[str, Any]) -> None:
        with self._connect() as db:
            db.execute(
                "insert into llm_calls (purpose, model, input_tokens, cached_tokens,"
                " output_tokens, latency_ms, status) values (:purpose, :model, :input_tokens,"
                " :cached_tokens, :output_tokens, :latency_ms, :status)",
                dict(call),
            )


_SELECT_ANALYSIS = (
    "select id, owner, name, commit_sha, status, error_code, error_message,"
    " file_count, failed_count, created_at from analyses"
)
_SELECT_QUESTION = (
    "select id, analysis_id, type, target_node_id, prompt, answer_files, rationale from questions"
)


def _question(row: sqlite3.Row) -> Question:
    return cast(Question, {**dict(row), "answer_files": json.loads(row["answer_files"])})
