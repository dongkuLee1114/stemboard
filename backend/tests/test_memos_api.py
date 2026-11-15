import pytest

from app.deps import get_translator
from app.translate import TranslationError


class FakeTranslator:
    """진짜 Gemini 대신. 몇 번 불렸는지 기록한다"""

    def __init__(self):
        self.calls: list[tuple[str, str]] = []
        self.error: TranslationError | None = None

    def translate(self, text: str, target: str) -> str:
        self.calls.append((text, target))
        if self.error:
            raise self.error
        return f"[{target}] {text}"


@pytest.fixture
def translator(client):
    from app.main import app

    fake = FakeTranslator()
    app.dependency_overrides[get_translator] = lambda: fake
    return fake


@pytest.fixture
def track(client, project):
    return client.post(f"/api/projects/{project['id']}/tracks", json={}).json()


def add_memo(client, project_id, **body):
    payload = {"tick": 0, "author": "Dankidz", "text": "킥 좀 더 펀치있게", **body}
    return client.post(f"/api/projects/{project_id}/memos", json=payload)


def detail(client, project_id):
    return client.get(f"/api/projects/{project_id}").json()


# ---------- 만들기 / 보기 ----------


def test_create_memo(client, project):
    res = add_memo(client, project["id"], tick=3840, todo=True)
    assert res.status_code == 201
    memo = res.json()
    assert memo["project_id"] == project["id"]
    # 작성자는 보낸 값(Dankidz)이 아니라 로그인한 계정 이름
    assert (memo["tick"], memo["author"], memo["text"]) == (3840, "Tester", "킥 좀 더 펀치있게")
    assert (memo["todo"], memo["done"], memo["track_id"]) == (True, False, None)
    assert memo["translations"] == []


def test_project_detail_lists_memos_by_position(client, project):
    later = add_memo(client, project["id"], tick=7680).json()
    first = add_memo(client, project["id"], tick=0).json()
    assert [m["id"] for m in detail(client, project["id"])["memos"]] == [first["id"], later["id"]]


@pytest.mark.parametrize(
    "body",
    [{"tick": -1}, {"text": ""}, {"text": "x" * 2001}, {"author": "x" * 41}, {"todo": "maybe"}],
)
def test_create_validation(client, project, body):
    assert add_memo(client, project["id"], **body).status_code == 422


def test_memo_on_track(client, project, track):
    res = add_memo(client, project["id"], track_id=track["id"])
    assert res.json()["track_id"] == track["id"]


def test_memo_track_must_be_in_project(client, project):
    other = client.post("/api/projects", json={"name": "Other"}).json()
    other_track = client.post(f"/api/projects/{other['id']}/tracks", json={}).json()
    assert add_memo(client, project["id"], track_id=other_track["id"]).status_code == 400
    assert add_memo(client, project["id"], track_id=999999).status_code == 400


def test_create_in_missing_project(client):
    assert add_memo(client, 999999).status_code == 404


# ---------- 수정 / 삭제 ----------


def test_update_memo(client, project, track):
    memo = add_memo(client, project["id"], todo=True).json()
    res = client.patch(f"/api/memos/{memo['id']}", json={"done": True, "tick": 960, "track_id": track["id"]})
    assert res.status_code == 200
    assert (res.json()["done"], res.json()["tick"], res.json()["track_id"]) == (True, 960, track["id"])
    # track_id만 null로 되돌릴 수 있다 (프로젝트 전체 메모로)
    res = client.patch(f"/api/memos/{memo['id']}", json={"track_id": None})
    assert res.json()["track_id"] is None


@pytest.mark.parametrize("body", [{"text": None}, {"done": None}, {"tick": -5}, {"text": ""}])
def test_update_validation(client, project, body):
    memo = add_memo(client, project["id"]).json()
    assert client.patch(f"/api/memos/{memo['id']}", json=body).status_code == 422


def test_delete_memo(client, project):
    memo = add_memo(client, project["id"]).json()
    assert client.delete(f"/api/memos/{memo['id']}").status_code == 204
    assert detail(client, project["id"])["memos"] == []
    assert client.delete(f"/api/memos/{memo['id']}").status_code == 404


def test_deleting_track_keeps_memo_as_project_memo(client, project, track):
    memo = add_memo(client, project["id"], track_id=track["id"]).json()
    client.delete(f"/api/tracks/{track['id']}")
    assert detail(client, project["id"])["memos"][0]["id"] == memo["id"]
    assert detail(client, project["id"])["memos"][0]["track_id"] is None


# ---------- 번역 ----------


def translate(client, memo_id, target="en"):
    return client.post(f"/api/memos/{memo_id}/translations", json={"target": target})


def test_translate_and_cache(client, project, translator):
    memo = add_memo(client, project["id"]).json()
    res = translate(client, memo["id"])
    assert res.status_code == 200
    assert res.json() == {"memo_id": memo["id"], "lang": "en", "text": "[en] 킥 좀 더 펀치있게", "cached": False}

    # 두 번째는 저장해 둔 번역 (번역기를 다시 부르지 않음)
    again = translate(client, memo["id"]).json()
    assert again["cached"] is True and again["text"] == "[en] 킥 좀 더 펀치있게"
    assert len(translator.calls) == 1

    # 다른 언어는 따로
    assert translate(client, memo["id"], "ja").json()["text"] == "[ja] 킥 좀 더 펀치있게"
    assert len(translator.calls) == 2

    # 프로젝트를 다시 열어도 번역이 보인다
    m = detail(client, project["id"])["memos"][0]
    assert {t["lang"]: t["text"] for t in m["translations"]} == {
        "en": "[en] 킥 좀 더 펀치있게",
        "ja": "[ja] 킥 좀 더 펀치있게",
    }


def test_editing_text_invalidates_translation(client, project, translator):
    memo = add_memo(client, project["id"]).json()
    translate(client, memo["id"])
    client.patch(f"/api/memos/{memo['id']}", json={"text": "스네어 리버브 줄이기"})

    # 내용이 바뀌면 예전 번역은 숨기고
    assert detail(client, project["id"])["memos"][0]["translations"] == []
    # 다시 번역한다
    res = translate(client, memo["id"]).json()
    assert res == {"memo_id": memo["id"], "lang": "en", "text": "[en] 스네어 리버브 줄이기", "cached": False}
    assert len(translator.calls) == 2


def test_done_toggle_keeps_translation(client, project, translator):
    memo = add_memo(client, project["id"], todo=True).json()
    translate(client, memo["id"])
    client.patch(f"/api/memos/{memo['id']}", json={"done": True})
    assert translate(client, memo["id"]).json()["cached"] is True


def test_translate_without_key(client, project):
    from app.main import app

    app.dependency_overrides[get_translator] = lambda: None
    memo = add_memo(client, project["id"]).json()
    res = translate(client, memo["id"])
    assert res.status_code == 503
    assert "GEMINI_API_KEY" in res.json()["detail"]


@pytest.mark.parametrize("status", [429, 502, 503])
def test_translation_errors_pass_through(client, project, translator, status):
    translator.error = TranslationError(status, "문제 발생")
    memo = add_memo(client, project["id"]).json()
    res = translate(client, memo["id"])
    assert res.status_code == status
    assert res.json()["detail"] == "문제 발생"
    assert detail(client, project["id"])["memos"][0]["translations"] == []  # 실패는 저장 안 함


@pytest.mark.parametrize("target", ["fr", "", None])
def test_translate_unknown_language(client, project, translator, target):
    memo = add_memo(client, project["id"]).json()
    assert client.post(f"/api/memos/{memo['id']}/translations", json={"target": target}).status_code == 422


def test_translate_missing_memo(client, translator):
    assert translate(client, 999999).status_code == 404
