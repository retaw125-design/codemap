"""분석 작업자. API와 같은 프로세스에서 돌지만, 무거운 파싱은 별도 프로세스에 맡긴다."""

import asyncio
import logging
import multiprocessing
from concurrent.futures import ProcessPoolExecutor

from app.application.analysis.run import run_next
from app.domain.analysis.graph import CodeGraph
from app.domain.errors import AppError
from app.domain.ports import Store
from app.infrastructure.git.github import GitHub
from app.infrastructure.parsing.analyze import analyze

logger = logging.getLogger("app.worker")

ANALYZE_TIMEOUT_SECONDS = 300


def analyze_in_process(files: dict[str, bytes]) -> tuple[CodeGraph, dict[str, int]]:
    """분석마다 새 프로세스를 쓴다. 파서가 죽거나 멈춰도 앱은 살아 있고 메모리도 바로 돌려받는다."""
    pool = ProcessPoolExecutor(1, mp_context=multiprocessing.get_context("spawn"))
    try:
        return pool.submit(analyze, files).result(timeout=ANALYZE_TIMEOUT_SECONDS)
    except TimeoutError as exc:
        for process in pool._processes.values():
            process.kill()
        raise AppError(
            status_code=422,
            code="ANALYSIS_TIMEOUT",
            message="분석이 너무 오래 걸려 멈췄습니다. 더 작은 저장소로 시도해 주세요.",
        ) from exc
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


async def work(store: Store, github: GitHub, wake: asyncio.Event) -> None:
    """깨울 때마다 대기 중인 작업을 하나씩 모두 처리한다."""
    while True:
        wake.clear()
        try:
            while await asyncio.to_thread(run_next, store, github.download, analyze_in_process):
                pass
        except Exception:
            logger.exception("worker failed")
        await wake.wait()
