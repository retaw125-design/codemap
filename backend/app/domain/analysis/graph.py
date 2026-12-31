from typing import Literal, TypedDict

# 그래프 형식이나 추출 규칙이 바뀌면 올린다. 버전이 다른 그래프는 변환하지 않고 재분석한다.
SCHEMA_VERSION = 1

EXTERNAL = "external::"

Layer = Literal["api", "service", "repository", "model", "other"]
Kind = Literal["module", "class", "function", "method", "external"]
EdgeKind = Literal["import", "call", "inherit"]
Confidence = Literal["exact", "inferred"]


class Metrics(TypedDict):
    lines: int
    members: int


class Node(TypedDict):
    id: str
    kind: Kind
    layer: Layer
    role: str | None
    file: str | None  # 외부 라이브러리는 None
    span: tuple[int, int]
    body_hash: str
    metrics: Metrics


# from이 예약어라 함수형 문법으로 만든다.
Edge = TypedDict("Edge", {"from": str, "to": str, "kind": EdgeKind, "confidence": Confidence})


class ModuleIndex(TypedDict):
    """브라우저가 편집된 파일의 import를 혼자 해석하는 데 필요한 것."""

    files: list[str]
    reexports: dict[str, dict[str, str]]  # 파일 → 그 파일이 다시 내보내는 이름 → 대상 ID


class CodeGraph(TypedDict):
    nodes: list[Node]
    edges: list[Edge]
    module_index: ModuleIndex
    failed_files: list[str]


def file_of(node_id: str) -> str | None:
    """노드 ID가 속한 파일. 외부 라이브러리면 None."""
    if node_id.startswith(EXTERNAL):
        return None
    return node_id.split("::", 1)[0]
