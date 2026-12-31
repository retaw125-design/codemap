"""저장소 가져오기: 주소 해석, 내려받기 전 확인, 압축 파일의 안전한 읽기."""

import gzip
import io
import tarfile
from collections.abc import Callable

import httpx2
import pytest

from app.domain.errors import AppError
from app.infrastructure.git import github
from app.infrastructure.git.github import GitHub, parse_repo, read_archive

SHA = "a" * 40


def make_archive(files: dict[str, bytes], links: dict[str, str] | None = None) -> bytes:
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        for path, content in files.items():
            info = tarfile.TarInfo(f"owner-repo-sha/{path}")
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
        for path, target in (links or {}).items():
            info = tarfile.TarInfo(f"owner-repo-sha/{path}")
            info.type = tarfile.SYMTYPE
            info.linkname = target
            tar.addfile(info)
    return out.getvalue()


@pytest.mark.parametrize(
    "text",
    [
        "https://github.com/fastapi/typer",
        "  github.com/fastapi/typer/  ",
        "https://github.com/fastapi/typer.git",
        "https://github.com/fastapi/typer/tree/main/docs?x=1",
        "git@github.com:fastapi/typer.git",
        "fastapi/typer",
    ],
)
def test_parse_repo(text: str) -> None:
    assert parse_repo(text) == ("fastapi", "typer")


@pytest.mark.parametrize(
    "text", ["", "typer", "https://gitlab.com/a/b", "https://evil.com/github.com/a/b", "a/.."]
)
def test_parse_repo_rejects(text: str) -> None:
    with pytest.raises(AppError, match="ANALYSIS_INVALID_URL"):
        parse_repo(text)


def _api(repo: dict[str, object], status: int = 200) -> GitHub:
    def respond(request: httpx2.Request) -> httpx2.Response:
        if request.url.path.endswith("/commits/HEAD"):
            return httpx2.Response(200, text=SHA)
        headers = {"x-ratelimit-remaining": "0"} if status == 403 else {}
        return httpx2.Response(status, json=repo, headers=headers)

    return GitHub(None, transport=httpx2.MockTransport(respond))


def test_resolve_returns_canonical_name_and_commit() -> None:
    repo = {"full_name": "FastAPI/Typer", "private": False, "size": 100}
    assert _api(repo).resolve("fastapi", "typer") == ("FastAPI", "Typer", SHA)


@pytest.mark.parametrize(
    ("repo", "status", "code"),
    [
        ({"full_name": "a/b", "private": False, "size": 10**9}, 200, "ANALYSIS_REPO_TOO_LARGE"),
        ({"full_name": "a/b", "private": True, "size": 1}, 200, "ANALYSIS_REPO_NOT_FOUND"),
        ({}, 404, "ANALYSIS_REPO_NOT_FOUND"),
        ({}, 403, "GITHUB_RATE_LIMITED"),
        ({}, 401, "GITHUB_TOKEN_INVALID"),
        ({}, 500, "GITHUB_UNAVAILABLE"),
    ],
)
def test_resolve_rejects_before_download(repo: dict[str, object], status: int, code: str) -> None:
    with pytest.raises(AppError, match=code):
        _api(repo, status).resolve("a", "b")


def test_archive_keeps_only_python_and_skips_links() -> None:
    archive = make_archive(
        {
            "app/main.py": b"x = 1\n",
            "README.md": b"hi",
            "node_modules/x/gyp.py": b"",
            "big.py": b"#" * (github.MAX_FILE_BYTES + 1),
        },
        links={"secret.py": "/etc/passwd"},
    )
    assert read_archive(io.BytesIO(archive)) == {"app/main.py": b"x = 1\n"}


def _bomb() -> bytes:
    return make_archive({"a.py": b"", "zeros.bin": b"\0" * 5_000_000})


@pytest.mark.parametrize(
    ("archive", "code"),
    [
        (_bomb, "ANALYSIS_REPO_TOO_LARGE"),
        (lambda: make_archive({"README.md": b"hi"}), "ANALYSIS_UNSUPPORTED_REPO"),
        (lambda: b"not gzip", "ANALYSIS_UNSUPPORTED_REPO"),
        (lambda: gzip.compress(b"not tar" * 200), "ANALYSIS_UNSUPPORTED_REPO"),
        (lambda: _bomb()[:200], "ANALYSIS_UNSUPPORTED_REPO"),
    ],
)
def test_bad_archives(
    archive: Callable[[], bytes], code: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(github, "MAX_UNPACKED_BYTES", 1_000_000)
    with pytest.raises(AppError, match=code):
        read_archive(io.BytesIO(archive()))
