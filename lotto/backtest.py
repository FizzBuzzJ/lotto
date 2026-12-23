"""백테스트. 각 전략을 과거 회차에 적용해 실제로 무작위보다 나았는지 확인한다.

매 회차마다 '그 회차 이전 데이터만' 전략에 넘겨 조합을 만들고, 실제 당첨번호와 비교한다.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Callable, Optional, Sequence

from .data import Draw
from .strategies import Strategy

THEORETICAL_MEAN_MATCHES = 6 * 6 / 45  # 무작위 조합 하나가 맞히는 번호 개수의 기댓값 = 0.8
# 등수별 이론 확률 (1등~5등)
THEORETICAL_RANK_PROB = [1 / 8145060, 6 / 8145060, 228 / 8145060, 11115 / 8145060, 182780 / 8145060]


def rank_of(ticket: Sequence[int], draw: Draw) -> int:
    """당첨 등수(1~5). 낙첨이면 0."""
    matched = len(set(ticket) & set(draw.numbers))
    if matched == 6:
        return 1
    if matched == 5:
        return 2 if draw.bonus in ticket else 3
    if matched == 4:
        return 4
    if matched == 3:
        return 5
    return 0


@dataclass
class Result:
    name: str
    tickets: int = 0
    ranks: list[int] = field(default_factory=lambda: [0] * 6)  # 인덱스 = 등수 (0은 낙첨)
    cost: int = 0
    payout: int = 0
    round_means: list[float] = field(default_factory=list)  # 회차별 평균 일치 개수

    @property
    def mean_matches(self) -> float:
        return sum(self.round_means) / len(self.round_means)

    @property
    def z_score(self) -> float:
        """평균 일치 개수가 무작위 기댓값(0.8)에서 표준오차의 몇 배나 벗어났는지.

        같은 회차의 조합들은 같은 당첨번호와 비교되어 서로 독립이 아니므로,
        회차 단위 평균으로 표준오차를 구한다. |z| < 2 이면 우연 범위다.
        """
        n = len(self.round_means)
        mean = self.mean_matches
        variance = sum((m - mean) ** 2 for m in self.round_means) / (n - 1)
        return (mean - THEORETICAL_MEAN_MATCHES) / math.sqrt(variance / n)

    @property
    def return_rate(self) -> float:
        return self.payout / self.cost if self.cost else 0.0


def run(
    draws: Sequence[Draw],
    strategies: Sequence[Strategy],
    tickets_per_round: int = 10,
    warmup: int = 100,
    seed: Optional[int] = 42,
    progress: Optional[Callable[[int, int], None]] = None,
) -> list[Result]:
    """warmup번째 회차 이후부터 매 회차 tickets_per_round게임씩 샀다고 가정하고 채점한다."""
    rng = random.Random(seed)
    results = {s.name: Result(s.name) for s in strategies}
    total = len(draws)
    for t in range(warmup, total):
        history, target = draws[:t], draws[t]
        winning = set(target.numbers)
        for strategy in strategies:
            result = results[strategy.name]
            tickets = strategy.generate(history, tickets_per_round, rng)
            if not tickets:
                raise ValueError(f"{strategy.name}: 조건에 맞는 조합을 만들 수 없습니다.")
            matched_total = 0
            for ticket in tickets:
                matched_total += len(winning.intersection(ticket))
                rank = rank_of(ticket, target)
                result.ranks[rank] += 1
                if rank:
                    # 그 회차의 실제 1인당 당첨금으로 계산한다.
                    result.payout += target.amounts[rank - 1]
            result.tickets += len(tickets)
            result.cost += target.price * len(tickets)
            result.round_means.append(matched_total / len(tickets))
        if progress:
            progress(t - warmup + 1, total - warmup)
    return list(results.values())
