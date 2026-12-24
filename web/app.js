"use strict";
/*
 * 로또 6/45 번호 도우미 (웹앱)
 *
 * 당첨 결과와 무거운 계산(인기도 추정, 검증, 백테스트)은 Python이 data.js에 담아 준다.
 * 여기서는 그 데이터를 읽어 화면을 그리고, 번호 생성만 브라우저에서 직접 한다.
 * 번호 생성 규칙은 lotto/strategies.py와 같아야 한다. 한쪽을 고치면 다른 쪽도 고칠 것.
 */
(function () {
  const DATA = window.LOTTO_DATA;

  // ---- DOM 도우미 ---------------------------------------------------------
  const $ = (selector, root = document) => root.querySelector(selector);

  function fill(el, attrs, children) {
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === "class") el.setAttribute("class", value);
      else if (key === "text") el.textContent = value;
      else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
      else el.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat(Infinity)) {
      if (child == null || child === false) continue;
      el.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return el;
  }
  const h = (tag, attrs, ...children) => fill(document.createElement(tag), attrs, children);
  const svg = (tag, attrs, ...children) =>
    fill(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, children);
  /** el의 내용을 children으로 바꾼다. 배열과 null이 섞여 있어도 된다. */
  function mount(el, ...children) {
    el.replaceChildren();
    return fill(el, null, children);
  }

  if (!DATA || !DATA.draws || !DATA.draws.length) {
    mount($("main"), h("div", { class: "card" },
        h("h2", { text: "당첨 데이터를 찾지 못했습니다" }),
        h("p", { class: "muted", text: "PC에서 python -m lotto update 를 실행해 web/data.js 를 만든 뒤 다시 열어 주세요." })));
    return;
  }

  // ---- 데이터 -------------------------------------------------------------
  const draws = DATA.draws.map((r) => ({
    round: r[0],
    date: r[1],
    numbers: r.slice(2, 8),
    bonus: r[8],
    firstWinners: r[9],
    amounts: r.slice(10, 15), // 1~5등 1인당 당첨금
  }));
  const byRound = new Map(draws.map((d) => [d.round, d]));
  const last = draws[draws.length - 1];
  const nextRound = last.round + 1;
  const beta = [0].concat(DATA.popularity.beta); // 인덱스 = 번호
  const strategyInfo = new Map(DATA.strategies.map((s) => [s.name, s]));
  const ALL_NUMBERS = Array.from({ length: 45 }, (_, i) => i + 1);

  // ---- 표시 형식 ----------------------------------------------------------
  const nf = new Intl.NumberFormat("ko-KR");
  const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

  function parseDate(text) {
    const [y, m, d] = text.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function formatDate(date) {
    return `${date.getMonth() + 1}월 ${date.getDate()}일(${WEEKDAYS[date.getDay()]})`;
  }
  function formatWon(amount) {
    if (amount >= 1e8) return `${(amount / 1e8).toFixed(1)}억원`;
    if (amount >= 1e4) return `${nf.format(Math.round(amount / 1e4))}만원`;
    return `${nf.format(amount)}원`;
  }
  const signed = (value, digits = 1) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(digits)}`;

  const nextDrawDate = new Date(parseDate(last.date).getTime() + 7 * 86400000);

  // ---- 통계 계산 ----------------------------------------------------------
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  const oddCount = (numbers) => numbers.filter((n) => n % 2).length;

  function longestRun(sorted) {
    let best = 1, run = 1;
    for (let i = 1; i < sorted.length; i++) {
      run = sorted[i] === sorted[i - 1] + 1 ? run + 1 : 1;
      best = Math.max(best, run);
    }
    return best;
  }
  /**
   * 조합의 홀짝 비율과 연속 번호를 글자로 만든다. 번호 뽑기의 전략과 같은 기준(가장 긴 연속)으로 센다.
   * 예: [3,4,5,20,21,40] -> { parity: "2:4", run: "3자리", detail: " (3·4·5, 20·21)" }
   */
  function shapeOf(numbers) {
    const sorted = numbers.slice().sort((a, b) => a - b);
    const runs = [];
    for (let i = 0; i < sorted.length; i++) {
      let end = i;
      while (sorted[end + 1] === sorted[end] + 1) end++;
      if (end > i) runs.push(sorted.slice(i, end + 1));
      i = end;
    }
    const odd = oddCount(sorted);
    return {
      parity: `${odd}:${sorted.length - odd}`,
      run: runs.length ? `${longestRun(sorted)}자리` : "없음",
      detail: runs.length ? ` (${runs.map((run) => run.join("·")).join(", ")})` : "",
    };
  }
  /** 당첨번호 옆에 붙이는 홀짝·연속 표시 두 개. `.latest-stats` 안에 넣는다. */
  function shapePills(numbers) {
    const shape = shapeOf(numbers);
    return [
      h("span", null, "홀짝 ", h("b", { text: shape.parity })),
      h("span", null, "연속 ", h("b", { text: shape.run }), shape.detail),
    ];
  }
  function frequency(list) {
    const counts = new Array(46).fill(0);
    for (const d of list) for (const n of d.numbers) counts[n]++;
    return counts;
  }
  /** 번호별로 마지막 출현 이후 지난 회차 수. 범위 안에 한 번도 없으면 list.length */
  function gaps(list) {
    const result = new Array(46).fill(list.length);
    for (let back = 0; back < list.length; back++) {
      for (const n of list[list.length - 1 - back].numbers) {
        if (result[n] === list.length) result[n] = back;
      }
    }
    return result;
  }
  function percentile(sorted, q) {
    const pos = q * (sorted.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, sorted.length - 1);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }
  function erfc(x) {
    if (x < 0) return 2 - erfc(-x);
    const t = 1 / (1 + 0.3275911 * x);
    const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
    return poly * Math.exp(-x * x);
  }
  /** 번호별 출현 횟수가 '모두 같은 확률'과 맞는지 검정. lotto/stats.py와 같은 계산 */
  function chiSquare(list) {
    const counts = frequency(list).slice(1);
    const expected = (list.length * 6) / 45;
    const stat = sum(counts.map((c) => (c - expected) ** 2 / expected)) * (44 / 39);
    const df = 44;
    const z = (Math.cbrt(stat / df) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
    return { stat, df, p: 0.5 * erfc(z / Math.SQRT2) };
  }
  function comb(n, k) {
    let result = 1;
    for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
    return result;
  }
  /** 무작위일 때 홀수가 k개일 확률 (홀수 23개, 짝수 22개 중 6개) */
  const oddTheory = (k) => (comb(23, k) * comb(22, 6 - k)) / comb(45, 6);

  // ---- 번호 생성 (lotto/strategies.py와 같은 규칙) --------------------------
  function rand() {
    const buffer = new Uint32Array(1);
    crypto.getRandomValues(buffer);
    return buffer[0] / 4294967296;
  }
  /** numbers에서 서로 다른 size개를 고르게 뽑는다. */
  function sample(numbers, size) {
    const pool = numbers.slice();
    for (let i = 0; i < size; i++) {
      const j = i + Math.floor(rand() * (pool.length - i));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, size);
  }
  /** numbers에서 번호별 가중치(인덱스 = 번호)에 비례하는 확률로 서로 다른 size개를 뽑는다. */
  function weightedPick(weights, numbers, size) {
    const pool = numbers.slice();
    const w = pool.map((n) => weights[n]);
    const chosen = [];
    for (let k = 0; k < size; k++) {
      let r = rand() * sum(w);
      let idx = 0;
      for (; idx < w.length - 1; idx++) {
        r -= w[idx];
        if (r < 0) break;
      }
      chosen.push(pool[idx]);
      pool.splice(idx, 1);
      w.splice(idx, 1);
    }
    return chosen;
  }
  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  const keyOf = (numbers) => numbers.join("-");

  /** 사람들이 수동으로 자주 찍는 모양에 주는 벌점 (strategies.py의 pattern_penalty) */
  function patternPenalty(sorted) {
    let penalty = 0;
    if (sorted[5] <= 31) penalty += 0.5; // 생일로만 만든 조합
    if (longestRun(sorted) >= 3) penalty += 0.3; // 3개 이상 연속
    const steps = new Set(sorted.slice(1).map((n, i) => n - sorted[i]));
    if (steps.size === 1) penalty += 1.0; // 같은 간격
    const columns = new Array(7).fill(0);
    const rows = new Array(7).fill(0);
    for (const n of sorted) {
      columns[(n - 1) % 7]++;
      rows[Math.floor((n - 1) / 7)]++;
    }
    if (Math.max(...columns) >= 4 || Math.max(...rows) >= 4) penalty += 0.4; // 용지상 한 줄
    return penalty;
  }
  /** 겹침 지수: 1이 평균. 낮을수록 같은 조합을 고른 사람이 적다. */
  const crowdIndex = (numbers) => Math.exp(sum(numbers.map((n) => beta[n])) + patternPenalty(numbers));

  const allSums = draws.map((d) => sum(d.numbers)).sort((a, b) => a - b);
  const sumRange = [percentile(allSums, 0.1), percentile(allSums, 0.9)];

  function acceptBalanced(t) {
    const odd = oddCount(t);
    const total = sum(t);
    const decades = new Array(5).fill(0);
    for (const n of t) decades[Math.floor((n - 1) / 10)]++;
    return odd >= 2 && odd <= 4 && total >= sumRange[0] && total <= sumRange[1]
      && longestRun(t) <= 2 && Math.max(...decades) <= 3;
  }

  /** 후보 중 겹침 지수가 낮은 쪽에서, 서로 번호가 덜 겹치는 조합을 고른다. */
  function selectUnpopular(pool, count, params) {
    pool.sort((a, b) => crowdIndex(a) - crowdIndex(b));
    const shortlist = shuffle(pool.slice(0, Math.max(count, Math.floor(pool.length * params.keep))));
    const tickets = [];
    const leftovers = [];
    for (const ticket of shortlist) {
      const overlapsLittle = tickets.every((t) => t.filter((n) => ticket.includes(n)).length <= params.maxOverlap);
      if (overlapsLittle) {
        tickets.push(ticket);
        if (tickets.length === count) return tickets;
      } else {
        leftovers.push(ticket);
      }
    }
    return tickets.concat(leftovers.slice(0, count - tickets.length));
  }

  // 전략은 세 가지 방식으로 조합에 관여하고, 여러 전략을 함께 적용할 수 있다.
  //   weights: 번호별로 뽑힐 가중치(인덱스 = 번호). 0이면 그 번호는 뽑히지 않는다.
  //   accept:  만들어진 조합을 받아들일지 정한다.
  //   select:  넉넉히 만든 후보 중에서 최종 조합을 고른다. (poolSize개의 후보를 받는다)
  // 역대 1등 당첨번호 (여섯 개가 모두 같은 조합을 찾을 때 쓴다)
  const pastTickets = draws.map((d) => d.numbers.slice().sort((a, b) => a - b));
  const pastKeys = new Set(pastTickets.map((t) => keyOf(t)));

  const strategyParts = {
    random: {},
    hot: { weights: (params) => frequency(draws.slice(-params.window)).map((c) => c + 1) },
    cold: { weights: (params) => gaps(draws).map((g) => Math.min(g, params.cap) + 1) },
    exclude_past: { accept: (t) => !pastKeys.has(keyOf(t)), past: true },
    balanced: { accept: acceptBalanced, maxRun: 2, balanced: true },
    unpopular: {
      poolSize: (count, params) => Math.max(params.candidates, count * 10),
      select: selectUnpopular,
    },
  };

  // 구간 제외(1~9 제외 등), 연속 번호 제외, 홀짝 비율 전략은 data.js의 params로 만든다.
  for (const s of DATA.strategies) {
    const { range, run, odd } = s.params || {};
    // 홀수가 정확히 odd개인 조합만 뽑는다. (지정한 번호도 개수에 넣는다)
    // 여러 개를 고르면 그중 하나에 맞으면 되므로, accept를 두지 않고 pickSpace가 한데 모아 처리한다.
    if (odd !== undefined) strategyParts[s.name] = { odd };
    if (range) {
      strategyParts[s.name] = {
        weights: () => [0].concat(ALL_NUMBERS.map((n) => (n >= range[0] && n <= range[1] ? 0 : 1))),
      };
    }
    // 연속한 번호가 run개 이상 들어 있는 조합을 뺀다. (허용되는 가장 긴 연속은 run - 1)
    if (run) strategyParts[s.name] = { accept: (t) => longestRun(t) < run, maxRun: run - 1 };
  }

  /**
   * 조건을 모두 지키는 조합의 수를 정확히 센다.
   * 1번부터 45번까지 차례로 '넣는다/뺀다'를 정해 가면서, (고른 개수, 홀수 개수, 합, 지금 이어지는
   * 연속 길이, 이 번호대에서 고른 개수)별 경우의 수를 쌓는다. 균형 조합을 쓰지 않으면 합·번호대는 따지지 않고,
   * 홀수 개수는 균형 조합이나 홀짝 비율을 쓸 때만 따진다.
   *   canUse[n]: n을 넣을 수 있는가, mustUse[n]: n이 반드시 들어가야 하는가,
   *   oddAllowed: 허용하는 홀수 개수들(정하지 않으면 null)
   */
  const countCache = new Map();
  function countCombos(canUse, mustUse, maxRun, balanced, oddAllowed = null) {
    const cacheKey = [canUse.map(Number).join(""), mustUse.map(Number).join(""), maxRun, balanced, oddAllowed].join("|");
    if (countCache.has(cacheKey)) return countCache.get(cacheKey);
    const trackOdd = balanced || oddAllowed !== null;
    const O = trackOdd ? 7 : 1; // 홀수 개수
    const S = balanced ? 256 : 1; // 합 (최대 40+…+45 = 255)
    const R = maxRun + 1; // 이어지는 연속 길이
    const D = balanced ? 4 : 1; // 이 번호대에서 고른 개수 (3개까지)
    const at = (c, o, s, r, d) => (((c * O + o) * S + s) * R + r) * D + d;
    let cur = new Float64Array(7 * O * S * R * D);
    let next = new Float64Array(cur.length);
    cur[0] = 1;
    for (let n = 1; n <= 45; n++) {
      next.fill(0);
      const newDecade = (n - 1) % 10 === 0;
      const odd = trackOdd ? n % 2 : 0;
      const add = balanced ? n : 0;
      for (let c = 0; c <= 6; c++) for (let o = 0; o < O; o++) for (let sm = 0; sm < S; sm++) {
        for (let r = 0; r < R; r++) for (let d = 0; d < D; d++) {
          const ways = cur[at(c, o, sm, r, d)];
          if (!ways) continue;
          const d0 = newDecade ? 0 : d;
          if (!mustUse[n]) next[at(c, o, sm, 0, d0)] += ways;
          if (canUse[n] && c < 6 && r < maxRun && (!balanced || (d0 < 3 && sm + add < S))) {
            next[at(c + 1, o + odd, sm + add, r + 1, balanced ? d0 + 1 : 0)] += ways;
          }
        }
      }
      [cur, next] = [next, cur];
    }
    let total = 0;
    for (let o = 0; o < O; o++) for (let sm = 0; sm < S; sm++) {
      if (balanced && (o < 2 || o > 4 || sm < sumRange[0] || sm > sumRange[1])) continue;
      if (oddAllowed !== null && !oddAllowed.includes(o)) continue;
      for (let r = 0; r < R; r++) for (let d = 0; d < D; d++) total += cur[at(6, o, sm, r, d)];
    }
    countCache.set(cacheKey, total);
    return total;
  }

  /**
   * 전략과 지정 번호로 정해지는 '뽑을 수 있는 범위'.
   * fixed의 번호는 모든 조합에 넣고(제외 조건보다 우선), 나머지 자리만 numbers에서 뽑는다.
   */
  function pickSpace(names, fixed) {
    const parts = names.map((name) => ({ ...strategyParts[name], params: strategyInfo.get(name).params || {} }));
    const weights = new Array(46).fill(1);
    for (const part of parts) {
      if (part.weights) part.weights(part.params).forEach((w, n) => { weights[n] *= w; });
    }
    const numbers = ALL_NUMBERS.filter((n) => weights[n] > 0 && !fixed.includes(n));
    const need = 6 - fixed.length;
    const maxRun = Math.min(6, ...parts.map((part) => part.maxRun || 6)); // 허용되는 가장 긴 연속
    const balanced = parts.some((part) => part.balanced);
    const mustUse = [false].concat(ALL_NUMBERS.map((n) => fixed.includes(n)));
    const canUse = [false].concat(ALL_NUMBERS.map((n) => weights[n] > 0 || mustUse[n]));
    // 홀짝 비율. 여러 개를 고르면 그중 어느 하나에 맞는 조합을 뽑는다. (다른 전략과 달리 '모두'가 아니라 '하나라도')
    const oddValues = [...new Set(parts.filter((part) => part.odd !== undefined).map((part) => part.odd))].sort((a, b) => a - b);
    const oddAllowed = oddValues.length ? oddValues : null;
    const oddOk = (t) => !oddAllowed || oddAllowed.includes(oddCount(t));
    const fixedOdd = oddCount(fixed);
    /** [남은 자리에 넣을 홀수 개수, 그렇게 채우는 경우의 수]를 허용된 홀짝 비율마다 돌려준다. */
    const oddWays = (list) => {
      const odds = oddCount(list);
      const evens = list.length - odds;
      return oddValues.map((odd) => odd - fixedOdd)
        .filter((want) => want >= 0 && want <= Math.min(need, odds) && need - want <= evens)
        .map((want) => [want, Math.round(comb(odds, want) * comb(evens, need - want))]);
    };
    /** list로 남은 자리를 채우는 경우의 수 (accept로 거르기 전) */
    const ways = (list) => {
      if (!oddAllowed) return list.length >= need ? Math.round(comb(list.length, need)) : 0;
      return sum(oddWays(list).map(([, count]) => count));
    };
    // 역대 당첨번호 제외: 다른 조건을 모두 지키는 조합 중에서 역대 당첨번호와 같은 것만큼 더 줄어든다.
    const pastHits = !parts.some((part) => part.past) ? 0 : pastKeys.size && pastTickets.filter((t, i) =>
      pastTickets.findIndex((u) => keyOf(u) === keyOf(t)) === i // 같은 조합이 두 번 나왔으면 한 번만 센다
      && fixed.every((n) => t.includes(n)) && t.every((n) => canUse[n])
      && oddOk(t) && parts.every((part) => part.past || !part.accept || part.accept(t))).length;
    return {
      parts, weights, numbers, need, balanced, pastHits, oddAllowed, oddWays, ways,
      runLimit: Math.min(7, ...parts.filter((part) => !part.balanced).map((part) => (part.maxRun || 6) + 1)), // 연속 몇 자리부터 빼는가 (7 = 안 뺌)
      excluded: ALL_NUMBERS.filter((n) => weights[n] === 0 && !fixed.includes(n)),
      overridden: fixed.filter((n) => weights[n] === 0), // 제외 조건에 걸리지만 지정해서 들어가는 번호
      raw: ways(numbers), // 거르기 전의 조합 수
      total: countCombos(canUse, mustUse, maxRun, balanced, oddAllowed) - pastHits, // 조건을 모두 지키는 조합 수
    };
  }

  /**
   * names의 전략을 모두 함께 적용해 서로 다른 조합을 최대 count개 만든다.
   * 조건이 좁아 만들 수 있는 조합이 모자라면 count보다 적게 돌려준다.
   */
  function generate(names, count, fixed = [], spread = false) {
    const { parts, weights, numbers, need, raw, total, oddAllowed, oddWays, ways } = pickSpace(names, fixed);
    if (!total) return [];
    const pickFrom = (list, size) => (list.every((n) => weights[n] === weights[list[0]])
      ? sample(list, size) : weightedPick(weights, list, size));
    // 홀짝 비율을 정했으면, 뽑은 뒤 거르지 않고 홀수와 짝수를 필요한 개수만큼 따로 뽑는다.
    // 비율이 여러 개면 경우의 수에 비례해서 하나를 고른다. (조합 하나하나가 같은 확률로 나오게)
    const drawRest = (pool) => {
      if (!oddAllowed) return pickFrom(pool, need);
      const options = oddWays(pool);
      let at = Math.random() * sum(options.map(([, count]) => count));
      const [want] = options.find(([, count]) => (at -= count) < 0) || options[options.length - 1];
      return pickFrom(pool.filter((n) => n % 2), want).concat(pickFrom(pool.filter((n) => n % 2 === 0), need - want));
    };
    /** pool에서 뽑아 조건(과 fits)에 맞는 서로 다른 조합을 want개까지 모은다. */
    const candidates = (pool, want, tries, fits) => {
      const limit = ways(pool); // 거르기 전에 만들 수 있는 조합 수
      const seen = new Set();
      const found = [];
      for (; tries > 0 && found.length < want && seen.size < limit; tries--) {
        const ticket = fixed.concat(drawRest(pool)).sort((a, b) => a - b);
        const key = keyOf(ticket);
        if (seen.has(key)) continue;
        seen.add(key);
        if ((!fits || fits(ticket)) && parts.every((part) => !part.accept || part.accept(ticket))) found.push(ticket);
      }
      return found;
    };
    const selector = parts.find((part) => part.select);
    if (spread) return spreadTickets(count, need, fixed.length, numbers, candidates, selector);
    // 뽑은 뒤 조건에 안 맞으면 버리는 방식이라, 맞는 조합이 드물수록 시도 횟수를 늘리되 한도를 둔다.
    const collect = (target) => candidates(numbers, Math.min(target, total),
      Math.min(300000, 5000 + Math.ceil((Math.min(target, total) * 20 * raw) / total)));
    if (!selector) return collect(count);
    const pool = collect(selector.poolSize(count, selector.params));
    return selector.select(pool, Math.min(count, pool.length), selector.params);
  }

  const overlapOf = (a, b) => a.filter((n) => b.includes(n)).length;
  const SPREAD_TRIES = 3000; // 겹침을 줄여 뽑을 때, 게임 하나의 후보를 찾는 시도 횟수 한도

  /**
   * 게임끼리 번호가 되도록 겹치지 않게 한 게임씩 차례로 뽑는다. (strategies.py의 _spread)
   * 먼저 앞 게임들이 쓰지 않은 번호만으로 뽑아 보고, 번호가 모자라거나 조건에 맞는 조합이 없으면
   * 앞 게임 하나와 겹쳐도 되는 번호 수를 1개, 2개, ... 로 늘린다. (지정한 번호는 겹침으로 세지 않는다)
   */
  function spreadTickets(count, need, fixedCount, numbers, candidates, selector) {
    const want = selector ? selector.poolSize(1, selector.params) : 1;
    const tickets = [];
    for (let game = 0; game < count; game++) {
      let found = [];
      for (let allowed = 0; allowed < need && !found.length; allowed++) {
        found = allowed === 0
          ? candidates(numbers.filter((n) => !tickets.some((t) => t.includes(n))), want, SPREAD_TRIES)
          : candidates(numbers, want, SPREAD_TRIES, (ticket) => tickets.every((t) => overlapOf(ticket, t) - fixedCount <= allowed));
      }
      if (!found.length) break;
      tickets.push(selector ? selector.select(found, 1, selector.params)[0] : found[0]);
    }
    return tickets;
  }

  /** 게임끼리 가장 많이 겹치는 번호 수. (지정한 번호는 세지 않는다) */
  function maxOverlap(tickets, fixedCount) {
    let most = 0;
    tickets.forEach((a, i) => tickets.slice(i + 1).forEach((b) => { most = Math.max(most, overlapOf(a, b) - fixedCount); }));
    return most;
  }

  /**
   * tickets 중 한 게임이라도 5등 이상(3개 이상 일치)에 당첨될 확률. (strategies.py의 any_prize_chance)
   * 1번부터 45번까지 차례로 '당첨번호에 들어간다/안 들어간다'를 정해 가면서, 어느 게임도 3개를
   * 맞히지 못한 경우의 수를 (당첨번호 개수, 게임별 맞힌 개수)별로 쌓는다. 게임별 맞힌 개수는 3진수로 묶는다.
   */
  function anyPrizeChance(tickets) {
    const place = tickets.map((_, i) => 3 ** i);
    const layers = Array.from({ length: 7 }, () => new Map());
    layers[0].set(0, 1);
    for (const n of ALL_NUMBERS) {
      const holders = place.filter((_, i) => tickets[i].includes(n));
      const step = sum(holders);
      for (let drawn = 5; drawn >= 0; drawn--) {
        for (const [state, ways] of layers[drawn]) {
          if (holders.some((p) => Math.floor(state / p) % 3 === 2)) continue; // n까지 맞으면 3개 일치가 된다
          layers[drawn + 1].set(state + step, (layers[drawn + 1].get(state + step) || 0) + ways);
        }
      }
    }
    return 1 - sum([...layers[6].values()]) / Math.round(comb(45, 6));
  }

  // 조합에 쓴 전략들은 이름을 '+'로 이어 하나의 값으로 다룬다. (예: "exclude_past+unpopular")
  const strategyKey = (names) => DATA.strategies.map((s) => s.name).filter((name) => names.includes(name)).join("+");
  const strategyLabel = (key) => (key || "").split("+")
    .map((name) => (strategyInfo.get(name) || {}).label).filter(Boolean).join(" + ");

  /** 당첨 등수(1~5), 낙첨이면 0 */
  function rankOf(numbers, draw) {
    const matched = numbers.filter((n) => draw.numbers.includes(n)).length;
    if (matched === 6) return 1;
    if (matched === 5) return numbers.includes(draw.bonus) ? 2 : 3;
    if (matched === 4) return 4;
    if (matched === 3) return 5;
    return 0;
  }

  // ---- 저장한 번호 -----------------------------------------------------------
  // 기본은 이 브라우저(localStorage)에만 보관한다. 로그인하면 sync.js가 아래 LottoStore를
  // 통해 변경을 계정에 올리고, 다른 기기의 변경을 받아 온다.
  const STORAGE_KEY = "lotto645.saved.v1";
  const sameTicket = (a, round, numbers) => a.round === round && keyOf(a.numbers) === keyOf(numbers);
  const store = {
    items: [],
    listeners: new Set(),
    syncState: "off", // off: 동기화 미설정, signed-out: 로그인 전, signed-in: 동기화 중
    load() {
      try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
        this.items = Array.isArray(parsed) ? parsed.filter((x) => x && Array.isArray(x.numbers) && x.round) : [];
      } catch (error) {
        this.items = [];
      }
    },
    persist() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.items));
      } catch (error) {
        // 저장소를 쓸 수 없는 환경(사생활 보호 모드 등)에서는 화면에만 유지된다.
      }
    },
    /** 이 기기에서 사용자가 직접 바꾼 내용을 알린다. (다른 기기에서 받아 온 변경은 알리지 않는다) */
    emit(change) {
      for (const listener of this.listeners) listener(change);
    },
    has(round, numbers) {
      return this.items.some((x) => sameTicket(x, round, numbers));
    },
    toggle(round, numbers, strategy) {
      const existing = this.items.find((x) => sameTicket(x, round, numbers));
      if (existing) {
        this.items = this.items.filter((x) => x !== existing);
        this.persist();
        this.emit({ added: [], removed: [existing] });
      } else {
        const item = { round, numbers, strategy: strategy || "", savedAt: Date.now() };
        this.items.push(item);
        this.persist();
        this.emit({ added: [item], removed: [] });
      }
    },
    removeRound(round) {
      const removed = this.items.filter((x) => x.round === round);
      this.items = this.items.filter((x) => x.round !== round);
      this.persist();
      this.emit({ added: [], removed });
    },
  };
  store.load();

  // sync.js가 쓰는 창구
  window.LottoStore = {
    items: () => store.items.map((x) => ({ ...x, numbers: x.numbers.slice() })),
    subscribe(listener) {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    /** 계정에서 받아 온 목록으로 통째로 바꾼다. */
    replaceAll(items) {
      store.items = items
        .filter((x) => x && Array.isArray(x.numbers) && x.numbers.length === 6 && x.round)
        .sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
      store.persist();
      renderSaved();
      refreshTicketLists();
    },
    setSyncState(state) {
      store.syncState = state;
      renderSaved();
    },
  };

  // ---- 공통 화면 조각 -------------------------------------------------------
  function ball(number, extraClass) {
    const group = Math.min(4, Math.floor((number - 1) / 10));
    return h("span", { class: `ball g${group}${extraClass ? " " + extraClass : ""}`, text: number });
  }
  function ballRow(numbers, bonus) {
    return h("div", { class: "balls" },
      numbers.map((n) => ball(n)),
      bonus ? [h("span", { class: "plus", text: "+", "aria-label": "보너스" }), ball(bonus)] : null);
  }
  /** 1~45 번호판. 누른 번호를 picked(Set)에 최대 max개까지 담고, 바뀔 때마다 onChange를 부른다. */
  function numberGrid(picked, max, onChange) {
    const buttons = ALL_NUMBERS.map((n) => h("button", {
      class: `num g${Math.min(4, Math.floor((n - 1) / 10))}`, type: "button", "aria-pressed": "false", text: n,
      onclick() {
        if (picked.has(n)) picked.delete(n);
        else if (picked.size < max) picked.add(n);
        onChange();
      },
    }));
    return {
      el: h("div", { class: "num-grid", role: "group", "aria-label": "번호 선택" }, buttons),
      /** picked의 내용을 버튼에 반영한다. */
      refresh() {
        const full = picked.size >= max;
        buttons.forEach((button, i) => {
          const on = picked.has(i + 1);
          button.classList.toggle("on", on);
          button.setAttribute("aria-pressed", String(on));
          button.disabled = full && !on;
        });
      },
    };
  }
  function table(headers, rows, rowClass) {
    return h("div", { class: "table-wrap" },
      h("table", null,
        h("thead", null, h("tr", null, headers.map((text) => h("th", { scope: "col", text })))),
        h("tbody", null, rows.map((cells, i) =>
          h("tr", { class: rowClass ? rowClass(i) : null }, cells.map((text) => h("td", { text })))))));
  }
  const tableDetails = (headers, rows) =>
    h("details", null, h("summary", { text: "표로 보기" }), table(headers, rows));

  // ---- 막대 차트 -----------------------------------------------------------
  function niceStep(span, target) {
    const raw = span / target;
    const power = Math.pow(10, Math.floor(Math.log10(raw)));
    const unit = [1, 2, 5, 10].find((u) => u * power >= raw);
    return unit * power;
  }

  /**
   * 세로 막대 차트. 0을 기준선으로 위아래로 자란다.
   * config: { items: [{label, value, cls, tipValue, tipLabel}], min, max, step, tickFormat,
   *           ref: {value}, showLabel(label), ariaLabel, height }
   */
  function columnChart(config) {
    const host = h("div", { class: "chart", tabindex: "0", role: "group", "aria-label": config.ariaLabel });
    const tooltip = h("div", { class: "tooltip", role: "status", hidden: true });
    let geometry = null;
    let bars = [];
    let active = -1;

    function setActive(index) {
      active = index;
      host.classList.toggle("has-active", index >= 0);
      bars.forEach((bar, i) => bar.classList.toggle("active", i === index));
      if (index < 0 || !geometry) {
        tooltip.hidden = true;
        return;
      }
      const item = config.items[index];
      mount(tooltip, h("strong", { text: item.tipValue }), h("span", { text: item.tipLabel }));
      tooltip.hidden = false;
      const center = geometry.left + geometry.band * (index + 0.5);
      const width = tooltip.offsetWidth;
      const x = Math.max(0, Math.min(geometry.width - width, center - width / 2));
      const top = Math.min(geometry.y(Math.max(item.value, 0)), geometry.y(0)) - tooltip.offsetHeight - 8;
      tooltip.style.left = `${x}px`;
      tooltip.style.top = `${Math.max(0, top)}px`;
    }

    function draw() {
      const width = host.clientWidth;
      if (!width) return;
      const height = config.height || 220;
      const margin = { left: 40, right: 8, top: 18, bottom: 22 };
      const plotW = width - margin.left - margin.right;
      const plotH = height - margin.top - margin.bottom;
      const y = (v) => margin.top + ((config.max - v) / (config.max - config.min)) * plotH;
      const band = plotW / config.items.length;
      const barW = Math.max(2, Math.min(24, band - 2)); // 막대 사이 2px 간격
      const root = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });

      for (let v = config.min; v <= config.max + 1e-9; v += config.step) {
        const isZero = Math.abs(v) < 1e-9;
        root.append(
          svg("line", { class: isZero ? "baseline" : "gridline", x1: margin.left, x2: width - margin.right, y1: y(v), y2: y(v) }),
          svg("text", { x: margin.left - 6, y: y(v) + 4, "text-anchor": "end" }, config.tickFormat(isZero ? 0 : v)));
      }

      const zeroY = y(0);
      bars = config.items.map((item, i) => {
        const x = margin.left + band * i + (band - barW) / 2;
        const endY = y(item.value);
        const size = Math.abs(endY - zeroY);
        const r = Math.min(4, barW / 2, size);
        const dir = item.value >= 0 ? 1 : -1; // 값 쪽 끝만 둥글게, 기준선 쪽은 직각
        const d = `M${x},${zeroY} V${endY + dir * r} Q${x},${endY} ${x + r},${endY} H${x + barW - r} `
          + `Q${x + barW},${endY} ${x + barW},${endY + dir * r} V${zeroY} Z`;
        const path = svg("path", { class: `bar ${item.cls || ""}`, d });
        root.append(path);
        if (config.showLabel(item.label)) {
          root.append(svg("text", { x: x + barW / 2, y: height - 6, "text-anchor": "middle" }, item.label));
        }
        return path;
      });

      if (config.ref) {
        const refY = y(config.ref.value);
        root.append(svg("line", { class: "ref", x1: margin.left, x2: width - margin.right, y1: refY, y2: refY }));
      }

      geometry = { left: margin.left, band, width, y };
      mount(host, root, tooltip);
      setActive(active);
    }

    function indexAt(event) {
      const x = event.clientX - host.getBoundingClientRect().left - geometry.left;
      return Math.max(0, Math.min(config.items.length - 1, Math.floor(x / geometry.band)));
    }
    host.addEventListener("pointermove", (event) => geometry && setActive(indexAt(event)));
    host.addEventListener("pointerdown", (event) => geometry && setActive(indexAt(event)));
    host.addEventListener("pointerleave", () => setActive(-1));
    host.addEventListener("blur", () => setActive(-1));
    host.addEventListener("keydown", (event) => {
      const lastIndex = config.items.length - 1;
      const moves = { ArrowRight: active + 1, ArrowLeft: active < 0 ? lastIndex : active - 1, Home: 0, End: lastIndex };
      if (event.key === "Escape") setActive(-1);
      else if (event.key in moves) {
        event.preventDefault();
        setActive(Math.max(0, Math.min(lastIndex, moves[event.key])));
      }
    });
    new ResizeObserver(draw).observe(host);
    return host;
  }

  // ---- 머리말, 당첨번호 조회 --------------------------------------------------
  function renderHeader() {
    $("#data-note").textContent = `${last.round}회(${last.date})까지의 당첨 결과 ${nf.format(draws.length)}회차 기준`;
    // 버전은 배포할 때 Actions가 version.js에 적는다. 로컬에서는 비어 있어 표시하지 않는다.
    $("#app-version").textContent = window.APP_VERSION || "";

    // 다음 추첨일이 하루 넘게 지났는데 데이터가 그대로면 갱신이 필요하다는 뜻이다.
    if (Date.now() > nextDrawDate.getTime() + 86400000 * 1.5) {
      $("#latest").before(h("div", { class: "notice", role: "status",
        text: `${nextRound}회 추첨일이 지났지만 결과가 아직 반영되지 않았습니다. 데이터를 갱신해 주세요.` }));
    }
    renderDrawLookup();
  }

  /**
   * 당첨번호 카드. 처음에는 최근 회차를 보여 주고, 회차를 고르거나 입력하면 그 회차로 바뀐다.
   * 조작 버튼의 포커스와 '등수별 당첨금'의 펼침 상태가 유지되도록, 틀은 한 번만 만들고 내용만 갈아 끼운다.
   */
  function renderDrawLookup() {
    const first = draws[0];
    let current = last;

    const title = h("strong");
    const date = h("span", { class: "muted small" });
    const balls = h("div");
    const stats = h("p", { class: "latest-stats", title: "보너스 번호는 세지 않습니다" });
    const prize = h("p", { class: "latest-prize" });
    const prizeTable = h("div");
    const error = h("p", { class: "notice error", role: "alert", hidden: true });

    const select = h("select", { class: "field", "aria-label": "회차 선택", onchange: () => show(select.value) },
      draws.slice().reverse().map((d) => h("option", { value: d.round, text: `${d.round}회 · ${d.date}` })));
    const prev = h("button", { class: "btn icon", type: "button", "aria-label": "이전 회차", title: "이전 회차",
      onclick: () => show(current.round - 1) }, "‹");
    const next = h("button", { class: "btn icon", type: "button", "aria-label": "다음 회차", title: "다음 회차",
      onclick: () => show(current.round + 1) }, "›");
    const latest = h("button", { class: "btn", type: "button", onclick: () => show(last.round) }, "최신");
    const input = h("input", { class: "field", type: "number", inputmode: "numeric", min: first.round, max: last.round,
      placeholder: "회차 입력", "aria-label": "회차 입력" });

    function show(value) {
      const text = String(value).trim();
      const draw = /^\d+$/.test(text) ? byRound.get(Number(text)) : null;
      if (!draw) {
        error.textContent = `${first.round}회부터 ${last.round}회까지의 회차를 입력해 주세요.`;
        error.hidden = false;
        return;
      }
      current = draw;
      error.hidden = true;
      input.value = "";
      const drawn = parseDate(draw.date);
      title.textContent = `${draw.round}회 당첨번호`;
      date.textContent = `${drawn.getFullYear()}년 ${formatDate(drawn)} 추첨`;
      mount(balls, ballRow(draw.numbers, draw.bonus));
      // 홀짝 비율과 연속 번호 (보너스 제외).
      mount(stats, shapePills(draw.numbers));
      prize.textContent = draw.firstWinners > 0
        ? `1등 ${nf.format(draw.firstWinners)}명, 1인당 ${formatWon(draw.amounts[0])}`
        : "1등 당첨자 없음";
      mount(prizeTable, table(["등수", "1인당 당첨금"], draw.amounts.map((amount, i) =>
        [`${i + 1}등`, amount > 0 ? `${nf.format(amount)}원` : "당첨자 없음"])));
      select.value = draw.round;
      prev.disabled = draw === first;
      next.disabled = draw === last;
      latest.disabled = draw === last;
    }

    // 회차 조회 칸. 좁은 화면에서는 접어 두고, 넓은 화면에서는 늘 펼쳐 둔다(접는 줄은 CSS가 숨긴다).
    const narrow = window.matchMedia("(max-width: 420px)");
    const drawBox = h("details", { class: "draw-box", open: !narrow.matches },
      h("summary", { text: "다른 회차 조회" }),
      h("div", { class: "draw-nav" },
        h("div", { class: "draw-step" }, prev, select, next),
        latest,
        h("form", { class: "draw-search", novalidate: true,
          onsubmit(event) {
            event.preventDefault();
            show(input.value);
          } },
          input, h("button", { class: "btn", type: "submit" }, "조회"))),
      error);
    // 화면이 넓어지면(가로로 돌리는 등) 접는 줄이 사라지므로 펼쳐 둔다.
    narrow.addEventListener("change", (event) => {
      if (!event.matches) drawBox.open = true;
    });

    mount($("#latest"),
      h("div", { class: "latest-head" }, title, date),
      // 넓은 화면에서는 공 옆에, 좁은 화면에서는 공 아래 한 줄로 내려간다.
      h("div", { class: "latest-balls" }, balls, stats),
      // 당첨금 한 줄과 접어 둔 표를 한 줄에 둔다. 표를 펼치면 아래 줄을 다 쓴다.
      h("div", { class: "latest-row" }, prize,
        h("details", null, h("summary", { text: "등수별 당첨금" }), prizeTable)),
      drawBox);
    show(last.round);
  }

  // ---- 번호 뽑기 ------------------------------------------------------------
  const pickState = {
    picks: ["unpopular"], // 뽑는 방식. 비어 있으면 무작위
    excludes: [], // 번호 제외 전략
    runs: [], // 연속 번호 제외 전략 (하나만)
    parity: [], // 홀짝 비율 전략 (여러 개면 그중 하나에 맞는 조합)
    fixed: new Set(), // 모든 게임에 넣을 번호
    count: 5,
    spread: false, // 게임끼리 번호가 되도록 겹치지 않게 뽑는다
    tickets: [], resultStrategy: "", resultFixed: [], resultSpread: false, note: "",
  };

  function ticketRow(numbers, round, strategyName, onChange) {
    const crowd = crowdIndex(numbers);
    const shape = shapeOf(numbers);
    const saved = store.has(round, numbers);
    return h("div", { class: "ticket" },
      ballRow(numbers),
      // 항목 사이의 구분점은 CSS가 그린다. 줄이 넘어가면 항목 단위로 내려가고, 줄 첫머리의 점은 가려진다.
      h("div", { class: "info clip" }, h("div", { class: "facts" },
        // 좁은 화면에서는 줄 수를 줄이려고 합과 '지수'를 숨긴다.
        h("i", { class: "wide-only", text: `합 ${sum(numbers)}` }),
        // 홀짝 비율과 연속 번호. 내 번호·당첨번호 카드와 같은 표기를 쓴다.
        h("span", null, "홀짝 ", h("b", { text: shape.parity })),
        h("span", null, "연속 ", h("b", { text: shape.run }), shape.detail),
        h("span", null, "겹침", h("i", { class: "wide-only", text: " 지수" }), " ",
          h("strong", { text: crowd.toFixed(2) })),
        crowd >= 1.3
          ? h("span", { class: "no-dot" }, h("span", { class: "tag warn", text: "⚠ 남들과 겹치기 쉬움" }))
          : null)),
      h("button", {
        class: `btn${saved ? " on" : ""}`, type: "button", "aria-pressed": String(saved),
        onclick() {
          store.toggle(round, numbers, strategyName);
          onChange();
        },
      }, saved ? "★ 저장됨" : "☆ 저장"));
  }

  /** 저장 여부가 바뀌었을 때, 조합을 보여 주는 목록들의 ☆/★ 표시를 맞춘다. */
  function refreshTicketLists() {
    renderPickResults();
    renderWheelResults();
  }

  /** 뽑은 게임들이 서로 얼마나 겹치는지와, 그중 한 게임이라도 당첨될 확률 */
  function spreadSummary(tickets, fixed, spread) {
    const shared = maxOverlap(tickets, fixed.length);
    const apart = fixed.length ? "지정한 번호 말고는 겹치는 번호가 없습니다" : "게임끼리 겹치는 번호가 없습니다";
    const overlap = !shared ? apart
      : spread ? `남은 번호로는 조건을 맞출 수 없어 게임끼리 최대 ${shared}개 겹칩니다`
      : `게임끼리 최대 ${shared}개 겹칩니다`;
    return h("p", { class: "spread-summary" },
      `${overlap}. 이 ${tickets.length}게임 중 한 게임이라도 5등 이상일 확률은 `,
      h("strong", { text: percentText(anyPrizeChance(tickets)) }), "입니다.");
  }

  function renderPickResults() {
    const box = $("#pick-results");
    const { tickets, resultStrategy, resultFixed, resultSpread, note } = pickState;
    box.hidden = !tickets.length && !note;
    if (box.hidden) return;
    if (!tickets.length) {
      mount(box, h("p", { class: "notice", style: "margin:0", text: note }));
      return;
    }
    const allSaved = tickets.every((t) => store.has(nextRound, t));
    const onChange = () => {
      refreshTicketLists();
      renderSaved();
    };
    mount(box, h("div", { class: "list-head" },
        h("h2", { text: `${strategyLabel(resultStrategy)} ${tickets.length}게임` }),
        h("button", {
          class: "btn", type: "button", disabled: allSaved,
          onclick() {
            for (const t of tickets) {
              if (!store.has(nextRound, t)) store.toggle(nextRound, t, resultStrategy);
            }
            onChange();
          },
        }, allSaved ? "모두 저장됨" : "모두 저장")),
      resultFixed.length ? h("p", { class: "sub", text: `지정한 번호 ${resultFixed.join(", ")} 포함` }) : null,
      note ? h("p", { class: "notice", text: note }) : null,
      tickets.map((t) => ticketRow(t, nextRound, resultStrategy, onChange)),
      tickets.length > 1 ? spreadSummary(tickets, resultFixed, resultSpread) : null,
      h("p", { class: "muted small", style: "margin:10px 0 0",
        text: "겹침 지수는 1.00이 평균입니다. 낮을수록 같은 번호를 고른 사람이 적어, 당첨 시 나눠 갖는 인원이 줄어듭니다. 당첨 확률은 모든 조합이 같습니다." }));
  }

  // 당첨 확률 표시
  const TOTAL_COMBOS = 8145060;
  const RANK_ODDS = [ // [등수, 조건, 8,145,060가지 중 해당하는 경우의 수]
    ["1등", "6개", 1], ["2등", "5개 + 보너스", 6], ["3등", "5개", 228], ["4등", "4개", 11115], ["5등", "3개", 182780],
  ];
  const oneIn = (p) => `1 / ${nf.format(Math.round(1 / p))}`;
  function percentText(p) {
    const v = p * 100;
    // 100%에 아주 가까운 값이 100.0%로 뭉개지지 않게 자릿수를 늘린다.
    if (v > 99.9 && v < 100) return `${v.toFixed(Math.min(8, 1 - Math.floor(Math.log10(100 - v))))}%`;
    if (v >= 10) return `${v.toFixed(1)}%`;
    if (v >= 1) return `${v.toFixed(2)}%`;
    return `${v.toFixed(1 - Math.floor(Math.log10(v)))}%`;
  }

  /**
   * 지금 고른 조건에서의 당첨 확률.
   * 번호를 제외하거나 지정하면 '그 예측이 맞을 때'의 확률은 올라가지만, 예측이 틀리면 1등이 불가능해져서
   * 둘을 합친 확률은 그대로다. 이 사실이 숫자로 보이게 두 경우를 나눠서 보여 준다.
   */
  function oddsPanel(space, fixed, count, open) {
    const games = Math.min(count, space.total);
    const stats = (pairs, extraClass) => h("dl", { class: `odds-stats${extraClass ? " " + extraClass : ""}` },
      pairs.map(([k, v]) => h("div", null, h("dt", { text: k }), h("dd", { text: v }))));
    const restricted = space.total < TOTAL_COMBOS;
    const whole = `1 / ${nf.format(TOTAL_COMBOS)}`;
    let split = null;
    let basis = null; // 펼쳤을 때 보이는 계산 근거
    if (!space.total) {
      split = h("p", { class: "warn-text", text: "이 조건을 모두 지키는 조합이 없습니다. 조건을 줄여 주세요." });
    } else if (restricted) {
      const hit = space.total / TOTAL_COMBOS; // 예측(제외·지정)이 맞을 확률
      const bet = [
        fixed.length ? `지정한 번호 ${fixed.length}개가 ${fixed.length > 1 ? "모두 " : ""}당첨번호` : "",
        space.excluded.length ? `제외한 번호 ${space.excluded.length}개는 하나도 안 나옴` : "",
        space.runLimit <= 6 ? `연속 ${space.runLimit}자리 이상이 없음` : "",
        !space.oddAllowed ? ""
          : space.oddAllowed.length === 1 ? `홀수가 정확히 ${space.oddAllowed[0]}개(짝수 ${6 - space.oddAllowed[0]}개) 나옴`
            : `홀수가 ${space.oddAllowed.join("개나 ")}개 나옴`,
        space.balanced ? "균형 조합의 조건에 맞음" : "",
        space.pastHits ? `역대 당첨번호와 같은 조합(${nf.format(space.pastHits)}개)이 아님` : "",
      ].filter(Boolean).join(", ");
      split = [
        stats([
          ["조건이 맞을 확률", percentText(hit)],
          ["맞으면 1게임 1등", `1 / ${nf.format(space.total)}`],
        ], "split"),
        h("p", { text: `빗나가면(${percentText(1 - hit)}) 1등이 불가능해서, 합치면 1/${nf.format(TOTAL_COMBOS)} 그대로입니다.` }),
      ];
      basis = [
        h("p", { text: `지금 조건은 "${bet}"에 거는 것과 같습니다. 만들 수 있는 조합은 ${nf.format(space.total)}가지로 줄어듭니다.` }),
        h("p", { text: `${percentText(hit)} × 1/${nf.format(space.total)} + ${percentText(1 - hit)} × 0 = 1/${nf.format(TOTAL_COMBOS)}` }),
      ];
    }
    return [
      h("div", { class: "odds-head" },
        h("strong", { text: "당첨 확률" }),
        h("span", { class: "muted small", text: "어떤 번호를 고르든 같습니다" })),
      stats([
        ["1게임 1등", whole],
        games > 1 ? [`${games}게임 1등`, oneIn(games / TOTAL_COMBOS)] : null,
      ].filter(Boolean)),
      split,
      h("details", { open: Boolean(open) }, h("summary", { text: basis ? "계산 근거와 등수별 확률" : "등수별 확률" }),
        basis,
        table(["등수", "맞힌 번호", "1게임 확률"], RANK_ODDS.map(([rank, need, ways]) => [rank, need, oneIn(ways / TOTAL_COMBOS)])
          .concat([["5등 이상", "3개 이상", oneIn(sum(RANK_ODDS.map((r) => r[2])) / TOTAL_COMBOS)]])),
        h("p", { class: "muted", text: "번호를 제외하거나 지정해도 이 확률은 달라지지 않습니다." })),
    ];
  }

  function renderPick() {
    // 화면에 낼 전략. 웹앱이 만드는 법을 아는 것만 낸다.
    const known = DATA.strategies.filter((s) => strategyParts[s.name]);
    // 추천 전략이 앞에 오도록 뒤집는다. 무작위는 '뽑는 방식을 고르지 않은 상태'라서 칩을 따로 두지 않는다.
    const pickChoices = known.filter((s) => s.group === "pick" && s.name !== "random").reverse();
    const excludeChoices = known.filter((s) => s.group === "exclude");
    const runChoices = known.filter((s) => s.group === "run");
    const parityChoices = known.filter((s) => s.group === "parity");
    // 역대 당첨번호가 홀수 몇 개였는지 (인덱스 = 홀수 개수). 홀짝 칩 아래에 실제 비율로 보여 준다.
    const oddHistory = new Array(7).fill(0);
    for (const d of draws) oddHistory[oddCount(d.numbers)]++;
    // 역대 당첨번호 중 연속한 번호가 그 자릿수 이상 들어 있던 회차 수 (인덱스 = 자릿수)
    const runHistory = new Array(7).fill(0);
    for (const t of pastTickets) for (let run = longestRun(t); run >= 1; run--) runHistory[run]++;
    // 번호 제외: 그 번호대가 하나라도 나온 회차 수. 역대 당첨번호 제외는 앞선 회차와 같은 조합이 다시 나온 회차 수.
    const repeatedDraws = pastTickets.length - pastKeys.size;
    const excludeHistory = (s) => {
      const { range } = s.params || {};
      return range ? draws.filter((d) => d.numbers.some((n) => n >= range[0] && n <= range[1])).length : repeatedDraws;
    };
    /** 칩 바로 아래에 붙이는 작은 숫자: 역대 회차 중 그 칩에 해당하는 회차의 비율 */
    const shareText = (share) => (!share ? "0%" : share < 0.001 ? percentText(share) : `${(share * 100).toFixed(1)}%`);
    // 뽑는 방식은 '조건에 맞은 회차'가 없으므로, 역대 회차에 그 방식으로 뽑아 본 검증 결과에서
    // 5등 이상에 당첨된 게임의 비율을 보여 준다. 무작위의 이론값과 견줄 수 있게 묶음 제목에 함께 적는다.
    const bt = DATA.backtest;
    const pickHistory = (s) => {
      const result = bt.results.find((r) => r.name === s.name);
      return result ? { count: sum(result.ranks), total: bt.games, unit: "게임", scope: "역대 검증" } : null;
    };
    const randomShare = sum(bt.expectedRanks) / bt.games;
    const historyNote = (found) => {
      if (found === null) return null;
      const { count, total = draws.length, unit = "회", scope = "역대" } = typeof found === "number" ? { count: found } : found;
      return h("small", { title: `${scope} ${nf.format(total)}${unit} 중 ${nf.format(count)}${unit}`, text: shareText(count / total) });
    };
    const boxes = new Map();
    const description = h("p", { class: "strategy-desc" });
    // 좁은 화면에서는 숨기는 글자 (칩과 설명이 한 줄에 들어가게)
    const wideOnly = (text) => h("i", { class: "wide-only", text });
    // 칩에 쓰는 짧은 이름. 묶음 제목이 "제외"를 말해 주므로 범위나 자릿수만 적는다.
    const chipLabel = (s) => {
      const { range, run, odd } = s.params || {};
      if (range) return `${range[0]}~${range[1]}`;
      if (run) return `${run}자리`;
      if (odd !== undefined) return `${odd}:${6 - odd}`;
      // 화면이 좁아질수록 "역대 당첨번호" → "역대 당첨" → "역대"로 줄인다.
      if (s.name === "exclude_past") {
        return h("i", { class: "plain" }, "역대", h("i", { class: "mid-only", text: " 당첨" }), wideOnly("번호"));
      }
      // 뽑는 방식: 좁은 화면에서는 앞의 "최근 "과 뒤의 " 조합"/" 번호"를 숨겨 칩 네 개를 한 줄에 놓는다.
      const [, lead, core, tail] = /^(최근 )?(.+?)( 조합| 번호)?$/.exec(s.label);
      return h("i", { class: "plain" }, lead ? wideOnly(lead) : null, core, tail ? wideOnly(tail) : null);
    };
    const output = h("output");
    const odds = h("div", { class: "odds" });
    const fixedSummary = h("span");
    const fixedNote = h("p", { class: "small warn-text", style: "margin:8px 0 0" });
    const grid = numberGrid(pickState.fixed, 5, update);
    const clearFixed = h("button", { class: "btn", type: "button",
      onclick() {
        pickState.fixed.clear();
        update();
      } }, "지정 해제");
    const drawButton = h("button", { class: "btn primary", type: "button", onclick: draw }, "번호 뽑기");
    const spreadBox = h("input", { type: "checkbox", onchange() { pickState.spread = spreadBox.checked; } });
    spreadBox.checked = pickState.spread;

    const names = () => pickState.picks.concat(pickState.excludes, pickState.runs, pickState.parity);
    const fixedNumbers = () => [...pickState.fixed].sort((a, b) => a - b);

    /** 고른 조건을 화면에 반영한다. 뽑는 방식을 하나도 고르지 않은 상태는 '무작위'와 같다. */
    function update() {
      if (!pickState.picks.length) pickState.picks = ["random"];
      const chosen = names();
      const fixed = fixedNumbers();
      const space = pickSpace(chosen, fixed);
      for (const [name, box] of boxes) box.checked = chosen.includes(name);
      grid.refresh();
      output.textContent = `${pickState.count}게임`;
      // 뽑는 방식을 하나만(또는 안) 골랐을 때만 그 설명을 보여 준다.
      description.hidden = pickState.picks.length !== 1;
      // 괄호 안의 덧붙임은 넓은 화면에서만 보여 준다.
      const [, lead, aside] = /^(.*?)( \(.*\))?$/.exec(description.hidden ? "" : strategyInfo.get(pickState.picks[0]).description);
      mount(description, lead, aside ? wideOnly(aside) : null);
      fixedSummary.textContent = fixed.length ? fixed.join(", ") : "없음";
      fixedNote.textContent = space.overridden.length
        ? `${space.overridden.join(", ")}번은 제외 조건에 걸리지만, 지정한 번호라서 조합에 들어갑니다.`
        : "";
      clearFixed.disabled = !fixed.length;
      drawButton.disabled = !space.total;
      const details = odds.querySelector("details");
      mount(odds, oddsPanel(space, fixed, pickState.count, details && details.open)); // 펼쳐 둔 상태는 유지
    }

    function toggle(strategy, checked) {
      const { name } = strategy;
      const without = (list) => list.filter((x) => x !== name);
      if (strategy.group === "exclude") {
        pickState.excludes = checked ? pickState.excludes.concat(name) : without(pickState.excludes);
      } else if (strategy.group === "run") {
        pickState.runs = checked ? [name] : []; // 짧은 쪽이 긴 쪽을 포함하므로 하나만 고른다.
      } else if (strategy.group === "parity") {
        // 여러 개를 고르면 그중 어느 하나에 맞는 조합을 뽑는다.
        pickState.parity = checked ? pickState.parity.concat(name) : without(pickState.parity);
      } else {
        pickState.picks = checked ? without(pickState.picks).filter((x) => x !== "random").concat(name) : without(pickState.picks);
      }
      update();
    }

    function draw() {
      const chosen = names();
      const fixed = fixedNumbers();
      const tickets = generate(chosen, pickState.count, fixed, pickState.spread);
      const possible = pickSpace(chosen, fixed).total;
      Object.assign(pickState, {
        tickets, resultStrategy: strategyKey(chosen), resultFixed: fixed, resultSpread: pickState.spread,
        note: !tickets.length ? "조건에 맞는 조합이 없습니다. 조건을 줄여 주세요."
          : tickets.length >= pickState.count ? ""
          : possible <= tickets.length ? `조건에 맞는 조합이 ${tickets.length}개뿐입니다.`
          : `조건이 좁아 ${tickets.length}개만 찾았습니다. 다시 누르면 더 찾을 수도 있습니다.`,
      });
      renderPickResults();
    }

    // countOf를 주면 칩마다 아래에 역대 비율을 붙인다. (칩과 한 덩어리라서 줄이 바뀌어도 칩 밑에 붙어 있다)
    const chips = (choices, extraClass, countOf) => h("div", { class: `chips${extraClass ? " " + extraClass : ""}` }, choices.map((s) => {
      const box = h("input", { type: "checkbox", name: "strategy", value: s.name, "aria-label": s.label,
        onchange: () => toggle(s, box.checked) });
      boxes.set(s.name, box);
      return h("label", { class: `chip-radio${countOf ? " noted" : ""}`, title: s.description }, box,
        h("span", null, chipLabel(s), s.name === "unpopular" ? h("em", { class: "tag", text: "추천" }) : null),
        countOf ? historyNote(countOf(s)) : null);
    }));
    const setCount = (delta) => {
      pickState.count = Math.max(1, Math.min(10, pickState.count + delta));
      update();
    };

    mount($("#panel-pick"), h("div", { class: "card" },
        h("div", { class: "card-head" },
          h("h2", { text: `${nextRound}회 번호 뽑기` }),
          h("span", { class: "small muted", text: `${formatDate(nextDrawDate)} 추첨` })),
        h("fieldset", { class: "strategies" },
          h("legend", { class: "small muted" }, "뽑는 방식 (", wideOnly("여러 개 가능, 안 고르면 무작위 · "), "아래", wideOnly(" 숫자"), "는 ",
            wideOnly("역대 검증의 "), `5등 이상 당첨률, 무작위 ${shareText(randomShare)})`),
          chips(pickChoices, "one-row", pickHistory),
          description),
        h("fieldset", { class: "strategies" },
          h("legend", { class: "small muted" }, "번호 제외 (", wideOnly("여러 개 가능 · "),
            "아래", wideOnly(" 숫자"), "는 역대에 하나라도 나온 비율)"),
          chips(excludeChoices, "one-row", excludeHistory)),
        h("fieldset", { class: "strategies" },
          h("legend", { class: "small muted" }, "연속 ", wideOnly("번호 "), "제외 (", wideOnly("몇 자리 이상부터, 하나만 · "),
            "아래", wideOnly(" 숫자"), "는 역대에 그 이상 나온 비율)"),
          chips(runChoices, "even", (s) => runHistory[s.params.run])),
        h("fieldset", { class: "strategies" },
          h("legend", { class: "small muted" }, "홀짝 비율 (홀:짝, 여러 개 가능 · 아래", wideOnly(" 숫자"), "는 역대 비율)"),
          chips(parityChoices, "even seven", (s) => oddHistory[s.params.odd])),
        // 번호 지정(접어 둠)과 겹침 옵션은 한 줄에 둔다. 번호 지정을 펼치면 옵션은 그 아래로 내려간다.
        h("div", { class: "fixed-row" },
          h("details", { class: "fixed-box" },
            h("summary", null, "번호 지정: ", fixedSummary),
            h("p", { class: "small muted", text: "고른 번호는 모든 게임에 들어가고, 나머지 자리만 위 조건대로 뽑습니다. 5개까지 지정할 수 있습니다." }),
            grid.el,
            fixedNote,
            h("div", { class: "actions", style: "margin-top:10px" }, clearFixed)),
          h("div", { class: "chips spread-option" },
            h("label", { class: "chip-radio",
              title: "여러 게임을 뽑을 때 서로 다른 번호를 쓰게 합니다. 1등 확률은 같고, 한 게임이라도 당첨될 확률이 조금 오릅니다." },
              spreadBox, h("span", null, h("i", { class: "plain" }, "게임끼리 ", wideOnly("번호 "), "안 겹치게"))))),
        odds,
        h("div", { class: "actions" },
          h("div", { class: "stepper" },
            h("button", { type: "button", "aria-label": "게임 수 줄이기", onclick: () => setCount(-1) }, "−"),
            output,
            h("button", { type: "button", "aria-label": "게임 수 늘리기", onclick: () => setCount(1) }, "+")),
          drawButton)),
      h("div", { class: "card", id: "pick-results", hidden: true, "aria-live": "polite" }),
      h("div", { id: "wheel-box" }));
    update();
  }

  // ---- 휠링 -----------------------------------------------------------------
  // 번호를 여러 개 골라 두고, 그중 몇 개가 당첨번호이면 정해진 등수가 반드시 나오게 조합을 짠다.
  const WHEEL = "wheel"; // 휠링으로 만든 번호의 strategy 값
  const WHEEL_MIN = 7;
  const WHEEL_MAX = 12;
  const WHEEL_LIMIT = 100; // 판매점에서 한 번에 살 수 있는 한도(10만원)
  const MATCH_RANK = { 3: "5등", 4: "4등", 5: "3등", 6: "1등" };
  // [고른 번호 중 당첨번호 개수, 그때 보장할 일치 개수]
  const WHEEL_OPTIONS = [[3, 3], [4, 3], [4, 4], [5, 3], [5, 4], [5, 5], [6, 3], [6, 4], [6, 5], [6, 6]];
  const wheelState = { tickets: [], numbers: [], hit: 0, match: 0, note: "" };

  /** 0..n-1 중 size개를 고르는 모든 경우를 비트마스크로 돌려준다. */
  function subsetMasks(n, size) {
    const masks = [];
    (function walk(start, left, mask) {
      if (!left) {
        masks.push(mask);
        return;
      }
      for (let i = start; i <= n - left; i++) walk(i + 1, left - 1, mask | (1 << i));
    })(0, size, 0);
    return masks;
  }
  function bitCount(x) {
    let count = 0;
    for (; x; x &= x - 1) count++;
    return count;
  }

  /**
   * numbers 중 hit개가 당첨번호이면 match개 이상 맞는 조합이 반드시 하나는 있도록 조합을 고른다.
   * 아직 보장되지 않은 경우를 가장 많이 덮는 조합부터 하나씩 고르는 방식이라, 가능한 최소 게임 수보다 많을 수 있다.
   */
  function buildWheel(numbers, hit, match) {
    const candidates = subsetMasks(numbers.length, 6);
    const toTicket = (mask) => numbers.filter((_, i) => mask & (1 << i));
    if (hit === 6 && match === 6) return candidates.map(toTicket); // 모든 조합
    const cases = subsetMasks(numbers.length, hit); // 당첨번호가 될 수 있는 hit개 묶음
    const covers = candidates.map((c) => {
      const list = [];
      cases.forEach((t, j) => {
        if (bitCount(c & t) >= match) list.push(j);
      });
      return list;
    });
    const open = new Uint8Array(cases.length).fill(1);
    let left = cases.length;
    const chosen = [];
    while (left) {
      let best = 0;
      let bestGain = 0;
      covers.forEach((list, i) => {
        let gain = 0;
        for (const j of list) gain += open[j];
        if (gain > bestGain) {
          bestGain = gain;
          best = i;
        }
      });
      for (const j of covers[best]) {
        left -= open[j];
        open[j] = 0;
      }
      chosen.push(candidates[best]);
    }
    return chosen.map(toTicket);
  }

  /** 고른 n개 안에 당첨번호가 hit개 이상 들어올 확률 */
  function wheelHitChance(n, hit) {
    let ways = 0;
    for (let k = hit; k <= 6; k++) ways += comb(n, k) * comb(45 - n, 6 - k);
    return ways / comb(45, 6);
  }

  function renderWheelResults() {
    const box = $("#wheel-results");
    if (!box) return;
    const { tickets, numbers, hit, match, note } = wheelState;
    if (!tickets.length) {
      mount(box, note ? h("p", { class: "notice", text: note }) : null);
      return;
    }
    const allSaved = tickets.every((t) => store.has(nextRound, t));
    const onChange = () => {
      refreshTicketLists();
      renderSaved();
    };
    mount(box, h("div", { class: "list-head" },
        h("h3", { text: `휠링 ${tickets.length}게임 · ${nf.format(tickets.length * 1000)}원` }),
        h("button", {
          class: "btn", type: "button", disabled: allSaved,
          onclick() {
            for (const t of tickets) {
              if (!store.has(nextRound, t)) store.toggle(nextRound, t, WHEEL);
            }
            onChange();
          },
        }, allSaved ? "모두 저장됨" : "모두 저장")),
      h("p", { class: "sub", text: `${numbers.join(", ")} 중 ${hit}개 이상이 ${nextRound}회 당첨번호이면, ${MATCH_RANK[match]} 이상이 반드시 한 게임은 나옵니다.` }),
      tickets.map((t) => ticketRow(t, nextRound, WHEEL, onChange)),
      h("p", { class: "muted small", style: "margin:10px 0 0",
        text: "가장 적은 게임 수를 찾아 주는 계산은 아니어서, 같은 보장을 더 적은 게임으로 만들 수 있는 경우도 있습니다. 당첨 확률은 산 게임 수만큼만 늘어납니다." }));
  }

  function renderWheel() {
    const picked = new Set();
    const guarantee = h("select", { class: "field", id: "wheel-guarantee", onchange: update },
      WHEEL_OPTIONS.map(([hit, match]) => h("option", {
        value: `${hit}-${match}`, selected: hit === 4 && match === 3,
        text: `${hit}개 맞으면 ${MATCH_RANK[match]} 이상${hit === 6 && match === 6 ? " (모든 조합)" : ""}`,
      })));
    const status = h("p", { class: "small muted wheel-status" });
    const build = h("button", { class: "btn primary", type: "button", onclick: run }, "조합 짜기");
    const clear = h("button", { class: "btn", type: "button",
      onclick() {
        picked.clear();
        update();
      } }, "지우기");
    const grid = numberGrid(picked, WHEEL_MAX, update);
    const chosen = () => guarantee.value.split("-").map(Number);

    function update() {
      grid.refresh();
      const n = picked.size;
      if (n < WHEEL_MIN) {
        status.textContent = `번호를 ${WHEEL_MIN}~${WHEEL_MAX}개 골라 주세요. (지금 ${n}개)`;
      } else {
        const [hit] = chosen();
        const chance = wheelHitChance(n, hit);
        status.textContent = `${n}개 선택 · 이 중 ${hit}개 이상이 당첨번호일 확률 ${(chance * 100).toFixed(chance < 0.001 ? 4 : 2)}%`
          + ` (약 ${nf.format(Math.round(1 / chance))}회에 한 번)`;
      }
      build.disabled = n < WHEEL_MIN;
      clear.disabled = !n;
    }

    function run() {
      const numbers = [...picked].sort((a, b) => a - b);
      const [hit, match] = chosen();
      const tickets = buildWheel(numbers, hit, match);
      const tooMany = tickets.length > WHEEL_LIMIT;
      Object.assign(wheelState, {
        tickets: tooMany ? [] : tickets, numbers, hit, match,
        note: tooMany
          ? `이 조건에는 ${nf.format(tickets.length)}게임(${nf.format(tickets.length * 1000)}원)이 필요합니다. `
            + `판매점에서 한 번에 살 수 있는 한도(${WHEEL_LIMIT}게임, 10만원)를 넘으니, 번호를 줄이거나 보장 조건을 낮춰 주세요.`
          : "",
      });
      renderWheelResults();
    }

    mount($("#wheel-box"), h("details", { class: "card manual" },
      h("summary", { text: "휠링 (고른 번호 묶음으로 조합 짜기)" }),
      h("p", { class: "sub", text: "번호를 넉넉히 골라 두면, 그중 몇 개가 당첨번호일 때 정해진 등수가 반드시 한 게임은 나오도록 조합을 짭니다. 당첨 확률을 높이는 방법은 아니고, 고른 번호가 맞았을 때 놓치지 않게 해 주는 방법입니다." }),
      grid.el,
      h("div", { class: "manual-round wheel-guarantee" },
        h("label", { for: "wheel-guarantee", text: "보장" }), guarantee),
      status,
      h("div", { class: "actions" }, clear, build),
      h("div", { id: "wheel-results", "aria-live": "polite" })));
    update();
  }

  // ---- 내 번호 --------------------------------------------------------------
  const RANK_LABEL = ["낙첨", "1등", "2등", "3등", "4등", "5등"];

  const MANUAL = "manual"; // 직접 입력한 번호의 strategy 값

  /**
   * 번호 직접 입력 카드. 용지처럼 45개 번호 중 6개를 눌러 고른다.
   * 고르던 번호가 목록을 다시 그릴 때 사라지지 않도록, 저장 목록과 따로 한 번만 만든다.
   */
  function renderManual() {
    const week = 7 * 86400000;
    // 데이터 갱신이 늦어진 동안 산 번호도 넣을 수 있게, 오늘 살 수 있는 회차까지 받는다.
    const maxRound = nextRound + Math.max(0, Math.ceil((Date.now() - nextDrawDate.getTime() - 86400000) / week));
    const firstRound = draws[0].round;
    const picked = new Set();

    const roundInput = h("input", { class: "field", id: "manual-round", type: "number", inputmode: "numeric",
      min: firstRound, max: maxRound, value: nextRound, oninput: update });
    const roundNote = h("span", { class: "small" });
    const grid = numberGrid(picked, 6, () => {
      message.textContent = "";
      update();
    });
    const summary = h("div", { class: "manual-summary" });
    const message = h("p", { class: "manual-message small", role: "status" });
    const saveButton = h("button", { class: "btn primary", type: "button", onclick: save }, "저장");
    const clearButton = h("button", { class: "btn", type: "button",
      onclick() {
        picked.clear();
        message.textContent = "";
        update();
      } }, "지우기");

    /** 입력한 회차. 받을 수 없는 값이면 null */
    function readRound() {
      const text = roundInput.value.trim();
      const round = /^\d+$/.test(text) ? Number(text) : NaN;
      return round >= firstRound && round <= maxRound ? round : null;
    }

    function update() {
      const round = readRound();
      const draw = byRound.get(round);
      roundNote.className = `small ${round ? "muted" : "warn-text"}`;
      if (!round) roundNote.textContent = `${firstRound}회부터 ${maxRound}회까지 입력할 수 있습니다.`;
      else if (draw) {
        const drawn = parseDate(draw.date);
        roundNote.textContent = `${drawn.getFullYear()}년 ${formatDate(drawn)} 추첨 · 저장하면 바로 채점됩니다`;
      } else {
        roundNote.textContent = `${formatDate(new Date(nextDrawDate.getTime() + (round - nextRound) * week))} 추첨 예정`;
      }

      const full = picked.size === 6;
      grid.refresh();

      const numbers = [...picked].sort((a, b) => a - b);
      if (!numbers.length) {
        mount(summary, h("p", { class: "muted small", text: "번호 6개를 골라 주세요." }));
      } else {
        const shape = shapeOf(numbers);
        mount(summary, ballRow(numbers),
          h("p", { class: "muted small", text: full
            ? `합 ${sum(numbers)} · 홀짝 ${shape.parity} · 연속 ${shape.run}${shape.detail} · 겹침 지수 ${crowdIndex(numbers).toFixed(2)}`
            : `${numbers.length}개 선택 · ${6 - numbers.length}개 더 골라 주세요.` }));
      }
      clearButton.disabled = !numbers.length;
      saveButton.disabled = !full || !round;
    }

    function save() {
      const round = readRound();
      const numbers = [...picked].sort((a, b) => a - b);
      if (!round || numbers.length !== 6) return;
      const duplicate = store.has(round, numbers);
      message.classList.toggle("warn-text", duplicate);
      if (duplicate) {
        message.textContent = `${round}회에 이미 저장한 번호입니다.`;
        return;
      }
      store.toggle(round, numbers, MANUAL);
      picked.clear();
      message.textContent = `${round}회에 저장했습니다. 계속 입력할 수 있습니다.`;
      update();
      renderSaved();
      refreshTicketLists();
    }

    mount($("#manual-box"), h("details", { class: "card manual" },
      h("summary", { text: "번호 직접 입력" }),
      h("p", { class: "sub", text: "구매한 번호를 넣어 두면 추첨 결과가 반영될 때 자동으로 채점됩니다." }),
      h("div", { class: "manual-round" },
        h("label", { for: "manual-round", text: "회차" }), roundInput, roundNote),
      grid.el,
      summary,
      h("div", { class: "actions" }, clearButton, saveButton),
      message));
    update();
  }

  function savedTicketRow(item, draw) {
    const source = { [MANUAL]: "직접 입력", [WHEEL]: "휠링" }[item.strategy] || strategyLabel(item.strategy);
    let balls, resultText, isWin = false;
    if (draw) {
      const rank = rankOf(item.numbers, draw);
      const matched = item.numbers.filter((n) => draw.numbers.includes(n)).length;
      isWin = rank > 0;
      balls = h("div", { class: "balls" }, item.numbers.map((n) =>
        ball(n, draw.numbers.includes(n) || (rank === 2 && n === draw.bonus) ? "" : "miss")));
      resultText = isWin
        ? `${RANK_LABEL[rank]} · ${formatWon(draw.amounts[rank - 1])}`
        : `낙첨 (${matched}개 일치)`;
    } else {
      balls = ballRow(item.numbers);
      resultText = "추첨 대기";
    }
    const shape = shapeOf(item.numbers);
    return h("div", { class: "ticket" },
      balls,
      h("div", { class: "info" },
        h("span", { class: `result${isWin ? " win" : ""}`, text: resultText }),
        source ? ` · ${source}` : "",
        // 홀짝 비율과 연속 번호. 줄이 넘어가도 항목 가운데에서 끊기지 않게 묶는다.
        h("span", { class: "shape" },
          h("span", null, "홀짝 ", h("b", { text: shape.parity })),
          h("span", null, "연속 ", h("b", { text: shape.run }), shape.detail))),
      h("button", {
        class: "btn ghost", type: "button", "aria-label": "이 번호 삭제",
        onclick() {
          store.toggle(item.round, item.numbers);
          renderSaved();
          refreshTicketLists();
        },
      }, "삭제"));
  }

  function renderSaved() {
    const panel = $("#saved-list");
    if (!store.items.length) {
      mount(panel, h("div", { class: "card empty" },
        h("p", { text: "저장한 번호가 없습니다." }),
        h("p", { class: "small", text: "번호 뽑기에서 ☆ 저장을 누르거나 위에서 직접 입력하면 여기에 모이고, 추첨 결과가 반영되면 자동으로 채점됩니다." })));
      return;
    }
    const rounds = [...new Set(store.items.map((x) => x.round))].sort((a, b) => b - a);
    mount(panel, rounds.map((round) => {
        const draw = byRound.get(round);
        const items = store.items.filter((x) => x.round === round);
        return h("div", { class: "card" },
          h("div", { class: "list-head" },
            h("h2", { text: `${round}회` }),
            h("button", {
              class: "btn ghost", type: "button",
              onclick() {
                if (confirm(`${round}회에 저장한 번호 ${items.length}개를 모두 지울까요?`)) {
                  store.removeRound(round);
                  renderSaved();
                  refreshTicketLists();
                }
              },
            }, "이 회차 모두 삭제")),
          draw
            ? [h("p", { class: "sub", text: `${formatDate(parseDate(draw.date))} 추첨 · 당첨번호` }),
               // 맨 위 당첨번호 카드와 같이, 넓으면 공 옆에 좁으면 공 아래에 홀짝·연속을 붙인다.
               h("div", { class: "group-win latest-balls" }, ballRow(draw.numbers, draw.bonus),
                 h("p", { class: "latest-stats", title: "보너스 번호는 세지 않습니다" }, shapePills(draw.numbers)))]
            : h("p", { class: "sub", text: round === nextRound ? `${formatDate(nextDrawDate)} 추첨 예정` : "추첨 결과가 아직 반영되지 않았습니다" }),
          items.map((item) => savedTicketRow(item, draw)));
      }),
      h("p", { class: "muted small", text: {
        "off": "저장한 번호는 이 기기의 이 브라우저에만 보관됩니다. 다른 기기와는 공유되지 않습니다.",
        "signed-out": "저장한 번호는 지금 이 기기에만 보관됩니다. 위에서 로그인하면 다른 기기와 공유됩니다.",
        "signed-in": "저장한 번호는 로그인한 계정에 보관되어, 같은 계정으로 로그인한 모든 기기에서 보입니다.",
      }[store.syncState] }));
  }

  // ---- 통계 -----------------------------------------------------------------
  const RANGES = [
    { label: "전체", size: 0 },
    { label: "최근 500회", size: 500 },
    { label: "최근 100회", size: 100 },
    { label: "최근 50회", size: 50 },
  ];
  let statsRange = 0;

  function renderStats() {
    const list = statsRange ? draws.slice(-statsRange) : draws;
    const n = list.length;
    const counts = frequency(list);
    const expected = (n * 6) / 45;
    const maxCount = Math.max(...counts);
    const step = niceStep(maxCount * 1.1, 4);

    const frequencyChart = columnChart({
      ariaLabel: "번호별 출현 횟수 막대 차트. 좌우 화살표 키로 번호를 옮겨 값을 볼 수 있습니다.",
      items: ALL_NUMBERS.map((num) => ({
        label: String(num),
        value: counts[num],
        tipValue: `${counts[num]}회`,
        tipLabel: `${num}번 · 기대 대비 ${signed(((counts[num] - expected) / expected) * 100)}%`,
      })),
      min: 0,
      max: Math.ceil((maxCount * 1.1) / step) * step,
      step,
      tickFormat: (v) => nf.format(v),
      ref: { value: expected },
      showLabel: (label) => label === "1" || Number(label) % 5 === 0,
    });

    const gap = gaps(list);
    const longest = ALL_NUMBERS.slice().sort((a, b) => gap[b] - gap[a]).slice(0, 7);

    const oddDist = new Array(7).fill(0);
    for (const d of list) oddDist[oddCount(d.numbers)]++;
    const meterMax = Math.max(...oddDist.map((c) => c / n), ...[0, 1, 2, 3, 4, 5, 6].map(oddTheory)) * 1.1;

    const sums = list.map((d) => sum(d.numbers)).sort((a, b) => a - b);

    // 가장 긴 연속 길이별 회차 수(1 = 연속 없음)와, 무작위일 때의 이론값(814만 조합을 정확히 센 값).
    const runDist = new Array(7).fill(0);
    for (const d of list) runDist[longestRun(d.numbers)]++;
    const everyNumber = new Array(46).fill(true), noNumber = new Array(46).fill(false);
    const runUpTo = [0, 1, 2, 3, 4, 5, 6].map((k) => (k ? countCombos(everyNumber, noNumber, k, false) : 0));
    const runTheory = (k) => (runUpTo[k] - runUpTo[k - 1]) / runUpTo[6];
    const RUN_LENGTHS = [1, 2, 3, 4, 5, 6];
    const runLabel = (k) => (k === 1 ? "없음" : `${k}자리`);
    const runMax = Math.max(...RUN_LENGTHS.map((k) => Math.max(runDist[k] / n, runTheory(k)))) * 1.1;
    const runOrMore = (k) => sum(runDist.slice(k)); // k자리 이상 이어진 회차 수
    // 0.1%보다 작은 값(5자리 이론 0.02% 등)은 0.0%로 뭉개지지 않게 한 자리 더 보여 준다.
    const percent1 = (share) => `${(share * 100).toFixed(share > 0 && share < 0.001 ? 2 : 1)}%`;

    // 번호대별: 나온 번호(회차당 6개, 보너스 제외) 중 그 번호대의 비율과, 그 번호대가 하나라도 나온 회차 수.
    // 번호대는 번호 제외 전략과 같은 구간을 쓴다. 이론값은 번호대에 든 번호 개수로 정해진다.
    const bands = DATA.strategies.filter((s) => s.params && s.params.range).map((s) => {
      const [low, high] = s.params.range;
      const size = high - low + 1;
      const inBand = (num) => num >= low && num <= high;
      return {
        label: `${low}~${high}`,
        count: sum(counts.slice(low, high + 1)),
        theory: size / 45,
        seen: list.filter((d) => d.numbers.some(inBand)).length,
      };
    });
    const bandMax = Math.max(...bands.map((b) => Math.max(b.count / (n * 6), b.theory))) * 1.1;

    const chi = chiSquare(list);
    const verdict = chi.p >= 0.05
      ? "번호별 출현 횟수의 차이는 무작위 추첨에서 흔히 나오는 수준입니다. 많이 나온 번호가 앞으로도 더 잘 나온다는 근거는 데이터에 없습니다."
      : "편차가 우연치고는 다소 큽니다. 다만 범위를 바꿔 가며 보면 이런 값도 우연히 나올 수 있으니, 전략 검증 탭의 결과와 함께 판단하세요.";

    mount($("#panel-stats"), h("div", { class: "filters", role: "group", "aria-label": "분석 범위" },
        h("span", { class: "label", text: "범위" }),
        RANGES.map((range) => h("button", {
          class: "chip", type: "button", "aria-pressed": String(range.size === statsRange),
          onclick() {
            statsRange = range.size;
            renderStats();
          },
        }, range.label))),

      h("div", { class: "card" },
        h("h2", { text: "번호별 출현 횟수" }),
        h("p", { class: "sub", text: `${list[0].round}회 ~ ${list[n - 1].round}회, ${nf.format(n)}회차` }),
        h("div", { class: "legend" },
          h("span", null, h("i", { class: "mark-dash" }), `무작위일 때의 기대 횟수 ${expected.toFixed(1)}회`)),
        frequencyChart,
        tableDetails(["번호", "출현 횟수", "기대 대비"],
          ALL_NUMBERS.map((num) => [`${num}번`, `${counts[num]}회`, `${signed(((counts[num] - expected) / expected) * 100)}%`])),
        h("div", { class: "verdict" },
          h("strong", { text: "무작위와 얼마나 다른가 " }),
          h("span", { class: "muted", text: `(카이제곱 ${chi.stat.toFixed(1)}, p = ${chi.p.toFixed(3)})` }),
          h("p", { style: "margin:4px 0 0", text: verdict }))),

      h("div", { class: "card" },
        h("h2", { text: "오래 안 나온 번호" }),
        h("p", { class: "sub", text: "마지막으로 나온 뒤 지난 회차 수. 오래 안 나왔다고 곧 나올 확률이 높아지지는 않습니다." }),
        h("div", { class: "tiles" }, longest.map((num) =>
          h("div", { class: "tile", style: "display:flex;align-items:center;gap:10px" },
            ball(num, "small"),
            h("span", { class: "small", text: gap[num] >= n ? `${n}회 이상` : `${gap[num]}회 전` }))))),

      h("div", { class: "card" },
        h("h2", { text: "홀짝 구성" }),
        h("p", { class: "sub", text: "당첨번호 6개 중 홀수 개수별 비율" }),
        h("div", { class: "legend" },
          h("span", null, h("i", { style: "background:var(--series)" }), "실제 비율"),
          h("span", null, h("i", { class: "mark-line" }), "무작위일 때의 이론값")),
        h("div", { class: "meters" }, oddDist.map((count, k) => {
          const share = count / n;
          return h("div", { class: "meter", title: `실제 ${(share * 100).toFixed(1)}%, 이론 ${(oddTheory(k) * 100).toFixed(1)}%` },
            h("span", { text: `홀 ${k} : 짝 ${6 - k}` }),
            h("span", { class: "track" },
              h("span", { class: "fill", style: `width:${(share / meterMax) * 100}%` }),
              h("span", { class: "theory", style: `left:${(oddTheory(k) / meterMax) * 100}%` })),
            h("span", { class: "value", text: `${(share * 100).toFixed(1)}%` }));
        })),
        tableDetails(["홀수 개수", "회차 수", "실제", "이론"],
          oddDist.map((count, k) => [`${k}개`, `${count}회`, `${((count / n) * 100).toFixed(1)}%`, `${(oddTheory(k) * 100).toFixed(1)}%`]))),

      h("div", { class: "card" },
        h("h2", { text: "연속 번호" }),
        h("p", { class: "sub", text: "당첨번호 6개에서 가장 길게 이어진 번호의 자릿수별 비율 (보너스 제외)" }),
        h("div", { class: "legend" },
          h("span", null, h("i", { style: "background:var(--series)" }), "실제 비율"),
          h("span", null, h("i", { class: "mark-line" }), "무작위일 때의 이론값")),
        h("div", { class: "meters" }, RUN_LENGTHS.map((k) => {
          const share = runDist[k] / n;
          return h("div", { class: "meter", title: `실제 ${percent1(share)}, 이론 ${percent1(runTheory(k))}` },
            h("span", { text: runLabel(k) }),
            h("span", { class: "track" },
              h("span", { class: "fill", style: `width:${(share / runMax) * 100}%` }),
              h("span", { class: "theory", style: `left:${(runTheory(k) / runMax) * 100}%` })),
            h("span", { class: "value", text: percent1(share) }));
        })),
        h("p", { class: "muted small", style: "margin:10px 0 0",
          text: `연속 번호가 하나라도 있는 회차는 ${percent1(runOrMore(2) / n)}입니다 (이론 ${percent1(1 - runTheory(1))}).` }),
        // '그 이상'은 그 자릿수 이상 이어진 회차의 실제 비율 (번호 뽑기의 연속 제외 칩 아래 숫자와 같다).
        tableDetails(["연속 길이", "회차 수", "실제", "이론", "그 이상"],
          RUN_LENGTHS.map((k) => [runLabel(k), `${runDist[k]}회`, percent1(runDist[k] / n), percent1(runTheory(k)),
            k === 1 ? "–" : percent1(runOrMore(k) / n)]))),

      h("div", { class: "card" },
        h("h2", { text: "번호대별 비율" }),
        h("p", { class: "sub", text: "나온 당첨번호 가운데 각 번호대가 차지한 비율 (보너스 제외)" }),
        h("div", { class: "legend" },
          h("span", null, h("i", { style: "background:var(--series)" }), "실제 비율"),
          h("span", null, h("i", { class: "mark-line" }), "무작위일 때의 이론값")),
        h("div", { class: "meters" }, bands.map((band) => {
          const share = band.count / (n * 6);
          return h("div", { class: "meter", title: `실제 ${percent1(share)}, 이론 ${percent1(band.theory)}` },
            h("span", { text: band.label }),
            h("span", { class: "track" },
              h("span", { class: "fill", style: `width:${(share / bandMax) * 100}%` }),
              h("span", { class: "theory", style: `left:${(band.theory / bandMax) * 100}%` })),
            h("span", { class: "value", text: percent1(share) }));
        })),
        h("p", { class: "muted small", style: "margin:10px 0 0",
          text: "번호대마다 번호 개수가 달라(1~9는 9개, 40~45는 6개) 이론값도 다릅니다. 표의 '나온 회차'는 그 번호대가 하나라도 나온 회차의 비율입니다." }),
        // '나온 회차'는 번호 뽑기의 번호 제외 칩 아래 숫자와 같다.
        tableDetails(["번호대", "횟수", "실제", "이론", "나온 회차"],
          bands.map((band) => [band.label, `${nf.format(band.count)}회`, percent1(band.count / (n * 6)), percent1(band.theory),
            percent1(band.seen / n)]))),

      h("div", { class: "card" },
        h("h2", { text: "번호 합계" }),
        h("p", { class: "sub", text: "당첨번호 6개를 더한 값" }),
        h("div", { class: "tiles" },
          h("div", { class: "tile" }, h("div", { class: "k", text: "평균" }), h("div", { class: "v", text: (sum(sums) / n).toFixed(1) })),
          h("div", { class: "tile" }, h("div", { class: "k", text: "중앙값" }), h("div", { class: "v", text: percentile(sums, 0.5).toFixed(0) })),
          h("div", { class: "tile" }, h("div", { class: "k", text: "가운데 80% 구간" }),
            h("div", { class: "v", text: `${percentile(sums, 0.1).toFixed(0)}–${percentile(sums, 0.9).toFixed(0)}` })))));
  }

  // ---- 전략 검증 --------------------------------------------------------------
  function renderVerify() {
    const percent = ALL_NUMBERS.map((num) => (Math.exp(beta[num]) - 1) * 100);
    const maxAbs = Math.max(...percent.map(Math.abs));
    const step = niceStep(maxAbs * 1.1, 2);
    const limit = Math.ceil((maxAbs * 1.05) / step) * step;
    const ranked = ALL_NUMBERS.slice().sort((a, b) => beta[b] - beta[a]);

    const popularityChart = columnChart({
      ariaLabel: "번호별 인기도 막대 차트. 좌우 화살표 키로 번호를 옮겨 값을 볼 수 있습니다.",
      items: ALL_NUMBERS.map((num, i) => ({
        label: String(num),
        value: percent[i],
        cls: percent[i] >= 0 ? "pos" : "neg",
        tipValue: `${signed(percent[i])}%`,
        tipLabel: `${num}번 · ${percent[i] >= 0 ? "남들이 많이 고름" : "남들이 덜 고름"}`,
      })),
      min: -limit,
      max: limit,
      step,
      tickFormat: (v) => (v === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v)}%`),
      showLabel: (label) => label === "1" || Number(label) % 5 === 0,
      height: 240,
    });

    const validation = DATA.popularity.validation;
    const bt = DATA.backtest;
    // 전략 여러 개를 한꺼번에 비교하면 우연히 ±2를 넘는 것이 나오기 쉬우므로, 개수에 맞춰 기준을 올린다.
    // (본페로니 보정: 전체에서 하나라도 잘못 걸릴 확률을 5%로 맞춘다)
    let zLimit = 2;
    for (let low = 0, high = 10, i = 0; i < 50; i++) {
      zLimit = (low + high) / 2;
      if (erfc(zLimit / Math.SQRT2) > 0.05 / bt.results.length) low = zLimit;
      else high = zLimit;
    }
    const labelOf = (r) => (strategyInfo.get(r.name) || { label: r.name }).label;
    const beyond2 = bt.results.filter((r) => Math.abs(r.z) >= 2);
    const beyondLimit = bt.results.filter((r) => Math.abs(r.z) >= zLimit);
    const btHeaders = ["전략", "평균 일치", "z", "5등", "4등", "3등", "2등", "1등", "환수율"];
    const btRows = [[
      "무작위 이론값", bt.theoreticalMean.toFixed(3), "–",
      bt.expectedRanks[4].toFixed(0), bt.expectedRanks[3].toFixed(1), bt.expectedRanks[2].toFixed(2),
      bt.expectedRanks[1].toFixed(3), bt.expectedRanks[0].toFixed(4), "–",
    ]].concat(bt.results.map((r) => [
      (strategyInfo.get(r.name) || { label: r.name }).label, r.meanMatches.toFixed(3), signed(r.z, 2),
      r.ranks[4], r.ranks[3], r.ranks[2], r.ranks[1], r.ranks[0], `${(r.returnRate * 100).toFixed(1)}%`,
    ]));

    mount($("#panel-verify"), h("div", { class: "card" },
        h("h2", { text: "남들이 많이 고르는 번호" }),
        h("p", { class: "sub", text: `최근 ${DATA.popularity.roundsUsed}회차의 3등 당첨자 수로 추정. 그 번호가 당첨번호에 들어갔을 때 당첨자가 평균보다 얼마나 많았는지를 뜻합니다.` }),
        h("div", { class: "legend" },
          h("span", null, h("i", { style: "background:var(--diverge-pos)" }), "평균보다 많이 고름"),
          h("span", null, h("i", { style: "background:var(--diverge-neg)" }), "평균보다 덜 고름")),
        popularityChart,
        h("h3", { text: "많이 고르는 번호" }),
        h("div", { class: "balls" }, ranked.slice(0, 7).map((num) => ball(num, "small"))),
        h("h3", { text: "덜 고르는 번호" }),
        h("div", { class: "balls" }, ranked.slice(-7).reverse().map((num) => ball(num, "small"))),
        tableDetails(["번호", "평균 대비 당첨자 수"], ALL_NUMBERS.map((num, i) => [`${num}번`, `${signed(percent[i])}%`]))),

      validation ? h("div", { class: "card" },
        h("h2", { text: "이 추정은 실제로 맞았나" }),
        h("p", { class: "sub", text: `${validation.fromRound}회 ~ ${validation.toRound}회의 매 회차를 그 이전 데이터만으로 예측한 뒤, 실제 당첨자 수와 비교했습니다.` }),
        table(["당첨번호의 예측 인기도", "회차 수", "3등 당첨자", "1등 당첨자", "1등 1인당 당첨금"],
          validation.groups.map((g) => [
            g.label, `${g.rounds}회`, `기대의 ${g.thirdRatio.toFixed(2)}배`, `기대의 ${g.firstRatio.toFixed(2)}배`,
            g.firstPrize ? formatWon(g.firstPrize) : "–",
          ])),
        h("div", { class: "verdict" },
          h("strong", { text: `예측과 실제의 상관계수 ${validation.correlation.toFixed(2)}` }),
          h("p", { style: "margin:4px 0 0", text: "비인기 번호가 당첨번호였던 회차일수록 당첨자가 적고 1인당 당첨금이 컸습니다. 당첨 확률은 어느 구간이든 같고, 달라지는 것은 당첨됐을 때 받는 금액입니다." }))) : null,

      h("div", { class: "card" },
        h("h2", { text: "전략별 과거 성적" }),
        h("p", { class: "sub", text: `${bt.fromRound}회 ~ ${bt.toRound}회(${nf.format(bt.rounds)}회차) 동안 매 회차 ${bt.ticketsPerRound}게임씩, 전략마다 ${nf.format(bt.games)}게임을 샀다고 가정했습니다.` }),
        table(btHeaders, btRows, (i) => (i === 0 ? "theory" : null)),
        h("div", { class: "verdict" },
          h("strong", { text: beyondLimit.length
            ? `${beyondLimit.map(labelOf).join(", ")}의 차이는 우연으로 보기에는 큽니다`
            : "어떤 전략도 번호를 더 잘 맞히지 못했습니다" }),
          h("p", { style: "margin:4px 0 0", text: `평균 일치는 조합 하나가 맞힌 번호 개수의 평균으로, 무작위면 0.800입니다. 전략을 하나만 볼 때는 z가 ±2 안이면 우연히 나올 수 있는 차이로 보지만, ${bt.results.length}개를 한꺼번에 비교하면 효과가 없어도 하나쯤은 ±2를 넘기 쉽습니다. 그래서 여기서는 기준을 ±${zLimit.toFixed(2)}로 올려서 봅니다.` }),
          beyondLimit.length
            ? h("p", { style: "margin:4px 0 0", text: "다만 이것은 과거에 그 번호들이 평균보다 많이 또는 적게 나왔다는 기록입니다. 추첨은 매번 독립이라, 다음 회차에도 그럴 것이라는 근거는 되지 않습니다." })
            : beyond2.length
              ? h("p", { style: "margin:4px 0 0", text: `${beyond2.map(labelOf).join(", ")} 전략은 ±2를 넘었지만 올린 기준 안에 있어, 우연히 나올 수 있는 차이입니다.` })
              : null,
          h("p", { style: "margin:4px 0 0", text: "환수율은 1~3등이 한 번이라도 걸리면 크게 튀므로 전략을 비교하는 데는 맞지 않습니다. 1~3등이 없으면 4·5등 몫인 18% 안팎이 정상입니다." }))));
  }

  // ---- 탭 -------------------------------------------------------------------
  function setupTabs() {
    const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];
    const select = (tab) => {
      for (const t of tabs) {
        const selected = t === tab;
        t.setAttribute("aria-selected", String(selected));
        t.tabIndex = selected ? 0 : -1;
        $(`#${t.getAttribute("aria-controls")}`).hidden = !selected;
      }
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => select(tab));
      tab.addEventListener("keydown", (event) => {
        const delta = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!delta) return;
        const next = tabs[(i + delta + tabs.length) % tabs.length];
        select(next);
        next.focus();
      });
    });
    select(tabs[0]);
  }

  renderHeader();
  renderPick();
  renderWheel();
  renderManual();
  renderSaved();
  renderStats();
  renderVerify();
  setupTabs();
})();
