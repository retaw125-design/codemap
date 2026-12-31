"""/health는 DB 연결까지 확인한다 (무중단 배포 규칙)."""

from collections.abc import Callable

from fastapi.testclient import TestClient

from app.api.health import DatabaseCheck
from app.config import Settings
from app.main import create_app


def test_health_ok_when_database_ok(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "database": "ok"}


def test_health_503_when_database_down(
    client_factory: Callable[..., TestClient], database_down: DatabaseCheck
) -> None:
    res = client_factory(database_check=database_down).get("/health")
    assert res.status_code == 503
    body = res.json()
    assert body["code"] == "DATABASE_UNAVAILABLE"
    assert body["request_id"] == res.headers["x-request-id"]


def test_health_checks_the_real_database_file() -> None:
    """실제 lifespan: 시작하면 DB 파일이 만들어지고 /health가 정상이다."""
    with TestClient(create_app(Settings(_env_file=None))) as client:
        assert client.get("/health").json() == {"status": "ok", "database": "ok"}
