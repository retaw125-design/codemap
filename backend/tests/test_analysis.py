"""공용 픽스처(shared/fixtures)를 서버 쪽에서 확인한다. 브라우저 쪽은 frontend/src/analysis."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.domain.analysis.graph import Edge
from app.domain.analysis.impact import ImpactIndex
from app.domain.analysis.layers import layer_of
from app.infrastructure.parsing.analyze import analyze

FIXTURES = sorted((Path(__file__).parents[2] / "shared" / "fixtures").glob("*.json"))


def _load(path: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


def _show(edge: Edge) -> str:
    mark = "?" if edge["confidence"] == "inferred" else ""
    return f"{edge['from']} -{edge['kind']}{mark}-> {edge['to']}"


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.stem)
def test_shared_fixture(path: Path) -> None:
    case = _load(path)
    graph, _ = analyze({name: text.encode() for name, text in case["files"].items()})

    definitions = {n["id"]: n["kind"] for n in graph["nodes"] if "::" in n["id"] and n["file"]}
    assert definitions == case["nodes"]
    assert sorted(map(_show, graph["edges"])) == sorted(case["edges"])
    index = ImpactIndex(graph)
    for expected in case["impacts"]:
        assert index.impact(expected["changed"]) == expected["levels"]


def test_broken_file_is_marked_and_the_rest_is_analyzed() -> None:
    graph, _ = analyze({"ok.py": b"def f(): pass\n", "bad.py": b"def (:\n"})
    assert graph["failed_files"] == ["bad.py"]
    assert {n["id"] for n in graph["nodes"]} == {"ok.py", "ok.py::f", "bad.py"}


def test_roles_and_layers() -> None:
    graph, _ = analyze(
        {
            "app/feed.py": b"@router.post('/x')\nasync def create(): ...\n",
            "app/tables.py": b"class User(Base):\n    __tablename__ = 'users'\n",
            "app/hero.py": b"class Hero(SQLModel, table=True):\n    id: int\n",
            "app/dto.py": b"class Out(BaseModel):\n    id: int\n",
        }
    )
    found = {n["id"]: (n["role"], n["layer"]) for n in graph["nodes"] if "::" in n["id"]}
    assert found == {
        "app/feed.py::create": ("api_endpoint", "api"),
        "app/tables.py::User": ("db_model", "model"),
        "app/hero.py::Hero": ("db_model", "model"),
        "app/dto.py::Out": ("schema", "model"),
    }


@pytest.mark.parametrize(
    ("path", "layer"),
    [
        ("app/services/feed.py", "service"),
        ("app/feed_service.py", "service"),
        ("app/api/deps.py", "api"),
        ("app/db/models.py", "model"),
        ("app/crud.py", "repository"),
        ("tests/services/test_feed.py", "other"),
        ("app/models/domain/user.py", "model"),
        ("main.py", "other"),
    ],
)
def test_layer_from_path(path: str, layer: str) -> None:
    assert layer_of(path, []) == layer


def test_endpoints_inside_tests_are_not_the_api_layer() -> None:
    assert layer_of("tests/test_api/test_errors.py", ["api_endpoint"]) == "other"


def test_affected_files_excludes_the_changed_file() -> None:
    graph, _ = analyze(
        {"a.py": b"def f(): pass\ndef g(): f()\n", "b.py": b"from a import f\nf()\n"}
    )
    assert ImpactIndex(graph).affected_files(["a.py::f"]) == {"b.py"}


def test_circular_reexports_finish() -> None:
    graph, _ = analyze(
        {
            "p/__init__.py": b"from .a import x\nfrom .b import x\n",
            "p/a.py": b"from .b import x\n",
            "p/b.py": b"from .a import x\n",
        }
    )
    assert graph["failed_files"] == []
