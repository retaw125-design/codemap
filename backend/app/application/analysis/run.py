"""분석 작업 하나를 끝까지 실행한다."""

import logging
import time
from collections.abc import Callable

from app.domain.analysis.graph import SCHEMA_VERSION, CodeGraph
from app.domain.errors import AppError
from app.domain.learning.questions import impact_questions
from app.domain.ports import Analysis, Store

logger = logging.getLogger("app.analysis")

Download = Callable[[str, str, str], dict[str, bytes]]
Analyze = Callable[[dict[str, bytes]], tuple[CodeGraph, dict[str, int]]]


def run_next(store: Store, download: Download, analyze: Analyze) -> bool:
    """대기 중인 작업이 있었으면 True. 작업이 실패해도 예외를 던지지 않는다."""
    job = store.claim()
    if job is None:
        return False
    try:
        _run(job, store, download, analyze)
    except AppError as exc:
        store.fail(job["id"], exc.code, exc.message)
    except Exception:
        logger.exception("analysis %s failed", job["id"])
        store.fail(
            job["id"],
            "ANALYSIS_FAILED",
            "분석하는 중에 문제가 생겼습니다. 다시 시도해도 같으면 다른 저장소로 해 주세요.",
        )
    return True


def _run(job: Analysis, store: Store, download: Download, analyze: Analyze) -> None:
    started = time.perf_counter()
    sources = download(job["owner"], job["name"], job["commit_sha"])
    downloaded = time.perf_counter()
    graph, timings = analyze(sources)
    questions = impact_questions(graph)
    timings["download"] = round((downloaded - started) * 1000)
    store.finish(job["id"], SCHEMA_VERSION, graph, sources, questions, timings)
    logger.info("analysis %s done files=%d timings=%s", job["id"], len(sources), timings)
