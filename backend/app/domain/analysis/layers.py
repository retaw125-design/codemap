"""레이어 판정: 파일의 역할(인식기 결과)을 먼저 보고, 없으면 폴더·파일 이름으로 정한다."""

import re
from collections.abc import Collection

from app.domain.analysis.graph import Layer

_NAMES: dict[Layer, set[str]] = {
    "api": {"api", "apis", "router", "routers", "route", "routes", "endpoint", "endpoints"}
    | {"view", "views", "controller", "controllers", "handler", "handlers"},
    "service": {"service", "services", "usecase", "usecases", "application", "domain", "logic"},
    "repository": {"repository", "repositories", "repo", "repos", "crud", "dao", "db", "database"}
    | {"persistence", "storage", "migrations", "alembic"},
    "model": {"model", "models", "entity", "entities", "schema", "schemas", "dto", "dtos"},
}


def layer_of(path: str, roles: Collection[str | None]) -> Layer:
    if "api_endpoint" in roles:
        return "api"
    if "db_model" in roles:
        return "model"
    *folders, filename = path.split("/")
    stem = filename.removesuffix(".py")
    # 파일에 가까운 이름일수록 믿는다. feed_service.py처럼 붙은 이름은 끝 단어를 본다.
    if stem.startswith("test_") or stem == "conftest" or "tests" in folders or "test" in folders:
        return "other"
    for name in (stem, *reversed(folders)):
        words = re.split(r"[_\-]", name.lower())
        for candidate in (name.lower(), words[-1]):
            for layer, names in _NAMES.items():
                if candidate in names:
                    return layer
    return "other"
