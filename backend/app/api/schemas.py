"""요청·응답 형식. 프론트엔드 타입이 여기서 자동 생성된다."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.domain.analysis.graph import Confidence, EdgeKind, Kind, Layer
from app.domain.ports import AnalysisStatus, QuestionType


class ConfigResponse(BaseModel):
    ai_enabled: bool


class AnalysisRequest(BaseModel):
    repo_url: str = Field(max_length=300)


class AnalysisResponse(BaseModel):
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
    queue_position: int = 0


class MetricsResponse(BaseModel):
    lines: int
    members: int


class NodeResponse(BaseModel):
    id: str
    kind: Kind
    layer: Layer
    role: str | None
    file: str | None
    span: tuple[int, int]
    body_hash: str
    metrics: MetricsResponse


class EdgeResponse(BaseModel):
    model_config = ConfigDict(serialize_by_alias=True)

    from_: str = Field(alias="from")
    to: str
    kind: EdgeKind
    confidence: Confidence


class ModuleIndexResponse(BaseModel):
    files: list[str]
    reexports: dict[str, dict[str, str]]


class GraphResponse(BaseModel):
    nodes: list[NodeResponse]
    edges: list[EdgeResponse]
    module_index: ModuleIndexResponse
    failed_files: list[str]


class SourceResponse(BaseModel):
    path: str
    content: str


class QuestionRequest(BaseModel):
    type: QuestionType


class QuestionResponse(BaseModel):
    id: int
    type: QuestionType
    prompt: str
    target_node_id: str | None


class AttemptRequest(BaseModel):
    selected_files: list[str] = Field(max_length=2000)
    reason: str = Field(default="", max_length=2000)


class AttemptResponse(BaseModel):
    location_score: float
    reason_score: float | None
    feedback: str | None
    answer_files: list[str]
    rationale: str | None


class AttemptRecordResponse(BaseModel):
    id: int
    analysis_id: int
    owner: str
    name: str
    type: Literal["impact", "feature_location"]
    prompt: str
    location_score: float
    reason_score: float | None
    created_at: str
