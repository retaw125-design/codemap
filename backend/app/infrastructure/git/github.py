"""공개 GitHub 저장소 가져오기. 받은 코드는 읽기만 하고 절대 실행하지 않는다.

디스크에 풀지 않고 압축 흐름에서 .py 파일만 메모리로 읽는다.
그래서 심볼릭 링크나 상위 폴더로 빠져나가는 경로가 끼어들 자리가 없다.
"""

import gzip
import re
import tarfile
import tempfile
from typing import IO

import httpx2

from app.domain.errors import AppError

MAX_REPO_KB = 200_000  # GitHub가 알려주는 저장소 크기 (이력 포함)
MAX_DOWNLOAD_BYTES = 100_000_000
MAX_UNPACKED_BYTES = 500_000_000
MAX_FILE_BYTES = 1_000_000
MAX_FILES = 2_000

_REPO = re.compile(
    r"^(?:(?:https?://)?(?:www\.)?github\.com/|git@github\.com:)?"
    r"(?P<owner>[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))/(?P<name>[A-Za-z0-9._-]{1,100}?)"
    r"(?:\.git)?(?:[/?#].*)?$"
)
_SKIPPED_FOLDERS = {"node_modules", "site-packages", ".venv", "venv", "__pycache__"}


def parse_repo(text: str) -> tuple[str, str]:
    match = _REPO.fullmatch(text.strip())
    if match is None or set(match["name"]) == {"."}:
        raise AppError(
            status_code=422,
            code="ANALYSIS_INVALID_URL",
            message="GitHub 저장소 주소를 넣어 주세요. 예: https://github.com/fastapi/typer",
        )
    return match["owner"], match["name"]


def _too_large() -> AppError:
    return AppError(
        status_code=422,
        code="ANALYSIS_REPO_TOO_LARGE",
        message="저장소가 너무 커서 분석할 수 없습니다. 더 작은 저장소로 시도해 주세요.",
    )


def _unreachable(exc: Exception) -> AppError:
    return AppError(
        status_code=502,
        code="GITHUB_UNAVAILABLE",
        message="GitHub에 연결할 수 없습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.",
        detail=repr(exc),
    )


class GitHub:
    def __init__(self, token: str | None, transport: httpx2.BaseTransport | None = None) -> None:
        self._headers = {"User-Agent": "codemap", "X-GitHub-Api-Version": "2022-11-28"}
        if token:
            self._headers["Authorization"] = f"Bearer {token}"
        self._transport = transport

    def _client(self) -> httpx2.Client:
        return httpx2.Client(
            headers=self._headers, timeout=30, follow_redirects=True, transport=self._transport
        )

    def resolve(self, owner: str, name: str) -> tuple[str, str, str]:
        """내려받기 전 확인. (소유자, 이름, 최신 커밋)을 GitHub의 정식 표기로 돌려준다."""
        url = f"https://api.github.com/repos/{owner}/{name}"
        try:
            with self._client() as client:
                response = client.get(url)
                self._check(response)
                repo = response.json()
                if repo["private"]:
                    raise self._not_found()
                if repo["size"] > MAX_REPO_KB:
                    raise _too_large()
                commit = client.get(
                    f"https://api.github.com/repos/{repo['full_name']}/commits/HEAD",
                    headers={"Accept": "application/vnd.github.sha"},
                )
                if commit.status_code == 409:
                    raise unsupported("빈 저장소입니다. 코드가 있는 저장소로 시도해 주세요.")
                self._check(commit)
        except httpx2.HTTPError as exc:
            raise _unreachable(exc) from exc
        owner, name = repo["full_name"].split("/")
        return owner, name, commit.text.strip()

    def _check(self, response: httpx2.Response) -> None:
        if response.status_code == 404:
            raise self._not_found()
        limited = response.headers.get("x-ratelimit-remaining") == "0"
        if response.status_code == 429 or (response.status_code == 403 and limited):
            raise AppError(
                status_code=429,
                code="GITHUB_RATE_LIMITED",
                message="GitHub 요청 한도를 다 썼습니다. 한 시간 뒤에 다시 시도하거나"
                " backend/.env에 GITHUB_TOKEN을 넣어 주세요.",
            )
        if response.status_code == 401:
            raise AppError(
                status_code=502,
                code="GITHUB_TOKEN_INVALID",
                message="backend/.env의 GITHUB_TOKEN이 만료됐거나 잘못됐습니다."
                " 새로 발급하거나 지워 주세요.",
            )
        response.raise_for_status()

    @staticmethod
    def _not_found() -> AppError:
        return AppError(
            status_code=404,
            code="ANALYSIS_REPO_NOT_FOUND",
            message="저장소를 찾을 수 없습니다. 주소가 맞는지, 공개 저장소인지 확인해 주세요.",
        )

    def download(self, owner: str, name: str, commit_sha: str) -> dict[str, bytes]:
        """경로 → .py 원문."""
        url = f"https://api.github.com/repos/{owner}/{name}/tarball/{commit_sha}"
        with tempfile.TemporaryFile() as archive:
            try:
                with self._client() as client, client.stream("GET", url) as response:
                    self._check(response)
                    size = 0
                    for chunk in response.iter_bytes():
                        size += len(chunk)
                        if size > MAX_DOWNLOAD_BYTES:
                            raise _too_large()
                        archive.write(chunk)
            except httpx2.HTTPError as exc:
                raise _unreachable(exc) from exc
            archive.seek(0)
            return read_archive(archive)


def unsupported(message: str) -> AppError:
    return AppError(status_code=422, code="ANALYSIS_UNSUPPORTED_REPO", message=message)


class _Limited:
    """압축이 풀린 총량을 센다. 압축 폭탄이면 중간에 멈춘다."""

    def __init__(self, stream: gzip.GzipFile) -> None:
        self._stream = stream
        self._total = 0

    def read(self, size: int = -1) -> bytes:
        data = self._stream.read(size)
        self._total += len(data)
        if self._total > MAX_UNPACKED_BYTES:
            raise _too_large()
        return data


def read_archive(archive: IO[bytes]) -> dict[str, bytes]:

    files: dict[str, bytes] = {}
    try:
        with (
            gzip.GzipFile(fileobj=archive) as unpacked,
            tarfile.open(fileobj=_Limited(unpacked), mode="r|") as tar,  # type: ignore[call-overload]
        ):
            for member in tar:
                # 맨 앞은 GitHub가 붙인 "소유자-저장소-커밋" 폴더다.
                path = member.name.partition("/")[2]
                if (
                    not member.isreg()
                    or not path.endswith(".py")
                    or member.size > MAX_FILE_BYTES
                    or _SKIPPED_FOLDERS.intersection(path.split("/"))
                ):
                    continue
                if len(files) >= MAX_FILES:
                    raise _too_large()
                content = tar.extractfile(member)
                if content is not None:
                    files[path] = content.read()
    except (tarfile.TarError, OSError, EOFError) as exc:
        raise unsupported("저장소 압축 파일을 읽을 수 없습니다. 다시 시도해 주세요.") from exc
    if not files:
        raise unsupported("Python 파일이 없는 저장소입니다. Python 저장소로 시도해 주세요.")
    return files
