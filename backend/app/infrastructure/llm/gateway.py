"""OpenAI 호출은 전부 여기를 지난다: 구조화된 출력, 재시도, 차단기, 호출 기록."""

import json
import time
from collections.abc import Callable, Mapping
from typing import Any

import httpx2

from app.domain.errors import AppError

_URL = "https://api.openai.com/v1/responses"
_TRIES = 3
_BREAKER_FAILURES = 3
_BREAKER_SECONDS = 300


def _unavailable(detail: str, message: str | None = None) -> AppError:
    return AppError(
        status_code=503,
        code="LLM_UNAVAILABLE",
        message=message or "AI가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.",
        detail=detail,
    )


class OpenAIGateway:
    def __init__(
        self,
        api_key: str | None,
        model: str,
        record: Callable[[Mapping[str, Any]], None],
        transport: httpx2.BaseTransport | None = None,
        retry_wait: float = 1.0,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._record = record
        self._transport = transport
        self._retry_wait = retry_wait
        self._failures = 0
        self._open_until = 0.0

    @property
    def enabled(self) -> bool:
        return self._api_key is not None

    def ask(
        self, purpose: str, instructions: str, prompt: str, schema: Mapping[str, Any]
    ) -> dict[str, Any]:
        if self._api_key is None:
            raise _unavailable("no api key", "AI 기능을 쓰려면 OPENAI_API_KEY를 넣어 주세요.")
        if time.monotonic() < self._open_until:
            raise _unavailable("circuit open")

        body = {
            "model": self._model,
            "instructions": instructions,
            "input": prompt,
            "store": False,
            "text": {
                "format": {
                    "type": "json_schema",
                    "name": purpose,
                    "strict": True,
                    "schema": schema,
                }
            },
        }
        started = time.monotonic()
        usage: dict[str, Any] = {}
        try:
            response = self._post(body)
            usage = response.get("usage") or {}
            result: dict[str, Any] = json.loads(_output_text(response))
        except (httpx2.HTTPError, ValueError, KeyError) as exc:
            self._failures += 1
            if self._failures >= _BREAKER_FAILURES:
                self._open_until = time.monotonic() + _BREAKER_SECONDS
                self._failures = 0
            self._log(purpose, usage, started, "error")
            if isinstance(exc, httpx2.HTTPStatusError) and exc.response.status_code == 401:
                raise _unavailable(repr(exc), "OPENAI_API_KEY가 올바른지 확인해 주세요.") from exc
            raise _unavailable(repr(exc)) from exc
        self._failures = 0
        self._log(purpose, usage, started, "ok")
        return result

    def _post(self, body: Mapping[str, Any]) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {self._api_key}"}
        with httpx2.Client(timeout=60, transport=self._transport) as client:
            for attempt in range(_TRIES):
                last = attempt == _TRIES - 1
                try:
                    response = client.post(_URL, json=body, headers=headers)
                except httpx2.TransportError:
                    if last:
                        raise
                else:
                    if last or (response.status_code != 429 and response.status_code < 500):
                        response.raise_for_status()
                        data: dict[str, Any] = response.json()
                        return data
                time.sleep(self._retry_wait * 2**attempt)
        raise AssertionError("unreachable")

    def _log(self, purpose: str, usage: Mapping[str, Any], started: float, status: str) -> None:
        self._record(
            {
                "purpose": purpose,
                "model": self._model,
                "input_tokens": usage.get("input_tokens"),
                "cached_tokens": (usage.get("input_tokens_details") or {}).get("cached_tokens"),
                "output_tokens": usage.get("output_tokens"),
                "latency_ms": round((time.monotonic() - started) * 1000),
                "status": status,
            }
        )


def _output_text(response: Mapping[str, Any]) -> str:
    """거절이나 중단된 응답에는 output_text가 없다."""
    for item in response["output"]:
        for part in item.get("content") or []:
            if part.get("type") == "output_text":
                return str(part["text"])
    raise ValueError(f"no output_text (status={response.get('status')})")
