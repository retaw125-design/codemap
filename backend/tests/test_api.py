"""주소 입력 → 분석 → 지도 → 문제 → 채점까지 실제 저장소와 작업자로 확인한다. 바깥 통신만 가짜다."""

import json
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import httpx2
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.infrastructure.git.github import GitHub
from app.infrastructure.llm.gateway import OpenAIGateway
from app.infrastructure.persistence.store import SqliteStore
from app.main import create_app
from tests.test_github import SHA, make_archive

FIXTURE = Path(__file__).parents[2] / "shared" / "fixtures" / "fastapi-app.json"
Reply = Callable[[dict[str, Any]], httpx2.Response]


def _github(archive: bytes) -> GitHub:
    def respond(request: httpx2.Request) -> httpx2.Response:
        if "/tarball/" in request.url.path:
            return httpx2.Response(200, content=archive)
        if request.url.path.endswith("/commits/HEAD"):
            return httpx2.Response(200, text=SHA)
        return httpx2.Response(200, json={"full_name": "me/app", "private": False, "size": 1})

    return GitHub(None, transport=httpx2.MockTransport(respond))


def _wait(client: TestClient, analysis_id: int) -> dict[str, Any]:
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/api/analyses/{analysis_id}").json()
        if body["status"] in ("done", "failed"):
            return body
        time.sleep(0.05)
    raise AssertionError("분석이 끝나지 않음")


@pytest.fixture(scope="module")
def analyzed(tmp_path_factory: pytest.TempPathFactory) -> Iterator[tuple[TestClient, int]]:
    """분석은 프로세스를 새로 띄워 느리므로 한 번만 한다."""
    folder = tmp_path_factory.mktemp("api")
    settings = Settings(
        _env_file=None, database_path=folder / "codemap.db", frontend_dist=folder / "none"
    )
    files = json.loads(FIXTURE.read_text(encoding="utf-8"))["files"]
    archive = make_archive({path: text.encode() for path, text in files.items()})
    with (
        pytest.MonkeyPatch.context() as patch,
        TestClient(create_app(settings), raise_server_exceptions=False) as client,
    ):
        github = _github(archive)
        patch.setattr("app.infrastructure.git.github.GitHub.download", github.download)
        client.app.state.github = github  # type: ignore[attr-defined]
        response = client.post("/api/analyses", json={"repo_url": "github.com/me/app"})
        assert response.status_code == 200, response.text
        analysis_id = response.json()["id"]
        assert _wait(client, analysis_id)["status"] == "done"
        yield client, analysis_id


@pytest.fixture
def llm(analyzed: tuple[TestClient, int]) -> Iterator[Callable[[Reply], None]]:
    """AI를 가짜 응답으로 켠다."""
    state = analyzed[0].app.state  # type: ignore[attr-defined]
    original = state.gateway

    def install(reply: Reply) -> None:
        transport = httpx2.MockTransport(lambda request: reply(json.loads(request.content)))
        state.gateway = OpenAIGateway(
            "test-key", "test-model", state.store.record_llm_call, transport, retry_wait=0
        )

    yield install
    state.gateway = original


def _answer(body: object) -> httpx2.Response:
    text = json.dumps(body, ensure_ascii=False)
    return httpx2.Response(
        200,
        json={
            "status": "completed",
            "output": [
                {"type": "reasoning", "summary": []},
                {"type": "message", "content": [{"type": "output_text", "text": text}]},
            ],
            "usage": {"input_tokens": 10, "output_tokens": 5},
        },
    )


def test_same_commit_is_reused(analyzed: tuple[TestClient, int]) -> None:
    client, analysis_id = analyzed
    again = client.post("/api/analyses", json={"repo_url": "me/app"}).json()
    assert (again["id"], again["status"]) == (analysis_id, "done")
    assert [a["id"] for a in client.get("/api/analyses").json()] == [analysis_id]


def test_graph_and_source(analyzed: tuple[TestClient, int]) -> None:
    client, analysis_id = analyzed
    graph = client.get(f"/api/analyses/{analysis_id}/graph").json()
    assert {"from", "to", "kind", "confidence"} == set(graph["edges"][0])
    layers = {n["id"]: n["layer"] for n in graph["nodes"] if n["kind"] == "module"}
    assert layers["backend/app/routers/feed.py"] == "api"
    assert layers["backend/app/services/feed_service.py"] == "service"

    url = f"/api/analyses/{analysis_id}/source"
    source = client.get(url, params={"path": "backend/app/deps.py"}).json()
    assert source["content"].startswith("from .repositories")
    assert client.get(url, params={"path": "../../etc/passwd"}).status_code == 404


def test_impact_question_without_ai(analyzed: tuple[TestClient, int]) -> None:
    client, analysis_id = analyzed
    question = client.post(f"/api/analyses/{analysis_id}/questions", json={"type": "impact"}).json()
    assert "answer_files" not in question
    url = f"/api/questions/{question['id']}/attempts"

    wrong = client.post(url, json={"selected_files": [], "reason": "모르겠음"}).json()
    assert (wrong["location_score"], wrong["reason_score"]) == (0, None)
    right = client.post(url, json={"selected_files": wrong["answer_files"]}).json()
    assert right["location_score"] == 1

    history = client.get("/api/attempts").json()
    assert [a["location_score"] for a in history[:2]] == [1, 0]
    following = client.post(
        f"/api/analyses/{analysis_id}/questions", json={"type": "impact"}
    ).json()
    assert following["id"] != question["id"]


def test_feature_question_needs_ai(analyzed: tuple[TestClient, int]) -> None:
    client, analysis_id = analyzed
    assert client.get("/api/config").json() == {"ai_enabled": False}
    response = client.post(
        f"/api/analyses/{analysis_id}/questions", json={"type": "feature_location"}
    )
    assert response.json()["code"] == "QUESTION_NONE"


def test_invented_files_are_rejected(
    analyzed: tuple[TestClient, int], llm: Callable[[Reply], None]
) -> None:
    client, analysis_id = analyzed
    replies = iter([["app/made_up.py"], ["backend/app/deps.py"]])
    llm(lambda _: _answer({"feature": "캐시.", "files": next(replies), "rationale": "이유"}))
    question = client.post(
        f"/api/analyses/{analysis_id}/questions", json={"type": "feature_location"}
    ).json()

    def grade(body: dict[str, Any]) -> httpx2.Response:
        assert body["text"]["format"]["strict"] is True
        return _answer({"score": 140, "feedback": "좋아요"})

    llm(grade)
    result = client.post(
        f"/api/questions/{question['id']}/attempts",
        json={"selected_files": ["backend/app/deps.py"], "reason": "주입하는 곳"},
    ).json()
    assert result["answer_files"] == ["backend/app/deps.py"]
    assert (result["location_score"], result["reason_score"]) == (1, 1)


def test_attempt_is_saved_when_ai_is_down(
    analyzed: tuple[TestClient, int], llm: Callable[[Reply], None]
) -> None:
    client, analysis_id = analyzed
    calls: list[int] = []

    def down(_: dict[str, Any]) -> httpx2.Response:
        calls.append(1)
        return httpx2.Response(500)

    question = client.post(f"/api/analyses/{analysis_id}/questions", json={"type": "impact"}).json()
    llm(down)
    before = len(client.get("/api/attempts").json())
    for _ in range(4):
        result = client.post(
            f"/api/questions/{question['id']}/attempts",
            json={"selected_files": [], "reason": "이유"},
        ).json()
        assert result["reason_score"] is None
        assert "채점하지 못했습니다" in result["feedback"]
    assert len(client.get("/api/attempts").json()) == before + 4
    assert len(calls) == 9, "세 번 실패하면 차단기가 열려 네 번째는 요청하지 않는다"


def test_failed_job_shows_reason_and_can_be_retried(tmp_path: Path) -> None:
    store = SqliteStore(tmp_path / "x.db")
    store.migrate()
    store.migrate()  # 다시 시작해도 안전하다
    analysis_id = store.request_analysis("a", "b", SHA, 1)
    assert store.claim() is not None
    assert store.claim() is None, "같은 작업을 두 번 가져가지 않는다"

    store.requeue_interrupted()
    assert store.claim() is not None, "앱이 꺼져 끊긴 작업은 다시 줄 선다"
    store.fail(analysis_id, "ANALYSIS_UNSUPPORTED_REPO", "Python 파일이 없습니다")
    failed = store.analysis(analysis_id)
    assert failed and failed["error_message"] == "Python 파일이 없습니다"

    assert store.request_analysis("A", "B", SHA, 1) == analysis_id
    retried = store.analysis(analysis_id)
    assert retried and (retried["status"], retried["error_message"]) == ("queued", None)


def test_reanalysis_keeps_attempts(tmp_path: Path) -> None:
    store = SqliteStore(tmp_path / "x.db")
    store.migrate()
    analysis_id = store.request_analysis("a", "b", SHA, 1)
    graph: Any = {"nodes": [], "edges": [], "module_index": {}, "failed_files": []}
    questions: Any = [
        {
            "type": "impact",
            "target_node_id": None,
            "prompt": prompt,
            "answer_files": ["a.py"],
            "rationale": None,
        }
        for prompt in ("푼 문제", "안 푼 문제")
    ]
    store.claim()
    store.finish(analysis_id, 1, graph, {}, questions, {})
    solved = store.next_question(analysis_id, "impact")
    assert solved
    store.add_attempt(solved["id"], [], None, 0.0, None, None)

    store.request_analysis("a", "b", SHA, 2)
    store.claim()
    store.finish(analysis_id, 2, graph, {}, [], {})
    assert [a["prompt"] for a in store.attempts(10)] == ["푼 문제"]
    assert store.next_question(analysis_id, "impact") is None


def test_built_pages_are_served_with_the_api(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<h1>CodeMap</h1>")
    app = create_app(Settings(_env_file=None, frontend_dist=dist))
    with TestClient(app) as client:
        assert "CodeMap" in client.get("/map/3").text
        assert client.get("/api/nope").json()["code"] == "REQUEST_NOT_FOUND"
        assert client.get("/assets/nope.js").status_code == 404
