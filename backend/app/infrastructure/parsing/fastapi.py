"""FastAPI 인식기: 데코레이터와 부모 클래스를 보고 정의의 역할을 정한다."""

from app.domain.analysis.facts import Definition

_ROUTE_METHODS = {"get", "post", "put", "patch", "delete", "options", "head", "trace"} | {
    "api_route",
    "route",
    "websocket",
}


def role_of(definition: Definition) -> str | None:
    if definition["is_table"]:
        return "db_model"
    for name in definition["decorators"]:
        owner, _, method = name.rpartition(".")
        if owner and method in _ROUTE_METHODS:
            return "api_endpoint"
    if any(base.rpartition(".")[2] == "BaseModel" for base in definition["bases"]):
        return "schema"
    return None
