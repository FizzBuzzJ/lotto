"""동행복권 로또 6/45 당첨 결과를 받아 CSV로 저장하고 읽는다."""
from __future__ import annotations

import csv
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "draws.csv"

# 2026년 개편된 동행복권 사이트의 회차 조회 주소. 한 번에 10회차씩 내려준다.
API_URL = "https://www.dhlottery.co.kr/lt645/selectPstLt645InfoNew.do"
_HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Accept": "application/json",
    "X-Requested-With": "XMLHttpRequest",
    "Referer": "https://www.dhlottery.co.kr/lt645/result",
}
_REQUEST_INTERVAL = 0.15  # 서버에 부담을 주지 않도록 요청 사이에 두는 간격(초)

TOTAL_COMBINATIONS = 8_145_060  # 45개 중 6개를 고르는 경우의 수
PRICE_CHANGE_ROUND = 88  # 이 회차부터 한 게임 1,000원 (그 전은 2,000원)

_CSV_HEADER = (
    ["round", "date", "n1", "n2", "n3", "n4", "n5", "n6", "bonus"]
    + [f"winners{i}" for i in range(1, 6)]
    + [f"amount{i}" for i in range(1, 6)]
    + ["sales"]
)


class FetchError(RuntimeError):
    """당첨 결과를 받아오지 못했을 때."""


@dataclass(frozen=True)
class Draw:
    """한 회차의 추첨 결과."""

    round: int
    date: str  # YYYY-MM-DD
    numbers: tuple[int, ...]  # 당첨번호 6개 (오름차순)
    bonus: int
    winners: tuple[int, ...]  # 1~5등 당첨자 수
    amounts: tuple[int, ...]  # 1~5등 1인당 당첨금(원)
    sales: int  # 해당 회차 총 판매액(원)

    @property
    def price(self) -> int:
        return 2000 if self.round < PRICE_CHANGE_ROUND else 1000

    @property
    def tickets(self) -> int:
        """해당 회차에 팔린 게임 수."""
        return self.sales // self.price


def _request(params: dict[str, str]) -> list[dict]:
    url = API_URL + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers=_HEADERS)
    last_error: Optional[Exception] = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            return (payload.get("data") or {}).get("list") or []
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            # ValueError: JSON이 아닌 응답(점검 페이지 등)이 온 경우도 포함
            last_error = exc
            time.sleep(1.5 * (attempt + 1))
    raise FetchError(f"동행복권 서버에서 데이터를 받지 못했습니다: {last_error}")


def _parse(item: dict) -> Draw:
    numbers = tuple(sorted(int(item[f"tm{i}WnNo"]) for i in range(1, 7)))
    bonus = int(item["bnsWnNo"])
    if len(set(numbers)) != 6 or not all(1 <= n <= 45 for n in numbers + (bonus,)):
        raise FetchError(f"{item.get('ltEpsd')}회차 번호가 올바르지 않습니다: {numbers} + {bonus}")
    ymd = str(item["ltRflYmd"])
    return Draw(
        round=int(item["ltEpsd"]),
        date=f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}",
        numbers=numbers,
        bonus=bonus,
        winners=tuple(int(item.get(f"rnk{i}WnNope") or 0) for i in range(1, 6)),
        amounts=tuple(int(item.get(f"rnk{i}WnAmt") or 0) for i in range(1, 6)),
        sales=int(item.get("wholEpsdSumNtslAmt") or 0),
    )


def _fetch_after(last_round: int) -> list[Draw]:
    """last_round보다 뒤 회차를 최대 10개 받아온다. 더 없으면 빈 리스트."""
    # 'center' 조회는 (기준-5)~(기준+4) 10개 회차를 준다.
    items = _request({"srchDir": "center", "srchLtEpsd": str(last_round + 6)})
    if not items and last_round > 0:
        # 기준 회차가 아직 추첨 전이면 빈 응답이 오므로, 남은 회차만 따로 받는다.
        items = _request({"srchDir": "latest", "srchCursorLtEpsd": str(last_round)})
    draws = [_parse(item) for item in items]
    return sorted((d for d in draws if d.round > last_round), key=lambda d: d.round)


def load(path: Path = DATA_FILE) -> list[Draw]:
    """저장된 회차를 회차 순으로 읽는다. 파일이 없으면 빈 리스트."""
    if not path.exists():
        return []
    draws = []
    with path.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            draws.append(
                Draw(
                    round=int(row["round"]),
                    date=row["date"],
                    numbers=tuple(int(row[f"n{i}"]) for i in range(1, 7)),
                    bonus=int(row["bonus"]),
                    winners=tuple(int(row[f"winners{i}"]) for i in range(1, 6)),
                    amounts=tuple(int(row[f"amount{i}"]) for i in range(1, 6)),
                    sales=int(row["sales"]),
                )
            )
    return sorted(draws, key=lambda d: d.round)


def save(draws: list[Draw], path: Path = DATA_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")  # 운영체제와 무관하게 같은 줄바꿈으로 저장
        writer.writerow(_CSV_HEADER)
        for d in sorted(draws, key=lambda d: d.round):
            writer.writerow([d.round, d.date, *d.numbers, d.bonus, *d.winners, *d.amounts, d.sales])


def update(
    path: Path = DATA_FILE,
    progress: Optional[Callable[[int], None]] = None,
) -> tuple[list[Draw], int]:
    """저장된 마지막 회차 이후의 결과를 받아 이어 붙인다.

    반환값: (전체 회차 목록, 새로 받은 회차 수)
    """
    draws = load(path)
    last_round = draws[-1].round if draws else 0
    added = 0
    try:
        while True:
            new = _fetch_after(last_round)
            if not new:
                break
            if new[0].round != last_round + 1 or any(b.round != a.round + 1 for a, b in zip(new, new[1:])):
                raise FetchError(f"{last_round + 1}회차부터 순서대로 받지 못했습니다: {[d.round for d in new]}")
            draws.extend(new)
            added += len(new)
            last_round = new[-1].round
            if progress:
                progress(last_round)
            time.sleep(_REQUEST_INTERVAL)
    finally:
        # 도중에 끊겨도 받은 데까지는 저장해 두어, 다음 실행 때 이어서 받는다.
        if added:
            save(draws, path)
    return draws, added
