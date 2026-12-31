"""문제 출제와 위치 채점. LLM 없이 그래프만으로 계산한다."""

from app.domain.analysis.graph import CodeGraph
from app.domain.analysis.impact import ImpactIndex
from app.domain.ports import NewQuestion

MAX_QUESTIONS = 30
MAX_ANSWERS = 8
_LABELS = {"class": "클래스", "function": "함수", "method": "메서드"}


def impact_questions(graph: CodeGraph) -> list[NewQuestion]:
    """영향 범위 문제. 파일마다 돌아가며 골라 한 파일에 몰리지 않게 한다."""
    index = ImpactIndex(graph)
    by_file: dict[str, list[NewQuestion]] = {}
    for node in graph["nodes"]:
        name = node["id"].rpartition("::")[2]
        if node["kind"] not in _LABELS or node["file"] is None or name.endswith("__"):
            continue
        answer = sorted(index.affected_files([node["id"]]))
        if not 1 <= len(answer) <= MAX_ANSWERS:
            continue
        by_file.setdefault(node["file"], []).append(
            {
                "type": "impact",
                "target_node_id": node["id"],
                "prompt": f"{node['file']}의 {_LABELS[node['kind']]} {name} 동작을 바꾸면"
                " 영향받는 다른 파일을 모두 고르세요.",
                "answer_files": answer,
                "rationale": None,
            }
        )
    # 정답이 여럿인 문제가 더 배울 것이 많다.
    queues = [sorted(qs, key=lambda q: -len(q["answer_files"])) for qs in by_file.values()]
    picked: list[NewQuestion] = []
    for turn in range(max(map(len, queues), default=0)):
        picked += [queue[turn] for queue in queues if turn < len(queue)]
    return picked[:MAX_QUESTIONS]


def location_score(selected: set[str], answer: set[str]) -> float:
    """F1 점수: 빠뜨려도, 아무거나 다 골라도 깎인다."""
    if not selected:
        return 0.0
    return round(2 * len(selected & answer) / (len(selected) + len(answer)), 3)
