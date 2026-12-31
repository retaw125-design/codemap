"""파일 하나에서 뽑은 사실. 추출(infrastructure/parsing)과 연결 해석(link)이 주고받는 형식이다.

브라우저의 frontend/src/analysis/types.ts와 같은 모양이다.
"""

from typing import Literal, TypedDict


class Definition(TypedDict):
    name: str  # 파일 안에서의 전체 이름 (예: FeedService.recommend)
    kind: Literal["class", "function", "method"]
    start: int  # 1부터 세는 줄 번호
    end: int
    bases: list[str]
    decorators: list[str]
    is_table: bool
    body_hash: str


class Import(TypedDict):
    module: str  # "a.b" 또는 상대 경로 ".x"
    name: str | None  # from import의 이름. import 문이면 None, 전부 가져오면 "*"
    alias: str | None


class Call(TypedDict):
    scope: str  # 부르는 쪽의 전체 이름. 모듈 수준이면 ""
    callee: str


class Variable(TypedDict):
    scope: str
    name: str
    type: str | None
    alias: str | None  # self.repo = repo 처럼 다른 변수를 그대로 넣은 경우


class FileFacts(TypedDict):
    definitions: list[Definition]
    imports: list[Import]
    calls: list[Call]
    variables: list[Variable]
