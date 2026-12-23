"""당첨자 수로부터 '사람들이 많이 고르는 번호'를 추정한다.

원리
----
3등(번호 5개 일치) 당첨자 수는 팔린 게임 수에 비례해야 한다. 어떤 회차에 기대보다
3등이 많이 나왔다면, 그 회차 당첨번호는 사람들이 수동으로 많이 고르는 번호였다는 뜻이다.
회차마다 (실제 당첨자 수 / 기대 당첨자 수)의 로그를 구하고, 이를 당첨번호 6개 각각의
기여도 합으로 설명하는 회귀식을 풀면 번호별 인기도가 나온다.

이 값은 '어떤 번호가 나올지'와는 무관하다. 당첨됐을 때 당첨금을 몇 명과 나누게
되는지에만 영향을 준다.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Optional, Sequence

from .data import PRICE_CHANGE_ROUND, TOTAL_COMBINATIONS, Draw

P_FIRST = 1 / TOTAL_COMBINATIONS
P_THIRD = 228 / TOTAL_COMBINATIONS  # 5개 일치 234가지 중 보너스까지 맞는 6가지(2등) 제외

MIN_TRAIN_ROUNDS = 100  # 이보다 적은 회차로는 추정하지 않는다


@dataclass
class PopularityModel:
    beta: list[float]  # 번호별 로그 인기도 (인덱스 = 번호, 평균 0)
    rounds_used: int  # 추정에 쓴 회차 수. 0이면 추정하지 못한 상태

    @property
    def fitted(self) -> bool:
        return self.rounds_used > 0

    def score(self, numbers: Sequence[int]) -> float:
        """조합의 로그 인기도. 0이 평균, 클수록 남들과 겹칠 가능성이 높다."""
        return sum(self.beta[n] for n in numbers)


def log_ratio(draw: Draw) -> Optional[float]:
    """3등 당첨자 수가 기대치의 몇 배였는지의 로그. 계산할 수 없으면 None."""
    if draw.round < PRICE_CHANGE_ROUND or draw.tickets <= 0 or draw.winners[2] <= 0:
        return None
    return math.log(draw.winners[2] / (draw.tickets * P_THIRD))


def _solve(a: list[list[float]], b: list[float]) -> list[float]:
    """연립방정식 a·x = b 를 가우스 소거법(부분 피벗)으로 푼다."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(m[r][col]))
        m[col], m[pivot] = m[pivot], m[col]
        pivot_value = m[col][col]
        for r in range(col + 1, n):
            factor = m[r][col] / pivot_value
            if factor:
                row_r, row_c = m[r], m[col]
                for k in range(col, n + 1):
                    row_r[k] -= factor * row_c[k]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        x[i] = (m[i][n] - sum(m[i][k] * x[k] for k in range(i + 1, n))) / m[i][i]
    return x


def fit(draws: Sequence[Draw], window: int = 600, ridge: float = 5.0) -> PopularityModel:
    """최근 window개 회차로 번호별 인기도를 추정한다.

    ridge: 값이 클수록 추정치를 평균(0) 쪽으로 당겨 우연한 출렁임을 줄인다.
    """
    rows = [(d.numbers, y) for d in draws if (y := log_ratio(d)) is not None][-window:]
    beta = [0.0] * 46
    if len(rows) < MIN_TRAIN_ROUNDS:
        return PopularityModel(beta, 0)

    mean_y = sum(y for _, y in rows) / len(rows)
    a = [[0.0] * 45 for _ in range(45)]
    b = [0.0] * 45
    for numbers, y in rows:
        for i in numbers:
            b[i - 1] += y - mean_y
            for j in numbers:
                a[i - 1][j - 1] += 1.0
    for i in range(45):
        a[i][i] += ridge

    solution = _solve(a, b)
    center = sum(solution) / 45
    beta[1:] = [s - center for s in solution]
    return PopularityModel(beta, len(rows))


@dataclass
class ValidationRow:
    round: int
    predicted: float  # 추첨 전 데이터만으로 계산한 당첨번호의 로그 인기도
    third_ratio: float  # 실제 3등 당첨자 수 / 기대치
    first_ratio: float  # 실제 1등 당첨자 수 / 기대치


def walk_forward(
    draws: Sequence[Draw],
    window: int = 600,
    min_train: int = 200,
    refit_every: int = 20,
) -> list[ValidationRow]:
    """각 회차를 '그 이전 데이터만으로' 예측해 보고 실제 당첨자 수와 짝지어 돌려준다.

    모델이 미래 정보를 보지 않으므로, 여기서 관계가 보이면 실제로 쓸모가 있다는 뜻이다.
    """
    usable = [d for d in draws if log_ratio(d) is not None]
    rows: list[ValidationRow] = []
    model: Optional[PopularityModel] = None
    for idx in range(min_train, len(usable)):
        if model is None or (idx - min_train) % refit_every == 0:
            model = fit(usable[:idx], window)
        d = usable[idx]
        rows.append(
            ValidationRow(
                round=d.round,
                predicted=model.score(d.numbers),
                third_ratio=d.winners[2] / (d.tickets * P_THIRD),
                first_ratio=d.winners[0] / (d.tickets * P_FIRST),
            )
        )
    return rows


def correlation(xs: Sequence[float], ys: Sequence[float]) -> float:
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    vx = sum((x - mx) ** 2 for x in xs)
    vy = sum((y - my) ** 2 for y in ys)
    return cov / math.sqrt(vx * vy) if vx and vy else 0.0


def validation_summary(draws: Sequence[Draw], rows: Sequence[ValidationRow]) -> Optional[dict]:
    """walk_forward 결과를 예측 인기도 순으로 5등분해 요약한다. 회차가 부족하면 None."""
    if len(rows) < 50:
        return None
    by_round = {d.round: d for d in draws}
    ordered = sorted(rows, key=lambda r: r.predicted)
    size = len(ordered) // 5
    labels = ["가장 비인기 20%", "하위 20~40%", "중간 20%", "상위 20~40%", "가장 인기 20%"]
    groups = []
    for i, label in enumerate(labels):
        group = ordered[i * size:(i + 1) * size] if i < 4 else ordered[4 * size:]
        prizes = [by_round[r.round].amounts[0] for r in group if by_round[r.round].winners[0] > 0]
        groups.append({
            "label": label,
            "rounds": len(group),
            "thirdRatio": round(sum(r.third_ratio for r in group) / len(group), 3),
            "firstRatio": round(sum(r.first_ratio for r in group) / len(group), 3),
            "firstPrize": round(sum(prizes) / len(prizes)) if prizes else None,
        })
    return {
        "fromRound": rows[0].round,
        "toRound": rows[-1].round,
        "correlation": round(correlation([r.predicted for r in rows], [math.log(r.third_ratio) for r in rows]), 3),
        "groups": groups,
    }
