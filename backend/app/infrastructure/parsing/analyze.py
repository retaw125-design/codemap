"""저장소 원문 묶음 → 코드 그래프. CPU 작업이라 별도 프로세스에서 실행한다."""

import json
import time
from functools import cache

from app.domain.analysis.facts import FileFacts
from app.domain.analysis.graph import EXTERNAL, CodeGraph, Node
from app.domain.analysis.layers import layer_of
from app.domain.analysis.link import build_index, link_file, module_index
from app.infrastructure.parsing.fastapi import role_of
from app.infrastructure.parsing.python import SHARED_DIR, SourceSyntaxError, extract


@cache
def _stdlib() -> frozenset[str]:
    names = json.loads((SHARED_DIR / "python-stdlib.json").read_text(encoding="utf-8"))
    return frozenset(names)


def analyze(files: dict[str, bytes]) -> tuple[CodeGraph, dict[str, int]]:
    """그래프와 단계별 소요 시간(ms). 문법 오류가 있는 파일은 표시만 하고 계속한다."""
    started = time.perf_counter()
    facts: dict[str, FileFacts] = {}
    failed: list[str] = []
    for path, source in sorted(files.items()):
        try:
            facts[path] = extract(source)
        except (SourceSyntaxError, RecursionError):
            failed.append(path)
    parsed = time.perf_counter()

    index = build_index(facts, files.keys(), _stdlib())
    edges = [
        edge for path, file_facts in facts.items() for edge in link_file(path, file_facts, index)
    ]
    nodes = [node for path in sorted(files) for node in _nodes(path, files[path], facts.get(path))]
    externals = sorted({e["to"] for e in edges if e["to"].startswith(EXTERNAL)})
    nodes += [_external(node_id) for node_id in externals]
    linked = time.perf_counter()

    graph: CodeGraph = {
        "nodes": nodes,
        "edges": edges,
        "module_index": module_index(index),
        "failed_files": failed,
    }
    timings = {
        "parse": round((parsed - started) * 1000),
        "link": round((linked - parsed) * 1000),
    }
    return graph, timings


def _nodes(path: str, source: bytes, facts: FileFacts | None) -> list[Node]:
    definitions = facts["definitions"] if facts else []
    roles = [role_of(d) for d in definitions]
    layer = layer_of(path, roles)
    lines = source.count(b"\n") + (0 if source.endswith(b"\n") or not source else 1)
    names = [d["name"] for d in definitions]
    module: Node = {
        "id": path,
        "kind": "module",
        "layer": layer,
        "role": None,
        "file": path,
        "span": (1, max(lines, 1)),
        "body_hash": "",
        "metrics": {"lines": lines, "members": sum("." not in name for name in names)},
    }
    return [module] + [
        {
            "id": f"{path}::{d['name']}",
            "kind": d["kind"],
            "layer": layer,
            "role": role,
            "file": path,
            "span": (d["start"], d["end"]),
            "body_hash": d["body_hash"],
            "metrics": {
                "lines": d["end"] - d["start"] + 1,
                "members": sum(name.rpartition(".")[0] == d["name"] for name in names),
            },
        }
        for d, role in zip(definitions, roles, strict=True)
    ]


def _external(node_id: str) -> Node:
    return {
        "id": node_id,
        "kind": "external",
        "layer": "other",
        "role": None,
        "file": None,
        "span": (0, 0),
        "body_hash": "",
        "metrics": {"lines": 0, "members": 0},
    }
