"""영향 범위: 노드를 바꾸면 어디까지 영향이 가는가.

frontend/src/analysis/impact.ts와 같은 규칙이고, shared/fixtures로 결과가 같은지 확인한다.

- 부르거나 상속하는 쪽으로 단계마다 퍼진다.
- import만 하는 파일은 영향받지만 거기서 더 퍼지지 않는다.
- 클래스를 바꾸면 그 안의 메서드도 바뀐 것으로 본다. 파일도 마찬가지다.
- __init__을 바꾸면 클래스를 만드는 쪽도 영향받는다.
"""

from collections import defaultdict, deque
from collections.abc import Iterable

from app.domain.analysis.graph import CodeGraph, file_of


class ImpactIndex:
    """그래프 하나로 여러 번 계산할 때 쓴다."""

    def __init__(self, graph: CodeGraph) -> None:
        self._dependents: dict[str, list[str]] = defaultdict(list)
        self._importers: dict[str, list[str]] = defaultdict(list)
        for edge in graph["edges"]:
            table = self._importers if edge["kind"] == "import" else self._dependents
            table[edge["to"]].append(edge["from"])
        # 파일 → 모든 정의, 정의 → 안쪽 정의
        self._inside: dict[str, list[str]] = defaultdict(list)
        for node in graph["nodes"]:
            path, _, name = node["id"].partition("::")
            if node["kind"] == "external" or not name:
                continue
            self._inside[path].append(node["id"])
            while "." in name:
                name = name.rpartition(".")[0]
                self._inside[f"{path}::{name}"].append(node["id"])

    def impact(self, changed: Iterable[str]) -> dict[str, int]:
        """영향받는 노드 ID → 단계. 바꾼 노드는 0단계다."""
        levels: dict[str, int] = {}
        for start in changed:
            levels[start] = 0
            levels.update(dict.fromkeys(self._inside.get(start, []), 0))
            if start.endswith(".__init__"):
                levels[start.removesuffix(".__init__")] = 0

        queue = deque(levels)
        while queue:
            current = queue.popleft()
            for source in self._dependents.get(current, []):
                if source not in levels:
                    levels[source] = levels[current] + 1
                    queue.append(source)

        importers: dict[str, int] = {}
        for target, level in levels.items():
            for source in self._importers.get(target, []):
                if source not in levels:
                    importers[source] = min(level + 1, importers.get(source, level + 1))
        return levels | importers

    def affected_files(self, changed: list[str]) -> set[str]:
        """영향받는 파일들. 바꾼 노드가 있는 파일은 뺀다."""
        own = {file_of(node_id) for node_id in changed}
        files = {file_of(node_id) for node_id in self.impact(changed)}
        return {path for path in files - own if path is not None}
