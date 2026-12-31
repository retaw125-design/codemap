"""Python 어댑터: 원문 → FileFacts. 무엇을 뽑을지는 shared/queries의 쿼리가 정한다."""

import hashlib
import os
import re
from functools import cache
from pathlib import Path

import tree_sitter_python
from tree_sitter import Language, Node, Parser, Query, QueryCursor

from app.domain.analysis.facts import Call, Definition, FileFacts, Import, Variable

# 저장소에서는 최상위 shared/, 배포 이미지에서는 SHARED_DIR(Dockerfile)을 쓴다.
SHARED_DIR = Path(os.environ.get("SHARED_DIR") or Path(__file__).resolve().parents[4] / "shared")

# 이름과 점으로만 된 호출 대상. 앞에 super()가 붙은 것도 해석할 수 있다.
_CALLEE = re.compile(r"^(super\(\)\.)?\w+(\.\w+)*$")
_DEFINITION_TYPES = ("class_definition", "function_definition")


class SourceSyntaxError(Exception):
    """문법 오류가 있어 분석할 수 없는 파일."""


@cache
def _language() -> tuple[Parser, Query]:
    language = Language(tree_sitter_python.language())
    query = (SHARED_DIR / "queries" / "python" / "extract.scm").read_text(encoding="utf-8")
    return Parser(language), Query(language, query)


def extract(source: bytes) -> FileFacts:
    parser, query = _language()
    root = parser.parse(source).root_node
    if root.has_error:
        raise SourceSyntaxError

    definitions: dict[int, Definition] = {}  # 문법 노드 ID → 정의
    imports: list[Import] = []
    calls: list[Call] = []
    variables: list[Variable] = []

    matches = [
        {name: nodes[0] for name, nodes in captures.items()}
        for _, captures in QueryCursor(query).matches(root)
    ]

    for match in matches:
        node = match.get("def.class") or match.get("def.function")
        if node is not None:
            definitions[node.id] = _definition(node)

    for match in matches:
        if owner := match.get("base.class"):
            definitions[owner.id]["bases"].append(_text(match["base.name"]))
        elif owner := match.get("table.class"):
            definitions[owner.id]["is_table"] = True
        elif target := match.get("decorator.target"):
            definitions[target.id]["decorators"].append(_text(match["decorator.name"]))
        elif module := match.get("import.module"):
            imports.append({"module": _text(module), "name": None, "alias": _alias(match)})
        elif module := match.get("import.from"):
            name = "*" if "import.wildcard" in match else _text(match["import.name"])
            imports.append({"module": _text(module), "name": name, "alias": _alias(match)})
        elif callee := match.get("call.callee"):
            text = _text(callee)
            if _CALLEE.fullmatch(text):
                calls.append({"scope": _scope(callee), "callee": text})
        elif variable := match.get("var.name"):
            type_node, alias_node = match.get("var.type"), match.get("var.alias")
            variables.append(
                {
                    "scope": _scope(variable),
                    "name": _text(variable),
                    "type": _text(type_node) if type_node else None,
                    "alias": _text(alias_node) if alias_node else None,
                }
            )

    # 같은 이름이 여러 번 정의되면(overload, setter 등) 파이썬처럼 마지막 것이 남는다.
    by_name = {d["name"]: d for d in sorted(definitions.values(), key=lambda d: d["start"])}
    return {
        "definitions": sorted(by_name.values(), key=lambda d: (d["start"], d["name"])),
        "imports": imports,
        "calls": calls,
        "variables": variables,
    }


def _definition(node: Node) -> Definition:
    parent = _enclosing(node)
    outer = node.parent if node.parent and node.parent.type == "decorated_definition" else node
    if node.type == "class_definition":
        kind = "class"
    else:
        kind = "method" if parent is not None and parent.type == "class_definition" else "function"
    body = node.child_by_field_name("body")
    return {
        "name": _qualified(node),
        "kind": kind,  # type: ignore[typeddict-item]
        "start": outer.start_point[0] + 1,
        "end": node.end_point[0] + 1,
        "bases": [],
        "decorators": [],
        "is_table": False,
        "body_hash": hashlib.sha256((body.text if body else None) or b"").hexdigest()[:16],
    }


def _alias(match: dict[str, Node]) -> str | None:
    node = match.get("import.alias")
    return _text(node) if node else None


def _text(node: Node) -> str:
    return re.sub(r"\s", "", (node.text or b"").decode("utf-8", errors="replace"))


def _enclosing(node: Node) -> Node | None:
    parent = node.parent
    while parent is not None and parent.type not in _DEFINITION_TYPES:
        parent = parent.parent
    return parent


def _qualified(node: Node) -> str:
    names: list[str] = []
    current: Node | None = node
    while current is not None:
        name = current.child_by_field_name("name")
        if name is not None:
            names.append(_text(name))
        current = _enclosing(current)
    return ".".join(reversed(names))


def _scope(node: Node) -> str:
    owner = _enclosing(node)
    return _qualified(owner) if owner is not None else ""
