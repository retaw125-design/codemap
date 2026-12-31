"""연결 해석: 파일별 사실 → 그래프의 연결.

frontend/src/analysis/link.ts가 같은 규칙을 구현한다. 규칙을 바꾸면 양쪽을 함께 고치고
shared/fixtures로 결과가 같은지 확인한다.

대상(target)은 문자열 하나로 표현한다.
  "app/feed.py"            파일(모듈)
  "app/feed.py::Feed.get"  클래스·함수
  "external::fastapi"      외부 라이브러리
  "app/services/"          __init__.py가 없는 패키지 폴더
"""

import posixpath
from collections.abc import Mapping, Set
from dataclasses import dataclass, field

from app.domain.analysis.facts import FileFacts, Import, Variable
from app.domain.analysis.graph import EXTERNAL, Confidence, Edge, EdgeKind, ModuleIndex

Resolved = tuple[str, Confidence]

_INIT = "__init__.py"
_MAX_REEXPORT_DEPTH = 20


@dataclass
class Index:
    """저장소 전체를 가로지르는 이름 정보."""

    files: Set[str]
    symbols: Mapping[str, Set[str]]  # 파일 → 그 파일에 정의된 전체 이름들
    stdlib: Set[str]
    reexports: dict[str, dict[str, str]] = field(default_factory=dict)
    bases: dict[str, list[str]] = field(default_factory=dict)  # 클래스 ID → 부모 클래스 ID들
    dirs: Set[str] = field(init=False)
    roots: list[str] = field(init=False)

    def __post_init__(self) -> None:
        dirs = {""}
        for path in self.files:
            parent = posixpath.dirname(path)
            while parent:
                dirs.add(parent)
                parent = posixpath.dirname(parent)
        self.dirs = dirs
        # 최상위 패키지를 담은 폴더 (예: src/). 조상 폴더에서 못 찾은 import의 다음 후보다.
        self.roots = sorted(
            {
                posixpath.dirname(d)
                for d in dirs
                if d and self._is_package(d) and not self._is_package(posixpath.dirname(d))
            },
            key=lambda d: (len(d), d),
        )

    def _is_package(self, directory: str) -> bool:
        return posixpath.join(directory, _INIT) in self.files

    def locate(self, directory: str, parts: list[str]) -> str | None:
        """폴더 아래에서 a.b.c에 해당하는 파일이나 폴더."""
        base = posixpath.join(directory, *parts)
        if parts and f"{base}.py" in self.files:
            return f"{base}.py"
        if self._is_package(base):
            return posixpath.join(base, _INIT)
        return f"{base}/" if base in self.dirs and base else None

    def module(self, dotted: str, importer: str) -> str:
        """import 문의 모듈 이름 → 대상. 저장소 안에 없으면 외부 라이브러리다."""
        directory = posixpath.dirname(importer)
        name = dotted.lstrip(".")
        parts = name.split(".") if name else []
        level = len(dotted) - len(name)
        if level:
            for _ in range(level - 1):
                directory = posixpath.dirname(directory)
            return self.locate(directory, parts) or f"{EXTERNAL}{dotted}"

        if parts[0] not in self.stdlib:
            candidates = []
            while True:
                if not self._is_package(directory):
                    candidates.append(directory)
                if not directory:
                    break
                directory = posixpath.dirname(directory)
            for root in (*candidates, *self.roots):
                if found := self.locate(root, parts):
                    return found
        return f"{EXTERNAL}{parts[0]}"

    def exported(self, target: str, name: str) -> str | None:
        """모듈이나 폴더에서 이름 하나를 꺼낸다."""
        if target.endswith("/"):
            return self.locate(target[:-1], [name])
        if name in self.symbols.get(target, ()):
            return f"{target}::{name}"
        if found := self.reexports.get(target, {}).get(name):
            return found
        if posixpath.basename(target) == _INIT:
            return self.locate(posixpath.dirname(target), [name])
        return None

    def member(self, class_id: str, name: str) -> Resolved | None:
        """클래스의 메서드. 부모 클래스까지 찾는다."""
        queue, seen = [class_id], {class_id}
        while queue:
            current = queue.pop(0)
            if "::" not in current or current.startswith(EXTERNAL):
                continue
            path, qualified = current.split("::", 1)
            if f"{qualified}.{name}" in self.symbols.get(path, ()):
                return f"{current}.{name}", "exact" if current == class_id else "inferred"
            for base in self.bases.get(current, []):
                if base not in seen:
                    seen.add(base)
                    queue.append(base)
        return None


def build_index(facts: Mapping[str, FileFacts], files: Set[str], stdlib: Set[str]) -> Index:
    index = Index(
        files=files,
        symbols={path: {d["name"] for d in f["definitions"]} for path, f in facts.items()},
        stdlib=stdlib,
    )
    _collect_reexports(index, facts)
    for path, file_facts in facts.items():
        index.bases.update(_FileScope(path, file_facts, index).bases)
    return index


def _collect_reexports(index: Index, facts: Mapping[str, FileFacts]) -> None:
    """다시 내보내기가 여러 단계로 이어질 수 있어 더 바뀌지 않을 때까지 반복한다."""
    for _ in range(_MAX_REEXPORT_DEPTH):
        changed = False
        for path, file_facts in facts.items():
            current = index.reexports.get(path, {})
            found = {
                name: target
                for name, target in _bindings(path, file_facts["imports"], index).items()
                if "." not in name
                and not target.startswith(EXTERNAL)
                and name not in index.symbols[path]
            }
            if found != current:
                index.reexports[path] = found
                changed = True
        if not changed:
            break
    index.reexports = {path: names for path, names in index.reexports.items() if names}


def _import_target(item: Import, path: str, index: Index) -> str:
    module = index.module(item["module"], path)
    if item["name"] in (None, "*") or module.startswith(EXTERNAL):
        return module
    return index.exported(module, item["name"] or "") or module


def _bindings(path: str, imports: list[Import], index: Index) -> dict[str, str]:
    """import로 파일 안에 생긴 이름 → 대상."""
    names: dict[str, str] = {}
    for item in imports:
        target = _import_target(item, path, index)
        if item["name"] == "*":
            if not target.startswith(EXTERNAL) and not target.endswith("/"):
                names.update(index.reexports.get(target, {}))
                for symbol in index.symbols.get(target, ()):
                    if "." not in symbol and not symbol.startswith("_"):
                        names[symbol] = f"{target}::{symbol}"
        else:
            names[item["alias"] or item["name"] or item["module"]] = target
    return names


class _FileScope:
    """파일 하나 안에서의 이름 해석."""

    def __init__(self, path: str, facts: FileFacts, index: Index) -> None:
        self.path = path
        self.index = index
        self.symbols = index.symbols.get(path, set())
        self.bindings = _bindings(path, facts["imports"], index)
        self.classes = {d["name"] for d in facts["definitions"] if d["kind"] == "class"}
        self.types: dict[tuple[str, str], str] = {}
        self._collect_types(facts)
        self.bases = {
            f"{path}::{d['name']}": [
                resolved[0]
                for base in d["bases"]
                if (resolved := self.resolve(base, _parent(d["name"])))
            ]
            for d in facts["definitions"]
            if d["kind"] == "class"
        }

    def _collect_types(self, facts: FileFacts) -> None:
        for variable in facts["variables"]:
            if variable["type"]:
                self.types.setdefault(self._key(variable), variable["type"])
        for variable in facts["variables"]:
            if variable["alias"]:
                source = self.types.get((variable["scope"], variable["alias"]))
                if source:
                    self.types.setdefault(self._key(variable), source)

    def _key(self, variable: Variable) -> tuple[str, str]:
        """(범위, 이름). self.x는 메서드가 아니라 클래스의 것이다."""
        scope, name = variable["scope"], variable["name"]
        if name.startswith("self."):
            scope = self.enclosing_class(scope) or scope
        return scope, name

    def enclosing_class(self, scope: str) -> str | None:
        while scope:
            if scope in self.classes:
                return scope
            scope = _parent(scope)
        return None

    def resolve(self, dotted: str, scope: str) -> Resolved | None:
        parts = dotted.split(".")
        own_class = self.enclosing_class(scope)

        if parts[0] == "super()":
            for base in self.index.bases.get(f"{self.path}::{own_class}", []):
                if found := self.index.member(base, parts[1]):
                    return found[0], "inferred"
            return None

        if parts[0] in ("self", "cls") and own_class:
            if len(parts) == 1:
                return None
            if found := self.index.member(f"{self.path}::{own_class}", parts[1]):
                return found
            if len(parts) == 2:
                return None
            return self._via_type(own_class, f"self.{parts[1]}", parts[2:])

        # 안쪽 범위부터 바깥으로. 클래스 범위의 이름은 메서드 안에서 바로 보이지 않는다.
        current = scope
        while current:
            if current not in self.classes or current == scope:
                if f"{current}.{parts[0]}" in self.symbols:
                    return self.walk(f"{self.path}::{current}.{parts[0]}", parts[1:])
                if (current, parts[0]) in self.types:
                    return self._via_type(current, parts[0], parts[1:])
            current = _parent(current)
        if parts[0] in self.symbols:
            return self.walk(f"{self.path}::{parts[0]}", parts[1:])
        if ("", parts[0]) in self.types and parts[0] not in self.bindings:
            return self._via_type("", parts[0], parts[1:])
        for size in range(len(parts), 0, -1):
            if target := self.bindings.get(".".join(parts[:size])):
                return self.walk(target, parts[size:])
        return None

    def _via_type(self, owner: str, name: str, rest: list[str]) -> Resolved | None:
        """변수의 타입이 저장소 안의 클래스일 때만 잇는다."""
        type_name = self.types.get((owner, name))
        if not type_name or not rest or type_name.split(".")[0] == name:
            return None
        resolved = self.resolve(type_name, owner)
        if resolved is None or "::" not in resolved[0] or resolved[0].startswith(EXTERNAL):
            return None
        found = self.index.member(resolved[0], rest[0])
        return (found[0], "inferred") if found else None

    def walk(self, target: str, rest: list[str]) -> Resolved | None:
        """대상에서 .a.b를 따라간다."""
        while rest and not target.startswith(EXTERNAL):
            if "::" in target:
                found = self.index.member(target, rest[0])
                return found or (target, "inferred")
            following = self.index.exported(target, rest[0])
            if following is None:
                return None if target.endswith("/") else (target, "inferred")
            target, rest = following, rest[1:]
        return None if target.endswith("/") else (target, "exact")


def _parent(scope: str) -> str:
    return scope.rpartition(".")[0]


def link_file(path: str, facts: FileFacts, index: Index) -> list[Edge]:
    """파일 하나에서 나가는 연결. 자기 자신으로 가는 연결(재귀)은 뺀다."""
    scope = _FileScope(path, facts, index)
    edges: dict[tuple[str, str, EdgeKind], Confidence] = {}

    def add(source: str, target: str, kind: EdgeKind, confidence: Confidence) -> None:
        if source == target or target.endswith("/"):
            return
        key = (source, target, kind)
        if edges.get(key) != "exact":
            edges[key] = confidence

    for item in facts["imports"]:
        add(path, _import_target(item, path, index), "import", "exact")
    for class_id, bases in scope.bases.items():
        for base in bases:
            add(class_id, base, "inherit", "exact")
    for call in facts["calls"]:
        if resolved := scope.resolve(call["callee"], call["scope"]):
            source = f"{path}::{call['scope']}" if call["scope"] else path
            add(source, resolved[0], "call", resolved[1])

    return [
        {"from": source, "to": target, "kind": kind, "confidence": confidence}
        for (source, target, kind), confidence in sorted(edges.items())
    ]


def module_index(index: Index) -> ModuleIndex:
    return {"files": sorted(index.files), "reexports": index.reexports}
