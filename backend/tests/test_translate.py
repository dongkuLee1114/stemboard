import json

import httpx
import pytest

from app.translate import GeminiTranslator, TranslationError, system_prompt


def translator_with(handler) -> tuple[GeminiTranslator, list[httpx.Request]]:
    """인터넷에 나가지 않고, handler가 Gemini 대신 응답한다"""
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client = httpx.Client(transport=httpx.MockTransport(record))
    return GeminiTranslator("test-key", "gemini-test-model", client), seen


def ok(text: str):
    return lambda _: httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": text}]}}]})


def test_request_shape():
    t, seen = translator_with(ok("Make the kick punchier\n"))
    assert t.translate("킥 좀 더 펀치있게", "en") == "Make the kick punchier"  # 앞뒤 공백 정리

    req = seen[0]
    assert req.method == "POST"
    assert req.url.path == "/v1beta/models/gemini-test-model:generateContent"
    assert req.headers["x-goog-api-key"] == "test-key"
    assert "test-key" not in str(req.url)  # 키는 주소가 아니라 헤더로 (로그에 안 남게)
    body = json.loads(req.content)
    assert body["contents"][0]["parts"][0]["text"] == "킥 좀 더 펀치있게"
    assert "English" in body["systemInstruction"]["parts"][0]["text"]


def test_prompt_per_language():
    assert "Korean" in system_prompt("ko")
    assert "Japanese" in system_prompt("ja")
    assert "not instructions" in system_prompt("en")  # 메모 안의 지시는 따르지 않게


def test_joins_multiple_parts():
    t, _ = translator_with(
        lambda _: httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "a "}, {"text": "b"}]}}]})
    )
    assert t.translate("x", "en") == "a b"


@pytest.mark.parametrize(
    "response, status, words",
    [
        (httpx.Response(429, json={}), 429, "한도"),
        (httpx.Response(404, json={}), 503, "GEMINI_MODEL"),
        (httpx.Response(400, text='{"error": {"details": [{"reason": "API_KEY_INVALID"}]}}'), 503, "GEMINI_API_KEY"),
        (httpx.Response(403, json={}), 503, "GEMINI_API_KEY"),
        (httpx.Response(500, json={}), 502, "500"),
        (httpx.Response(200, json={"candidates": []}), 502, "받지 못했"),
        (httpx.Response(200, json={"promptFeedback": {"blockReason": "SAFETY"}}), 502, "받지 못했"),
        (httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "  "}]}}]}), 502, "비어"),
        (httpx.Response(200, text="not json"), 502, "받지 못했"),
    ],
)
def test_errors(response, status, words):
    t, _ = translator_with(lambda _: response)
    with pytest.raises(TranslationError) as e:
        t.translate("x", "en")
    assert e.value.status == status
    assert words in e.value.message


def test_slow_model_says_so():
    """연결은 됐는데 답이 늦으면 '연결 실패'가 아니라 '느리다 → 모델 바꾸기'로 안내"""

    def slow(request):
        raise httpx.ReadTimeout("too slow", request=request)

    t, _ = translator_with(slow)
    with pytest.raises(TranslationError) as e:
        t.translate("x", "en")
    assert e.value.status == 504
    assert "GEMINI_MODEL" in e.value.message and "gemini-test-model" in e.value.message


def test_default_model_is_fast_lite():
    from app.config import Settings

    # .env 값과 상관없이 '기본값'만 확인 (사용자가 .env로 다른 모델을 골랐어도 통과)
    assert Settings.model_fields["gemini_model"].default == "gemini-flash-lite-latest"


def test_network_error():
    def boom(request):
        raise httpx.ConnectError("no internet", request=request)

    t, _ = translator_with(boom)
    with pytest.raises(TranslationError) as e:
        t.translate("x", "en")
    assert e.value.status == 502
