"""번호 생성 전략.

모든 전략은 generate(history, count, rng)로 조합을 만든다. history에는 '그 시점까지의'
회차만 넘기므로, 같은 코드를 실제 추천과 백테스트에 똑같이 쓸 수 있다.

전략은 세 가지 방식으로 조합에 관여하고, 여러 전략을 함께 적용할 수 있다(combine).
  - weights(): 번호별로 뽑힐 가중치를 준다. 0이면 그 번호는 뽑히지 않는다.
  - accept():  만들어진 조합을 받아들일지 정한다.
  - select():  넉넉히 만든 후보 중에서 최종 조합을 고른다. (selects = True인 전략만)

새 전략을 추가하려면 Strategy를 상속해 위 중 필요한 것을 구현하고 make_strategies()에 등록한다.
웹앱(web/app.js)의 strategyParts에도 같은 규칙을 넣어야 한다.
"""
from __future__ import annotations

import math
import random
from collections import Counter
from typing import Optional, Sequence

from . import popularity, stats
from .data import Draw

Ticket = tuple[int, ...]
_ALL_NUMBERS = list(range(1, 46))


def _weighted_pick(pool: Sequence[int], weights: Sequence[float], size: int, rng: random.Random) -> list[int]:
    """pool에서 번호별 가중치(인덱스 = 번호)에 비례하는 확률로 서로 다른 size개를 뽑는다."""
    pool = list(pool)
    pool_weights = [weights[n] for n in pool]
    if len(set(pool_weights)) <= 1:  # 가중치가 모두 같으면 단순 추출과 같다
        return rng.sample(pool, size)
    chosen = []
    for _ in range(size):
        idx = rng.choices(range(len(pool)), weights=pool_weights)[0]
        chosen.append(pool.pop(idx))
        pool_weights.pop(idx)
    return chosen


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
    group = "pick"  # 화면에서 묶어 보여 줄 종류. pick: 뽑는 방식, exclude: 번호 제외, run: 연속 번호 제외, parity: 홀짝 비율
    selects = False  # 후보 중에서 최종 조합을 고르는 전략이면 True
    odd: Optional[int] = None  # 조합의 홀수 개수를 정해 두는 전략이면 그 개수

    def params(self) -> dict:
        """웹앱이 같은 방식으로 번호를 만들 때 필요한 설정값."""
        return {}

    def prepare(self, history: Sequence[Draw]) -> None:
        """조합을 뽑기 전에 history로 필요한 값을 계산해 둔다."""

    def weights(self, history: Sequence[Draw]) -> Optional[list[float]]:
        """번호별 가중치(인덱스 = 번호). 관여하지 않으면 None."""
        return None

    def accept(self, ticket: Ticket) -> bool:
        return True

    def pool_size(self, count: int) -> int:
        """select()에 넘길 후보 수."""
        return count

    def select(self, pool: list[Ticket], count: int, rng: random.Random) -> list[Ticket]:
        return pool[:count]

    def generate(self, history: Sequence[Draw], count: int, rng: random.Random,
                 fixed: Sequence[int] = (), spread: bool = False) -> list[Ticket]:
        """조합을 최대 count개 만든다. fixed의 번호는 모든 조합에 들어간다.

        spread가 참이면 게임끼리 번호가 되도록 겹치지 않게 만든다.
        조건이 좁아 만들 수 있는 조합이 모자라면 count보다 적게 돌려준다.
        """
        return _generate([self], history, count, rng, fixed, spread)


SPREAD_TRIES = 3000  # 겹침을 줄여 뽑을 때, 게임 하나의 후보를 찾는 시도 횟수 한도


def _generate(parts: Sequence[Strategy], history: Sequence[Draw], count: int, rng: random.Random,
              fixed: Sequence[int] = (), spread: bool = False) -> list[Ticket]:
    """parts의 규칙을 모두 함께 적용해 서로 다른 조합을 최대 count개 만든다.

    fixed의 번호는 모든 조합에 넣고(제외 조건보다 우선), 나머지 자리만 규칙대로 뽑는다.
    """
    fixed = sorted(set(fixed))
    need = 6 - len(fixed)
    weights = [1.0] * 46
    for part in parts:
        part.prepare(history)
        own = part.weights(history)
        if own is not None:
            weights = [a * b for a, b in zip(weights, own)]
    pool = [n for n in _ALL_NUMBERS if weights[n] > 0 and n not in fixed]
    if need < 0 or len(pool) < need:
        return []

    # 홀짝 비율을 정한 전략이 있으면, 뽑은 뒤 거르지 않고 홀수와 짝수를 필요한 개수만큼 따로 뽑는다.
    # 비율을 여러 개 주면 그중 어느 하나에 맞는 조합을 뽑는다. (다른 전략과 달리 '모두'가 아니라 '하나라도')
    odd_allowed = sorted({part.odd for part in parts if part.odd is not None})
    fixed_odd = sum(n % 2 for n in fixed)
    checks = [part for part in parts if part.odd is None]  # 홀짝은 뽑을 때 이미 맞추므로 다시 거르지 않는다.

    def odd_ways(numbers: Sequence[int]) -> list[tuple[int, int]]:
        """(남은 자리에 넣을 홀수 개수, 그렇게 채우는 경우의 수)를 허용된 홀짝 비율마다 돌려준다."""
        odds = sum(n % 2 for n in numbers)
        evens = len(numbers) - odds
        found = []
        for odd in odd_allowed:
            want = odd - fixed_odd
            if 0 <= want <= min(need, odds) and need - want <= evens:
                found.append((want, math.comb(odds, want) * math.comb(evens, need - want)))
        return found

    def ways(numbers: Sequence[int]) -> int:
        """numbers로 남은 자리를 채우는 경우의 수 (accept로 거르기 전)."""
        if not odd_allowed:
            return math.comb(len(numbers), need)
        return sum(count for _, count in odd_ways(numbers))

    def draw(numbers: Sequence[int]) -> list[int]:
        if not odd_allowed:
            return _weighted_pick(numbers, weights, need, rng)
        # 비율이 여러 개면 경우의 수에 비례해서 하나를 고른다. (조합 하나하나가 같은 확률로 나오게)
        options = odd_ways(numbers)
        want = options[0][0] if len(options) == 1 else rng.choices(
            [w for w, _ in options], weights=[count for _, count in options])[0]
        return (_weighted_pick([n for n in numbers if n % 2], weights, want, rng)
                + _weighted_pick([n for n in numbers if not n % 2], weights, need - want, rng))

    def candidates(numbers: Sequence[int], want: int, tries: int, fits=None) -> list[Ticket]:
        """numbers에서 뽑아 조건(과 fits)에 맞는 서로 다른 조합을 want개까지 모은다."""
        limit = ways(numbers)  # 거르기 전에 만들 수 있는 조합 수
        found: list[Ticket] = []
        seen: set[Ticket] = set()
        # 조건이 좁으면 맞는 조합이 want보다 적을 수 있으므로, 시도 횟수에 한도를 둔다.
        for _ in range(tries):
            if len(found) >= want or len(seen) >= limit:
                break
            ticket = tuple(sorted(fixed + draw(numbers)))
            if ticket in seen:
                continue
            seen.add(ticket)
            if (fits is None or fits(ticket)) and all(part.accept(ticket) for part in checks):
                found.append(ticket)
        return found

    def collect(target: int) -> list[Ticket]:
        target = min(target, ways(pool))
        return candidates(pool, target, 5000 + target * 50)

    selector = next((part for part in parts if part.selects), None)
    if spread:
        return _spread(count, need, len(fixed), pool, candidates, selector, rng)
    if selector is None:
        return collect(count)
    found = collect(selector.pool_size(count))
    return selector.select(found, min(count, len(found)), rng)


def _spread(count: int, need: int, fixed_count: int, pool: Sequence[int], candidates,
            selector: Optional[Strategy], rng: random.Random) -> list[Ticket]:
    """게임끼리 번호가 되도록 겹치지 않게 한 게임씩 차례로 뽑는다.

    먼저 앞 게임들이 쓰지 않은 번호만으로 뽑아 보고, 번호가 모자라거나 조건에 맞는 조합이 없으면
    앞 게임 하나와 겹쳐도 되는 번호 수를 1개, 2개, ... 로 늘린다. (지정한 번호는 겹침으로 세지 않는다)
    """
    want = selector.pool_size(1) if selector else 1
    tickets: list[Ticket] = []
    for _ in range(count):
        found: list[Ticket] = []
        for allowed in range(need):
            if allowed == 0:
                used = {n for t in tickets for n in t}
                found = candidates([n for n in pool if n not in used], want, SPREAD_TRIES)
            else:
                def fits(ticket: Ticket, allowed: int = allowed) -> bool:
                    return all(len(set(ticket) & set(t)) - fixed_count <= allowed for t in tickets)
                found = candidates(pool, want, SPREAD_TRIES, fits)
            if found:
                break
        if not found:
            break
        tickets.append(selector.select(found, 1, rng)[0] if selector else found[0])
    return tickets


def max_overlap(tickets: Sequence[Ticket], fixed: Sequence[int] = ()) -> int:
    """게임끼리 가장 많이 겹치는 번호 수. (지정한 번호는 세지 않는다)"""
    return max((len(set(a) & set(b)) - len(set(fixed))
                for i, a in enumerate(tickets) for b in tickets[i + 1:]), default=0)


def any_prize_chance(tickets: Sequence[Ticket]) -> float:
    """tickets 중 한 게임이라도 5등 이상(3개 이상 일치)에 당첨될 확률.

    1번부터 45번까지 차례로 '당첨번호에 들어간다/안 들어간다'를 정해 가면서, 어느 게임도 3개를
    맞히지 못한 경우의 수를 (당첨번호 개수, 게임별 맞힌 개수)별로 쌓는다.
    """
    layers: list[dict[tuple[int, ...], int]] = [{} for _ in range(7)]
    layers[0][(0,) * len(tickets)] = 1
    for n in _ALL_NUMBERS:
        holders = [i for i, t in enumerate(tickets) if n in t]
        for drawn in range(5, -1, -1):
            for state, ways in layers[drawn].items():
                if any(state[i] == 2 for i in holders):  # n까지 맞으면 3개 일치가 된다
                    continue
                moved = tuple(m + 1 if i in holders else m for i, m in enumerate(state))
                layers[drawn + 1][moved] = layers[drawn + 1].get(moved, 0) + ways
    return 1 - sum(layers[6].values()) / math.comb(45, 6)


class RandomStrategy(Strategy):
    name = "random"
    label = "무작위"
    description = "완전 무작위 (자동 구매와 같음, 비교 기준)"


class HotStrategy(Strategy):
    name = "hot"
    label = "최근 자주 나온 번호"
    description = "최근 많이 나온 번호에 가중치"

    def __init__(self, window: int = 50):
        self.window = window

    def params(self):
        return {"window": self.window}

    def weights(self, history):
        return [c + 1.0 for c in stats.frequency(history[-self.window:])]


class ColdStrategy(Strategy):
    name = "cold"
    label = "오래 안 나온 번호"
    description = "오래 안 나온 번호에 가중치"

    def __init__(self, cap: int = 30):
        self.cap = cap  # 미출현 기간을 이 값까지만 반영

    def params(self):
        return {"cap": self.cap}

    def weights(self, history):
        return [min(g, self.cap) + 1.0 for g in stats.gaps(history)]


class ExcludePastStrategy(Strategy):
    """역대 1등 당첨번호와 여섯 개가 모두 같은 조합을 뺀다. (보너스 번호는 따지지 않는다)"""

    name = "exclude_past"
    label = "역대 당첨번호 제외"
    description = "역대 1등 당첨번호와 똑같은 조합을 빼고 뽑음"
    group = "exclude"

    def __init__(self):
        self._past: set[Ticket] = set()

    def prepare(self, history):
        self._past = {tuple(sorted(draw.numbers)) for draw in history}

    def accept(self, ticket):
        return tuple(ticket) not in self._past


class ExcludeRangeStrategy(Strategy):
    """low~high 번호를 빼고 뽑는다."""

    group = "exclude"

    def __init__(self, low: int, high: int):
        self.low = low
        self.high = high
        self.name = f"exclude_{low}_{high}"
        self.label = f"{low}~{high} 제외"
        self.description = f"{low}번부터 {high}번까지를 빼고 뽑음"

    def params(self):
        return {"range": [self.low, self.high]}

    def weights(self, history):
        return [0.0 if self.low <= n <= self.high else 1.0 for n in range(46)]


class ExcludeRunStrategy(Strategy):
    """연속한 번호가 length개 이상 들어 있는 조합을 뺀다. (예: length=5이면 1,20,21,22,23,24도 빠진다)"""

    group = "run"

    def __init__(self, length: int):
        self.length = length
        self.name = f"exclude_run_{length}"
        self.label = f"연속 {length}자리 제외"
        self.description = f"연속한 번호가 {length}개 이상 들어 있는 조합을 빼고 뽑음"

    def params(self):
        return {"run": self.length}

    def accept(self, ticket):
        return stats.longest_run(ticket) < self.length


class OddCountStrategy(Strategy):
    """홀수가 정확히 odd개(짝수는 6 - odd개)인 조합만 뽑는다. 지정한 번호도 개수에 넣는다.

    여러 개를 함께 쓰면(odd_4+odd_3) 그중 어느 하나에 맞는 조합을 뽑는다.
    """

    group = "parity"

    def __init__(self, odd: int):
        self.odd = odd
        self.name = f"odd_{odd}"
        self.label = f"홀{odd} 짝{6 - odd}"
        self.description = f"홀수 {odd}개, 짝수 {6 - odd}개인 조합만 뽑음"

    def params(self):
        return {"odd": self.odd}

    def accept(self, ticket):
        return stats.odd_count(ticket) == self.odd


class BalancedStrategy(Strategy):
    name = "balanced"
    label = "균형 조합"
    description = "홀짝·합계·구간이 고르게 섞인 조합만"

    def __init__(self):
        self._sum_range = (100, 176)

    def prepare(self, history):
        if len(history) >= 50:
            sums = sorted(sum(d.numbers) for d in history)
            self._sum_range = (stats.percentile(sums, 0.1), stats.percentile(sums, 0.9))

    def accept(self, ticket: Ticket) -> bool:
        low, high = self._sum_range
        return (
            2 <= stats.odd_count(ticket) <= 4
            and low <= sum(ticket) <= high
            and stats.longest_run(ticket) <= 2
            and max(stats.decade_counts(ticket).values()) <= 3
        )


class UnpopularStrategy(Strategy):
    name = "unpopular"
    label = "비인기 조합"
    description = "남들이 덜 고르는 조합 (당첨 시 나눠 갖는 사람이 적음)"
    selects = True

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

    def prepare(self, history):
        grown = len(history) - self._fitted_len
        if self.model is None or grown < 0 or grown >= self.refit_every:
            self.model = popularity.fit(history, self.window)
            self._fitted_len = len(history)

    def score(self, ticket: Sequence[int]) -> float:
        """조합의 로그 인기도. 낮을수록 남들과 덜 겹친다."""
        base = self.model.score(ticket) if self.model else 0.0
        return base + pattern_penalty(ticket)

    def pool_size(self, count):
        return max(self.candidates, count * 10)

    def select(self, pool, count, rng):
        """후보 중 인기도가 낮은 쪽에서, 서로 번호가 덜 겹치는 조합을 고른다."""
        ranked = sorted(pool, key=self.score)
        shortlist = ranked[: max(count, int(len(ranked) * self.keep))]
        rng.shuffle(shortlist)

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


class CombinedStrategy(Strategy):
    """여러 전략을 함께 적용한다. 이름은 '+'로 잇는다. (예: unpopular+exclude_past)"""

    def __init__(self, parts: Sequence[Strategy]):
        self.parts = list(parts)
        self.name = "+".join(p.name for p in self.parts)
        self.label = " + ".join(p.label for p in self.parts)
        self.description = "선택한 전략을 모두 함께 적용"

        self.group = "combined"

    def generate(self, history, count, rng, fixed=(), spread=False):
        return _generate(self.parts, history, count, rng, fixed, spread)


def make_strategies() -> dict[str, Strategy]:
    """전략 이름 -> 새 전략 객체. 전략을 추가하면 여기에 등록한다."""
    items = [RandomStrategy(), HotStrategy(), ColdStrategy(), BalancedStrategy(), UnpopularStrategy(),
             ExcludePastStrategy(), ExcludeRangeStrategy(1, 9), ExcludeRangeStrategy(10, 19),
             ExcludeRangeStrategy(20, 29), ExcludeRangeStrategy(30, 39), ExcludeRangeStrategy(40, 45),
             *(ExcludeRunStrategy(length) for length in range(2, 7)),
             *(OddCountStrategy(odd) for odd in range(6, -1, -1))]
    return {s.name: s for s in items}


def resolve(spec: str) -> Strategy:
    """'unpopular' 또는 'unpopular+exclude_past' 같은 표기를 전략 객체로 바꾼다. 모르는 이름이면 ValueError."""
    available = make_strategies()
    names = [name.strip() for name in spec.split("+")]
    unknown = [name for name in names if name not in available]
    if unknown or not names:
        raise ValueError(f"모르는 전략: {', '.join(unknown) or spec} (사용 가능: {', '.join(available)})")
    if len(names) == 1:
        return available[names[0]]
    # 적는 순서와 상관없이 같은 조합은 같은 이름이 되도록 등록 순서로 맞춘다.
    return CombinedStrategy([available[name] for name in available if name in names])
