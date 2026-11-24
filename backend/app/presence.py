"""지금 프로젝트를 보고 있는 사람 (접속자 표시).

브라우저가 몇 초마다 '아직 보고 있어요'(live 요청)를 보내고, 일정 시간 소식이 없으면 나간 것으로 본다.
서버 메모리에만 둔다: 서버가 다시 시작되면 비지만, 몇 초 안에 다시 채워진다 (서버는 한 대).
"""

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

# 이 시간(초) 동안 소식이 없으면 나간 것으로 본다 (브라우저는 2초마다 보냄, 탭을 숨기면 멈춤)
TTL_SECONDS = 10.0


@dataclass(frozen=True)
class Viewer:
    user_id: int
    display_name: str


class Presence:
    def __init__(self, clock: Callable[[], float] = time.monotonic, ttl: float = TTL_SECONDS):
        self._clock = clock
        self._ttl = ttl
        self._seen: dict[int, dict[int, tuple[str, float]]] = {}
        self._lock = threading.Lock()  # 요청은 여러 스레드에서 동시에 온다

    def touch(self, project_id: int, user_id: int, display_name: str) -> list[Viewer]:
        """이 사람이 지금 보고 있다고 기록하고, 지금 보고 있는 사람들을 돌려준다 (들어온 순)"""
        now = self._clock()
        with self._lock:
            room = self._seen.setdefault(project_id, {})
            room[user_id] = (display_name, now)  # 처음이면 맨 뒤에, 이미 있으면 자리는 그대로
            return self._alive(project_id, now)

    def leave(self, project_id: int, user_id: int) -> None:
        with self._lock:
            self._seen.get(project_id, {}).pop(user_id, None)

    def viewers(self, project_id: int) -> list[Viewer]:
        with self._lock:
            return self._alive(project_id, self._clock())

    def _alive(self, project_id: int, now: float) -> list[Viewer]:
        room = self._seen.get(project_id, {})
        for uid in [uid for uid, (_, at) in room.items() if now - at > self._ttl]:
            del room[uid]
        if not room:
            self._seen.pop(project_id, None)
        return [Viewer(uid, name) for uid, (name, _) in room.items()]


presence = Presence()
