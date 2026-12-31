import os
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.health import DatabaseCheck, get_database_check
from app.config import Settings
from app.domain.errors import AppError
from app.main import create_app

ENV_VARS = (
    "APP_ENV",
    "DATABASE_PATH",
    "FRONTEND_DIST",
    "GITHUB_TOKEN",
    "OPENAI_API_KEY",
    "OPENAI_MODEL",
    "PAGES_PROJECT_NAME",
)


# 셸에 진짜 키가 있어도 테스트가 OpenAI나 GitHub를 부르지 않게, 어떤 픽스처보다 먼저 지운다.
for _name in ENV_VARS:
    os.environ.pop(_name, None)


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """개발자 컴퓨터의 환경변수나 .env가 테스트 결과를 바꾸지 않게 한다."""
    for name in ENV_VARS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "codemap.db"))
    monkeypatch.setenv("FRONTEND_DIST", str(tmp_path / "no-dist"))


async def _database_ok() -> None:
    return None


async def _database_down() -> None:
    raise AppError(
        status_code=503,
        code="DATABASE_UNAVAILABLE",
        message="데이터베이스에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.",
        detail="fake: connection refused",
    )


def make_client(
    settings: Settings | None = None,
    database_check: DatabaseCheck = _database_ok,
) -> TestClient:
    app = create_app(settings or Settings(_env_file=None))
    app.dependency_overrides[get_database_check] = lambda: database_check
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def client_factory() -> Callable[..., TestClient]:
    return make_client


@pytest.fixture
def client() -> Iterator[TestClient]:
    yield make_client()


@pytest.fixture
def database_down() -> DatabaseCheck:
    return _database_down
