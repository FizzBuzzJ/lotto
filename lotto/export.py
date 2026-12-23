"""웹앱이 읽을 데이터 파일(web/data.js)을 만든다.

브라우저는 동행복권 서버를 직접 호출할 수 없으므로, 당첨 결과와 무거운 계산
(인기도 추정, 검증, 백테스트)은 여기서 미리 해 두고 웹앱은 결과만 읽는다.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

from . import backtest, popularity
from .data import Draw
from .strategies import make_strategies

WEB_DATA_FILE = Path(__file__).resolve().parent.parent / "web" / "data.js"

BACKTEST_TICKETS = 50
BACKTEST_WARMUP = 100
BACKTEST_SEED = 42


def build(draws: Sequence[Draw]) -> dict:
    strategies = make_strategies()

    model = popularity.fit(draws)
    validation = popularity.validation_summary(draws, popularity.walk_forward(draws))

    results = backtest.run(draws, list(strategies.values()), BACKTEST_TICKETS, BACKTEST_WARMUP, BACKTEST_SEED)
    tested = len(draws) - BACKTEST_WARMUP
    games = tested * BACKTEST_TICKETS

    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        # 한 회차 = [회차, 날짜, 번호 6개, 보너스, 1등 당첨자 수, 1~5등 1인당 당첨금]
        "draws": [[d.round, d.date, *d.numbers, d.bonus, d.winners[0], *d.amounts] for d in draws],
        "strategies": [
            {"name": s.name, "label": s.label, "description": s.description, "group": s.group,
             "params": s.params()}
            for s in strategies.values()
        ],
        "popularity": {
            "roundsUsed": model.rounds_used,
            "beta": [round(b, 5) for b in model.beta[1:]],
            "validation": validation,
        },
        "backtest": {
            "fromRound": draws[BACKTEST_WARMUP].round,
            "toRound": draws[-1].round,
            "rounds": tested,
            "ticketsPerRound": BACKTEST_TICKETS,
            "games": games,
            "expectedRanks": [p * games for p in backtest.THEORETICAL_RANK_PROB],
            "theoreticalMean": backtest.THEORETICAL_MEAN_MATCHES,
            "results": [
                {
                    "name": r.name,
                    "meanMatches": round(r.mean_matches, 4),
                    "z": round(r.z_score, 2),
                    "ranks": r.ranks[1:],
                    "returnRate": round(r.return_rate, 4),
                }
                for r in results
            ],
        },
    }


def write(draws: Sequence[Draw], path: Path = WEB_DATA_FILE) -> Path:
    payload = json.dumps(build(draws), ensure_ascii=False, separators=(",", ":"))
    path.parent.mkdir(parents=True, exist_ok=True)
    # JSON이 아니라 스크립트로 저장한다. 서버 없이 index.html을 더블클릭해 열어도 읽히게 하기 위함.
    path.write_text(f"window.LOTTO_DATA = {payload};\n", encoding="utf-8", newline="\n")
    return path
