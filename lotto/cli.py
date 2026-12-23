"""명령줄 인터페이스.  사용법: python -m lotto <명령> [옵션]"""
from __future__ import annotations

import argparse
import math
import random
import sys
import unicodedata
from typing import Optional, Sequence

from . import backtest, data, export, popularity, stats
from .strategies import Strategy, UnpopularStrategy, any_prize_chance, make_strategies, max_overlap, resolve


# ---- 출력 도우미 ------------------------------------------------------------

def _width(text: str) -> int:
    """터미널에서 차지하는 칸 수 (한글은 2칸)."""
    return sum(2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in text)


def _pad(text: str, width: int, right: bool = False) -> str:
    gap = " " * max(0, width - _width(text))
    return gap + text if right else text + gap


def _table(rows: Sequence[Sequence[str]], right_from: int = 1) -> str:
    """rows를 열 너비를 맞춰 출력한다. right_from번째 열부터는 오른쪽 정렬."""
    widths = [max(_width(r[i]) for r in rows) for i in range(len(rows[0]))]
    return "\n".join(
        "  " + "  ".join(_pad(cell, widths[i], right=i >= right_from) for i, cell in enumerate(row))
        for row in rows
    )


def _format_ticket(numbers: Sequence[int]) -> str:
    return " ".join(f"{n:2d}" for n in numbers)


def _load_or_exit() -> list[data.Draw]:
    draws = data.load()
    if not draws:
        sys.exit("저장된 당첨 데이터가 없습니다. 먼저 실행하세요:  python -m lotto update")
    return draws


# ---- 명령 -------------------------------------------------------------------

def cmd_update(args: argparse.Namespace) -> None:
    print("동행복권에서 당첨 결과를 받는 중...")
    draws, added = data.update(progress=lambda r: print(f"\r  {r}회차까지 받음", end="", flush=True))
    if added:
        print()
    last = draws[-1]
    print(f"새로 받은 회차: {added}개 / 전체 {len(draws)}회차 (최신 {last.round}회, {last.date})")
    print(f"저장 위치: {data.DATA_FILE}")
    # 웹앱 데이터는 새 회차가 있을 때만 다시 만든다. (코드를 고친 뒤에는 export 명령으로 직접 갱신)
    if added or not export.WEB_DATA_FILE.exists():
        _export(draws)


def _export(draws: list[data.Draw]) -> None:
    print("웹앱용 데이터를 만드는 중... (백테스트 포함, 몇 초 걸립니다)")
    print(f"웹앱 데이터: {export.write(draws)}")


def cmd_export(args: argparse.Namespace) -> None:
    _export(_load_or_exit())


def cmd_stats(args: argparse.Namespace) -> None:
    draws = _load_or_exit()
    if args.recent:
        draws = draws[-args.recent:]
    print(stats.report(draws))


def cmd_popularity(args: argparse.Namespace) -> None:
    draws = _load_or_exit()
    model = popularity.fit(draws, window=args.window)
    if not model.fitted:
        sys.exit("인기도를 추정하기에 회차 수가 부족합니다.")

    def pct(n: int) -> str:
        return f"{(math.exp(model.beta[n]) - 1) * 100:+.1f}%"

    ranked = sorted(range(1, 46), key=lambda n: model.beta[n], reverse=True)
    print(f"[번호별 인기도]  최근 {model.rounds_used}회차의 3등 당첨자 수로 추정")
    print("  값은 '그 번호가 당첨번호에 들어갔을 때 당첨자가 평균보다 얼마나 많았는지'입니다.")
    print()
    for row in range(9):
        print("  " + "   ".join(f"{n:2d}번 {pct(n):>7}" for n in (row + col * 9 + 1 for col in range(5))))
    print()
    print("  남들이 많이 고르는 번호: " + ", ".join(f"{n}({pct(n)})" for n in ranked[:8]))
    print("  남들이 덜 고르는 번호:   " + ", ".join(f"{n}({pct(n)})" for n in ranked[-8:][::-1]))

    summary = popularity.validation_summary(draws, popularity.walk_forward(draws, window=args.window))
    if not summary:
        return
    print()
    print(f"[검증]  {summary['fromRound']}회 ~ {summary['toRound']}회, 매 회차를 '그 이전 데이터만으로' 예측")
    print(f"  예측 인기도와 실제 3등 당첨자 수의 상관계수: {summary['correlation']:.2f}  (0 = 무관, 1 = 완전 일치)")
    print()
    table = [["당첨번호의 예측 인기도", "회차 수", "3등 당첨자", "1등 당첨자", "1등 1인당 당첨금"]]
    for g in summary["groups"]:
        prize = f"{g['firstPrize'] / 1e8:.1f}억" if g["firstPrize"] else "-"
        table.append([g["label"], str(g["rounds"]), f"기대의 {g['thirdRatio']:.2f}배",
                      f"기대의 {g['firstRatio']:.2f}배", prize])
    print(_table(table))
    print()
    print("  비인기 번호가 당첨번호였던 회차일수록 당첨자가 적고 1인당 당첨금이 큽니다.")
    print("  (당첨 확률은 어느 구간이든 같습니다. 달라지는 것은 당첨됐을 때 받는 금액입니다.)")


def cmd_pick(args: argparse.Namespace) -> None:
    draws = _load_or_exit()
    rng = random.Random(args.seed)
    chosen = list(make_strategies().values()) if args.strategy == "all" else [args.strategy]

    scorer = UnpopularStrategy()
    scorer.prepare(draws)

    fixed = sorted(set(args.fix or []))
    if len(fixed) > 5 or any(not 1 <= n <= 45 for n in fixed):
        sys.exit("--fix에는 1~45 사이의 번호를 5개까지 줄 수 있습니다.")

    last = draws[-1]
    print(f"{last.round + 1}회차용 번호  (데이터: {last.round}회 {last.date}까지)")
    if fixed:
        print(f"지정한 번호: {_format_ticket(fixed)}  (모든 조합에 들어갑니다)")
    for strategy in chosen:
        print()
        print(f"[{strategy.name}] {strategy.label}: {strategy.description}")
        tickets = strategy.generate(draws, args.count, rng, fixed, args.spread)
        if not tickets:
            print("  조건에 맞는 조합이 없습니다. 조건을 줄여 보세요.")
        elif len(tickets) < args.count:
            print(f"  조건에 맞는 조합이 {len(tickets)}개뿐입니다.")
        for i, ticket in enumerate(tickets, 1):
            odd = stats.odd_count(ticket)
            crowd = math.exp(scorer.score(ticket))
            print(f"  {i:2d})  {_format_ticket(ticket)}    합 {sum(ticket):3d} · 홀{odd} 짝{6 - odd} · 겹침 지수 {crowd:.2f}")
        if len(tickets) > 1:
            shared = max_overlap(tickets, fixed)
            overlap = "게임끼리 겹치는 번호 없음" if not shared else f"게임끼리 최대 {shared}개 겹침"
            print(f"  {overlap} · 한 게임이라도 5등 이상일 확률 {any_prize_chance(tickets) * 100:.2f}%")
    print()
    print("겹침 지수: 1.00이 평균. 낮을수록 같은 번호를 고른 사람이 적어, 당첨 시 나눠 갖는 인원이 줄어듭니다.")
    print("어떤 전략이든 1등 확률은 1/8,145,060으로 같습니다.")


def cmd_backtest(args: argparse.Namespace) -> None:
    draws = _load_or_exit()
    if args.warmup >= len(draws):
        sys.exit(f"warmup({args.warmup})이 전체 회차 수({len(draws)})보다 작아야 합니다.")
    strategies = args.strategies or list(make_strategies().values())

    def progress(done: int, total: int) -> None:
        if done % 25 == 0 or done == total:
            print(f"\r  진행 {done}/{total}회차", end="", file=sys.stderr, flush=True)

    results = backtest.run(draws, strategies, args.tickets, args.warmup, args.seed, progress)
    print(file=sys.stderr)

    tested = len(draws) - args.warmup
    per_strategy = tested * args.tickets
    print(f"백테스트: {draws[args.warmup].round}회 ~ {draws[-1].round}회 ({tested}회차), "
          f"회차당 {args.tickets}게임, 전략별 {per_strategy:,}게임")
    print()
    expected = [p * per_strategy for p in backtest.THEORETICAL_RANK_PROB]
    table = [["전략", "평균 일치", "z", "5등", "4등", "3등", "2등", "1등", "환수율"]]
    table.append(["(무작위 이론값)", f"{backtest.THEORETICAL_MEAN_MATCHES:.3f}", "-",
                  f"{expected[4]:.0f}", f"{expected[3]:.1f}", f"{expected[2]:.2f}",
                  f"{expected[1]:.3f}", f"{expected[0]:.4f}", "-"])
    for r in results:
        table.append([r.name, f"{r.mean_matches:.3f}", f"{r.z_score:+.2f}",
                      str(r.ranks[5]), str(r.ranks[4]), str(r.ranks[3]),
                      str(r.ranks[2]), str(r.ranks[1]), f"{r.return_rate * 100:.1f}%"])
    print(_table(table))
    print()
    print("읽는 법")
    print("  평균 일치: 조합 하나가 당첨번호와 맞은 개수의 평균. 무작위면 0.800입니다.")
    print("  z: 이론값과의 차이를 표준오차로 나눈 값. -2 ~ +2 사이면 우연히 나올 수 있는 차이입니다.")
    print("  환수율: 쓴 돈 대비 받은 당첨금. 로또 전체 환수율은 약 50%지만 그중 30%p가량이 1~3등에")
    print("          몰려 있어, 이 정도 게임 수로는 4·5등 몫(약 18%)만 잡히는 것이 정상입니다.")
    print("          3등이 한 번이라도 걸리면 환수율이 크게 튀므로 전략 비교에는 z를 보세요.")


# ---- 진입점 -----------------------------------------------------------------

def _strategy_arg(text: str) -> Strategy:
    """명령줄의 전략 표기를 전략 객체로 바꾼다. '+'로 이으면 함께 적용한다."""
    try:
        return resolve(text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m lotto", description="로또 6/45 분석 및 번호 생성 도구")
    sub = parser.add_subparsers(dest="command", metavar="명령")

    p = sub.add_parser("update", help="최신 당첨 결과를 받아 저장하고 웹앱 데이터도 갱신")
    p.set_defaults(func=cmd_update)

    p = sub.add_parser("export", help="웹앱 데이터(web/data.js)만 다시 만들기")
    p.set_defaults(func=cmd_export)

    p = sub.add_parser("stats", help="당첨번호 통계")
    p.add_argument("--recent", type=int, metavar="N", help="최근 N회차만 분석")
    p.set_defaults(func=cmd_stats)

    p = sub.add_parser("popularity", help="사람들이 많이 고르는 번호 추정과 검증")
    p.add_argument("--window", type=int, default=600, metavar="N", help="추정에 쓸 최근 회차 수 (기본 600)")
    p.set_defaults(func=cmd_popularity)

    names = ", ".join(make_strategies())
    p = sub.add_parser("pick", help="번호 생성")
    p.add_argument("-s", "--strategy", metavar="전략", default="unpopular",
                   type=lambda text: text if text == "all" else _strategy_arg(text),
                   help=f"전략: {names}. '+'로 이으면 함께 적용 (예: unpopular+exclude_past). "
                        "all이면 전부. 기본 unpopular")
    p.add_argument("-n", "--count", type=int, default=5, help="만들 게임 수 (기본 5)")
    p.add_argument("--fix", type=int, nargs="+", metavar="번호", help="모든 조합에 넣을 번호 (5개까지)")
    p.add_argument("--spread", action="store_true",
                   help="게임끼리 번호가 되도록 겹치지 않게 뽑기 (1등 확률은 같고, 한 게임이라도 당첨될 확률이 조금 오름)")
    p.add_argument("--seed", type=int, help="같은 값을 주면 같은 번호가 나옴")
    p.set_defaults(func=cmd_pick)

    p = sub.add_parser("backtest", help="전략을 과거 회차에 적용해 무작위와 비교")
    p.add_argument("--strategies", nargs="+", type=_strategy_arg, metavar="전략",
                   help="비교할 전략. '+'로 이은 조합도 가능 (기본: 개별 전략 전부)")
    p.add_argument("--tickets", type=int, default=10, help="회차당 게임 수 (기본 10)")
    p.add_argument("--warmup", type=int, default=100, help="처음 몇 회차를 학습용으로만 쓸지 (기본 100)")
    p.add_argument("--seed", type=int, default=42, help="난수 시드 (기본 42)")
    p.set_defaults(func=cmd_backtest)
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    # 한글이 표현되지 않는 출력 환경에서도 오류로 죽지 않게 한다.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")

    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return 0
    try:
        args.func(args)
    except (data.FetchError, ValueError) as exc:
        print(f"오류: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\n중단했습니다.", file=sys.stderr)
        return 130
    return 0
