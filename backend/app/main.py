"""앱 조립. import와 create_app()은 DB 접속이나 환경변수를 요구하지 않는다.

DB 파일과 작업자는 앱이 실제로 시작될 때(lifespan)만 만든다.
그래서 OpenAPI 내보내기와 테스트는 DB 없이 돌아간다.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import partial

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import SecretStr
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.types import Scope

from app.api import health, routes
from app.api.errors import ErrorResponse, UnexpectedErrorMiddleware, register_error_handlers
from app.api.request_id import HEADER as REQUEST_ID_HEADER
from app.api.request_id import RequestIdMiddleware
from app.config import Settings
from app.infrastructure.git.github import GitHub
from app.infrastructure.llm.gateway import OpenAIGateway
from app.infrastructure.persistence.store import SqliteStore
from app.worker import work


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings
    store = SqliteStore(settings.database_path)
    await asyncio.to_thread(store.migrate)
    await asyncio.to_thread(store.requeue_interrupted)
    app.state.store = store
    app.state.check_database = partial(asyncio.to_thread, store.ping)

    wake = asyncio.Event()
    loop = asyncio.get_running_loop()
    app.state.wake_worker = partial(loop.call_soon_threadsafe, wake.set)
    app.state.github = GitHub(_secret(settings.github_token))
    app.state.gateway = OpenAIGateway(
        _secret(settings.openai_api_key), settings.openai_model, store.record_llm_call
    )
    worker = asyncio.create_task(work(store, app.state.github, wake))
    try:
        yield
    finally:
        worker.cancel()


def _secret(value: SecretStr | None) -> str | None:
    return value.get_secret_value() if value else None


class _Pages(StaticFiles):
    """빌드한 화면. /map/3 같은 화면 주소를 새로고침해도 index.html을 준다."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            return await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code == 404 and not path.startswith(("api/", "assets/")):
                return await super().get_response("index.html", scope)
            raise


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(
        title="CodeMap API",
        version="0.1.0",
        lifespan=lifespan,
        # 모든 경로의 에러 응답을 ErrorResponse로 문서화한다 (기본 HTTPValidationError 대신).
        responses={"default": {"model": ErrorResponse, "description": "에러 응답"}},
    )
    app.state.settings = settings

    register_error_handlers(app)
    # CORS 안쪽에서 예상 못한 예외를 처리해 500 응답에도 CORS 헤더가 붙게 한다.
    app.add_middleware(UnexpectedErrorMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=settings.cors_origin_regex,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[REQUEST_ID_HEADER],
    )
    # 마지막에 추가한 미들웨어가 가장 바깥에서 실행된다. CORS 응답에도 request_id가 붙는다.
    app.add_middleware(RequestIdMiddleware)

    app.include_router(health.router)
    app.include_router(routes.router)
    if (settings.frontend_dist / "index.html").is_file():
        app.mount("/", _Pages(directory=settings.frontend_dist, html=True))
    return app


app = create_app()
