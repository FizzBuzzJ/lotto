"""당첨번호 통계. 출현 빈도, 미출현 기간, 조합의 특징 분포 등을 계산한다."""
from __future__ import annotations

import math
from collections import Counter
from typing import Sequence

from .data import Draw


# ---- 조합 하나의 특징 -------------------------------------------------------

def odd_count(numbers: Sequence[int]) -> int:
    return sum(n % 2 for n in numbers)


def longest_run(numbers: Sequence[int]) -> int:
    """연속된 번호가 가장 길게 이어진 길이. 예: (3, 4, 5, 20, ...) -> 3"""
    ordered = sorted(numbers)
    best = run = 1
    for a, b in zip(ordered, ordered[1:]):
        run = run + 1 if b == a + 1 else 1
        best = max(best, run)
    return best


def decade_counts(numbers: Sequence[int]) -> Counter:
    """1~10, 11~20, ... 41~45 구간별 번호 개수."""
    return Counter((n - 1) // 10 for n in numbers)


# ---- 전체 회차 통계 ---------------------------------------------------------

def frequency(draws: Sequence[Draw]) -> list[int]:
    """번호별 출현 횟수. 인덱스가 곧 번호(0번은 쓰지 않음)."""
    counts = [0] * 46
    for d in draws:
        for n in d.numbers:
            counts[n] += 1
    return counts


def gaps(draws: Sequence[Draw]) -> list[int]:
    """번호별로 마지막 출현 이후 지난 회차 수. 직전 회차에 나왔으면 0."""
    result = [len(draws)] * 46
    remaining = 45
    for back, d in enumerate(reversed(draws)):
        for n in d.numbers:
            if result[n] == len(draws):
                result[n] = back
                remaining -= 1
        if remaining == 0:
            break
    return result


def percentile(sorted_values: Sequence[float], q: float) -> float:
    """정렬된 값에서 q(0~1) 분위수."""
    if not sorted_values:
        raise ValueError("값이 없습니다")
    pos = q * (len(sorted_values) - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(sorted_values) - 1)
    return sorted_values[lo] + (sorted_values[hi] - sorted_values[lo]) * (pos - lo)


def chi_square_uniform(draws: Sequence[Draw]) -> tuple[float, int, float]:
    """번호별 출현 횟수가 '모든 번호가 같은 확률'이라는 가정과 맞는지 검정한다.

    반환값: (카이제곱 통계량, 자유도, p값). p값이 작을수록 균등하지 않다는 증거.
    """
    counts = frequency(draws)[1:]
    expected = len(draws) * 6 / 45
    stat = sum((c - expected) ** 2 / expected for c in counts)
    # 한 회차에서 같은 번호가 두 번 나올 수 없으므로(비복원 추출) 보정이 필요하다.
    stat *= (45 - 1) / (45 - 6)
    df = 44
    # 윌슨-힐퍼티 근사로 카이제곱 분포의 꼬리 확률을 구한다.
    z = ((stat / df) ** (1 / 3) - (1 - 2 / (9 * df))) / math.sqrt(2 / (9 * df))
    p_value = 0.5 * math.erfc(z / math.sqrt(2))
    return stat, df, p_value


def report(draws: Sequence[Draw]) -> str:
    """통계 요약을 사람이 읽을 문자열로 만든다."""
    n = len(draws)
    first, last = draws[0], draws[-1]
    counts = frequency(draws)
    expected = n * 6 / 45
    lines = [
        f"분석 대상: {first.round}회({first.date}) ~ {last.round}회({last.date}), 총 {n}회차",
        f"번호당 기대 출현 횟수: {expected:.1f}회",
        "",
        "[번호별 출현 횟수와 기대치 대비 편차]",
    ]
    for row in range(9):
        cells = []
        for col in range(5):
            num = row + col * 9 + 1
            dev = (counts[num] - expected) / expected * 100
            cells.append(f"{num:2d}번 {counts[num]:4d}회 {dev:+6.1f}%")
        lines.append("  " + "   ".join(cells))

    ranked = sorted(range(1, 46), key=lambda k: counts[k], reverse=True)
    lines += [
        "",
        "많이 나온 번호: " + ", ".join(f"{k}({counts[k]})" for k in ranked[:7]),
        "적게 나온 번호: " + ", ".join(f"{k}({counts[k]})" for k in ranked[-7:][::-1]),
    ]

    gap = gaps(draws)
    longest = sorted(range(1, 46), key=lambda k: gap[k], reverse=True)[:7]
    lines.append("오래 안 나온 번호: " + ", ".join(f"{k}({gap[k]}회 전)" for k in longest))

    odd_dist = Counter(odd_count(d.numbers) for d in draws)
    lines += ["", "[홀수 개수 분포]"]
    for k in range(7):
        share = odd_dist[k] / n * 100
        lines.append(f"  홀 {k} : 짝 {6 - k}   {odd_dist[k]:4d}회 {share:5.1f}%  {'■' * round(share / 2)}")

    sums = sorted(sum(d.numbers) for d in draws)
    lines += [
        "",
        "[번호 합계]",
        f"  평균 {sum(sums) / n:.1f}, 중앙값 {percentile(sums, 0.5):.0f}, "
        f"가운데 80% 구간 {percentile(sums, 0.1):.0f} ~ {percentile(sums, 0.9):.0f}",
    ]

    run_dist = Counter(longest_run(d.numbers) for d in draws)
    lines.append(
        "  연속번호 포함 회차: "
        + ", ".join(f"{k}연속 {run_dist[k] / n * 100:.1f}%" for k in sorted(run_dist) if k >= 2)
    )

    stat, df, p = chi_square_uniform(draws)
    lines += ["", "[균등성 검정]", f"  카이제곱 = {stat:.1f} (자유도 {df}), p = {p:.3f}"]
    if p >= 0.05:
        lines.append("  → 번호별 출현 횟수의 차이는 무작위 추첨에서 흔히 나오는 수준입니다.")
        lines.append("    즉 '많이 나온 번호'가 앞으로도 더 잘 나온다는 근거는 데이터에 없습니다.")
    else:
        lines.append("  → 편차가 우연치고는 다소 큽니다. 다만 구간을 바꿔 가며 보면 이런 값도")
        lines.append("    우연히 나올 수 있으니, 백테스트 결과와 함께 판단하세요.")
    return "\n".join(lines)
