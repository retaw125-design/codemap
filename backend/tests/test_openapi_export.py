"""앱을 import하고 OpenAPI를 내보내는 데 DB 접속이나 환경변수가 필요 없어야 한다.

프론트 타입 생성(npm run gen:api)과 CI가 DB 없이 돌아가기 위한 조건이다.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _minimal_env(**extra: str) -> dict[str, str]:
    env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/tmp")}
    env.update(extra)
    return env


def _export(tmp_path: Path, env: dict[str, str]) -> dict[str, object]:
    out = tmp_path / "openapi.json"
    subprocess.run(
        [sys.executable, "-m", "scripts.export_openapi", str(out)],
        cwd=BACKEND_DIR,
        env=env,
        check=True,
        timeout=30,
    )
    result: dict[str, object] = json.loads(out.read_text(encoding="utf-8"))
    return result


def test_export_needs_no_env_and_creates_no_database(tmp_path: Path) -> None:
    database = tmp_path / "codemap.db"
    spec = _export(tmp_path, _minimal_env(DATABASE_PATH=str(database)))
    assert "/health" in spec["paths"]  # type: ignore[operator]
    assert not database.exists()


def test_error_response_schema_is_published(tmp_path: Path) -> None:
    spec = _export(tmp_path, _minimal_env())
    schemas = spec["components"]["schemas"]  # type: ignore[index]
    error = schemas["ErrorResponse"]
    assert set(error["required"]) == {"code", "message", "request_id"}
    assert "detail" in error["properties"]
    assert "HTTPValidationError" not in schemas


def test_export_is_deterministic(tmp_path: Path) -> None:
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    _export(tmp_path / "a", _minimal_env())
    _export(tmp_path / "b", _minimal_env())
    assert (tmp_path / "a" / "openapi.json").read_bytes() == (
        tmp_path / "b" / "openapi.json"
    ).read_bytes()
