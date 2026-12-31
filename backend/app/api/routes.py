"""분석과 학습 API. DB와 네트워크가 동기 호출이라 async가 아닌 def로 두어 스레드에서 실행한다."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request

from app.api.schemas import (
    AnalysisRequest,
    AnalysisResponse,
    AttemptRecordResponse,
    AttemptRequest,
    AttemptResponse,
    ConfigResponse,
    GraphResponse,
    QuestionRequest,
    QuestionResponse,
    SourceResponse,
)
from app.application.learning import practice
from app.domain.analysis.graph import SCHEMA_VERSION
from app.domain.errors import AppError
from app.domain.ports import Analysis, Gateway, Store
from app.infrastructure.git.github import GitHub, parse_repo

router = APIRouter(prefix="/api")


def _store(request: Request) -> Store:
    store: Store = request.app.state.store
    return store


def _gateway(request: Request) -> Gateway:
    gateway: Gateway = request.app.state.gateway
    return gateway


def _github(request: Request) -> GitHub:
    github: GitHub = request.app.state.github
    return github


StoreDep = Annotated[Store, Depends(_store)]
GatewayDep = Annotated[Gateway, Depends(_gateway)]
GitHubDep = Annotated[GitHub, Depends(_github)]


def _not_found(message: str) -> AppError:
    return AppError(status_code=404, code="ANALYSIS_NOT_FOUND", message=message)


def _found(store: Store, analysis_id: int) -> Analysis:
    analysis = store.analysis(analysis_id)
    if analysis is None:
        raise _not_found("분석 기록을 찾을 수 없습니다. 첫 화면에서 저장소를 다시 넣어 주세요.")
    return analysis


def _response(store: Store, analysis: Analysis) -> AnalysisResponse:
    waiting = store.queue_position(analysis["id"]) if analysis["status"] == "queued" else 0
    return AnalysisResponse(**analysis, queue_position=waiting)


@router.get("/config")
def get_config(gateway: GatewayDep) -> ConfigResponse:
    return ConfigResponse(ai_enabled=gateway.enabled)


@router.post("/analyses")
def request_analysis(
    body: AnalysisRequest, store: StoreDep, github: GitHubDep, request: Request
) -> AnalysisResponse:
    owner, name, commit_sha = github.resolve(*parse_repo(body.repo_url))
    analysis_id = store.request_analysis(owner, name, commit_sha, SCHEMA_VERSION)
    request.app.state.wake_worker()
    return _response(store, _found(store, analysis_id))


@router.get("/analyses")
def list_analyses(store: StoreDep) -> list[AnalysisResponse]:
    return [_response(store, analysis) for analysis in store.recent_analyses(20)]


@router.get("/analyses/{analysis_id}")
def get_analysis(analysis_id: int, store: StoreDep) -> AnalysisResponse:
    return _response(store, _found(store, analysis_id))


@router.get("/analyses/{analysis_id}/graph", response_model=GraphResponse)
def get_graph(analysis_id: int, store: StoreDep) -> Any:
    graph = store.graph(analysis_id)
    if graph is None:
        raise _not_found("아직 지도가 없습니다. 분석이 끝난 뒤에 다시 열어 주세요.")
    return graph


@router.get("/analyses/{analysis_id}/source")
def get_source(analysis_id: int, path: str, store: StoreDep) -> SourceResponse:
    content = store.source(analysis_id, path)
    if content is None:
        raise _not_found("파일을 찾을 수 없습니다. 지도에서 다른 파일을 골라 주세요.")
    return SourceResponse(path=path, content=content)


@router.post("/analyses/{analysis_id}/questions")
def ask_question(
    analysis_id: int, body: QuestionRequest, store: StoreDep, gateway: GatewayDep
) -> QuestionResponse:
    _found(store, analysis_id)
    question = practice.next_question(store, gateway, analysis_id, body.type)
    return QuestionResponse(
        id=question["id"],
        type=question["type"],
        prompt=question["prompt"],
        target_node_id=question["target_node_id"],
    )


@router.post("/questions/{question_id}/attempts")
def answer_question(
    question_id: int, body: AttemptRequest, store: StoreDep, gateway: GatewayDep
) -> AttemptResponse:
    question = store.question(question_id)
    if question is None:
        raise _not_found("문제를 찾을 수 없습니다. 새 문제를 받아 주세요.")
    selected = sorted(set(body.selected_files))
    result = practice.grade(store, gateway, question, selected, body.reason.strip())
    return AttemptResponse(**result)


@router.get("/attempts")
def list_attempts(store: StoreDep) -> list[AttemptRecordResponse]:
    return [AttemptRecordResponse(**attempt) for attempt in store.attempts(200)]
