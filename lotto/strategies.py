"""번호 생성 전략.

모든 전략은 generate(history, count, rng)로 조합을 만든다. history에는 '그 시점까지의'
회차만 넘기므로, 같은 코드를 실제 추천과 백테스트에 똑같이 쓸 수 있다.

새 전략을 추가하려면 Strategy를 상속해 _pick()을 구현하고 STRATEGIES에 등록하면 된다.
"""
from __future__ import annotations

import random
from collections import Counter
from typing import Optional, Sequence

from . import popularity, stats
from .data import Draw

Ticket = tuple[int, ...]
_ALL_NUMBERS = list(range(1, 46))


def _weighted_pick(weights: Sequence[float], rng: random.Random) -> Ticket:
    """번호별 가중치(인덱스 = 번호)에 비례하는 확률로 서로 다른 6개를 뽑는다."""
    pool = _ALL_NUMBERS[:]
    pool_weights = [weights[n] for n in pool]
    chosen = []
    for _ in range(6):
        idx = rng.choices(range(len(pool)), weights=pool_weights)[0]
        chosen.append(pool.pop(idx))
        pool_weights.pop(idx)
    return tuple(sorted(chosen))


def pattern_penalty(numbers: Sequence[int]) -> float:
    """사람들이 수동으로 자주 찍는 '모양'에 주는 벌점(로그 인기도와 같은 단위).

    당첨자 수 데이터로는 개별 번호의 인기도만 추정할 수 있어서, 조합의 모양에 대한
    부분은 널리 알려진 경향을 경험칙으로 넣었다. 수치는 조정 대상이다.
    """
    ordered = sorted(numbers)
    penalty = 0.0
    if ordered[-1] <= 31:  # 생일로만 만든 조합
        penalty += 0.5
    if stats.longest_run(ordered) >= 3:  # 3개 이상 연속
        penalty += 0.3
    if len({b - a for a, b in zip(ordered, ordered[1:])}) == 1:  # 같은 간격(등차수열)
        penalty += 1.0
    # 로또 용지는 한 줄에 7칸이다. 같은 세로줄이나 가로줄에 4개 이상이면 '줄 긋기' 패턴.
    columns = Counter((n - 1) % 7 for n in ordered)
    rows = Counter((n - 1) // 7 for n in ordered)
    if max(columns.values()) >= 4 or max(rows.values()) >= 4:
        penalty += 0.4
    return penalty


class Strategy:
    name = ""  # 명령줄과 코드에서 쓰는 이름
    label = ""  # 화면에 보여 줄 이름
    description = ""

    def params(self) -> dict:
        """웹앱이 같은 방식으로 번호를 만들 때 필요한 설정값."""
        return {}

    def _pick(self, history: Sequence[Draw], rng: random.Random) -> Ticket:
        raise NotImplementedError

    def _prepare(self, history: Sequence[Draw]) -> None:
        """조합을 뽑기 전에 history로 필요한 값을 계산해 둔다."""

    def generate(self, history: Sequence[Draw], count: int, rng: random.Random) -> list[Ticket]:
        self._prepare(history)
        tickets: list[Ticket] = []
        seen: set[Ticket] = set()
        while len(tickets) < count:
            ticket = self._pick(history, rng)
            if ticket not in seen:
                seen.add(ticket)
                tickets.append(ticket)
        return tickets


class RandomStrategy(Strategy):
    name = "random"
    label = "무작위"
    description = "완전 무작위 (자동 구매와 같음, 비교 기준)"

    def _pick(self, history, rng):
        return tuple(sorted(rng.sample(_ALL_NUMBERS, 6)))


class HotStrategy(Strategy):
    name = "hot"
    label = "최근 자주 나온 번호"
    description = "최근 많이 나온 번호에 가중치"

    def __init__(self, window: int = 50):
        self.window = window
        self._weights: list[float] = []

    def params(self):
        return {"window": self.window}

    def _prepare(self, history):
        counts = stats.frequency(history[-self.window:])
        self._weights = [c + 1.0 for c in counts]

    def _pick(self, history, rng):
        return _weighted_pick(self._weights, rng)


class ColdStrategy(Strategy):
    name = "cold"
    label = "오래 안 나온 번호"
    description = "오래 안 나온 번호에 가중치"

    def __init__(self, cap: int = 30):
        self.cap = cap  # 미출현 기간을 이 값까지만 반영
        self._weights: list[float] = []

    def params(self):
        return {"cap": self.cap}

    def _prepare(self, history):
        self._weights = [min(g, self.cap) + 1.0 for g in stats.gaps(history)]

    def _pick(self, history, rng):
        return _weighted_pick(self._weights, rng)


class BalancedStrategy(Strategy):
    name = "balanced"
    label = "균형 조합"
    description = "홀짝·합계·구간이 고르게 섞인 조합만"

    def __init__(self):
        self._sum_range = (100, 176)

    def _prepare(self, history):
        if len(history) >= 50:
            sums = sorted(sum(d.numbers) for d in history)
            self._sum_range = (stats.percentile(sums, 0.1), stats.percentile(sums, 0.9))

    def _accept(self, ticket: Ticket) -> bool:
        low, high = self._sum_range
        return (
            2 <= stats.odd_count(ticket) <= 4
            and low <= sum(ticket) <= high
            and stats.longest_run(ticket) <= 2
            and max(stats.decade_counts(ticket).values()) <= 3
        )

    def _pick(self, history, rng):
        while True:
            ticket = tuple(sorted(rng.sample(_ALL_NUMBERS, 6)))
            if self._accept(ticket):
                return ticket


class UnpopularStrategy(Strategy):
    name = "unpopular"
    label = "비인기 조합"
    description = "남들이 덜 고르는 조합 (당첨 시 나눠 갖는 사람이 적음)"

    def __init__(self, window: int = 600, candidates: int = 400, keep: float = 0.15,
                 refit_every: int = 25, max_overlap: int = 2):
        self.window = window
        self.candidates = candidates  # 무작위 후보를 이만큼 만든 뒤
        self.keep = keep  # 인기도가 낮은 쪽 이 비율만 남긴다
        self.refit_every = refit_every
        self.max_overlap = max_overlap  # 한 번에 뽑는 조합끼리 겹쳐도 되는 번호 수
        self.model: Optional[popularity.PopularityModel] = None
        self._fitted_len = -1

    def params(self):
        return {"candidates": self.candidates, "keep": self.keep, "maxOverlap": self.max_overlap}

    def _prepare(self, history):
        grown = len(history) - self._fitted_len
        if self.model is None or grown < 0 or grown >= self.refit_every:
            self.model = popularity.fit(history, self.window)
            self._fitted_len = len(history)

    def score(self, ticket: Sequence[int]) -> float:
        """조합의 로그 인기도. 낮을수록 남들과 덜 겹친다."""
        base = self.model.score(ticket) if self.model else 0.0
        return base + pattern_penalty(ticket)

    def generate(self, history, count, rng):
        self._prepare(history)
        pool = {tuple(sorted(rng.sample(_ALL_NUMBERS, 6))) for _ in range(max(self.candidates, count * 10))}
        ranked = sorted(pool, key=self.score)
        shortlist = ranked[: max(count, int(len(ranked) * self.keep))]
        rng.shuffle(shortlist)

        # 서로 번호가 많이 겹치지 않는 조합부터 고른다.
        tickets: list[Ticket] = []
        leftovers: list[Ticket] = []
        for ticket in shortlist:
            if all(len(set(ticket) & set(t)) <= self.max_overlap for t in tickets):
                tickets.append(ticket)
                if len(tickets) == count:
                    return tickets
            else:
                leftovers.append(ticket)
        return tickets + leftovers[: count - len(tickets)]


def make_strategies() -> dict[str, Strategy]:
    """전략 이름 -> 새 전략 객체. 전략을 추가하면 여기에 등록한다."""
    items = [RandomStrategy(), HotStrategy(), ColdStrategy(), BalancedStrategy(), UnpopularStrategy()]
    return {s.name: s for s in items}
