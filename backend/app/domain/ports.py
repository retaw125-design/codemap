"""domain이 바깥에 요구하는 것: 저장소와 LLM 게이트웨이."""

from collections.abc import Mapping
from typing import Any, Literal, Protocol, TypedDict

from app.domain.analysis.graph import CodeGraph

AnalysisStatus = Literal["queued", "running", "done", "failed"]
QuestionType = Literal["impact", "feature_location"]


class Analysis(TypedDict):
    id: int
    owner: str
    name: str
    commit_sha: str
    status: AnalysisStatus
    error_code: str | None
    error_message: str | None
    file_count: int | None
    failed_count: int | None
    created_at: str


class NewQuestion(TypedDict):
    type: QuestionType
    target_node_id: str | None
    prompt: str
    answer_files: list[str]
    rationale: str | None


class Question(NewQuestion):
    id: int
    analysis_id: int


class AttemptRecord(TypedDict):
    id: int
    question_id: int
    analysis_id: int
    owner: str
    name: str
    type: QuestionType
    prompt: str
    location_score: float
    reason_score: float | None
    created_at: str


class Store(Protocol):
    def request_analysis(self, owner: str, name: str, commit_sha: str, version: int) -> int: ...
    def analysis(self, analysis_id: int) -> Analysis | None: ...
    def recent_analyses(self, limit: int) -> list[Analysis]: ...
    def queue_position(self, analysis_id: int) -> int: ...
    def claim(self) -> Analysis | None: ...
    def finish(
        self,
        analysis_id: int,
        version: int,
        graph: CodeGraph,
        sources: Mapping[str, bytes],
        questions: list[NewQuestion],
        timings: Mapping[str, int],
    ) -> None: ...
    def fail(self, analysis_id: int, code: str, message: str) -> None: ...
    def graph(self, analysis_id: int) -> CodeGraph | None: ...
    def source(self, analysis_id: int, path: str) -> str | None: ...
    def next_question(self, analysis_id: int, type_: QuestionType) -> Question | None: ...
    def question(self, question_id: int) -> Question | None: ...
    def add_question(self, analysis_id: int, question: NewQuestion, rejected: bool) -> int: ...
    def question_prompts(self, analysis_id: int, type_: QuestionType) -> list[str]: ...
    def add_attempt(
        self,
        question_id: int,
        selected: list[str],
        reason: str | None,
        location_score: float,
        reason_score: float | None,
        feedback: str | None,
    ) -> int: ...
    def attempts(self, limit: int) -> list[AttemptRecord]: ...


class Gateway(Protocol):
    @property
    def enabled(self) -> bool: ...

    def ask(
        self, purpose: str, instructions: str, prompt: str, schema: Mapping[str, Any]
    ) -> dict[str, Any]:
        """구조화된 응답. 실패하면 AppError(LLM_UNAVAILABLE)."""
        ...
