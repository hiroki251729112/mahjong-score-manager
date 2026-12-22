import type { LiveRoundRecord, LiveResultPayload } from "./live-results";
import { availableAbortiveDraws } from "./live-mahjong";
import type { WinBreakdown, WinEvent } from "./live-mahjong";

export type PlayerGame = {
  gameId: number;
  playerCount: number;
  date: string;
  rank: number;
  rawScore: number | null;
  score: number;
};

export type RoundSample = {
  dealer: boolean;
  riichi: boolean;
  called: boolean;
  won: boolean;
  tsumo: boolean;
  dealtIn: boolean;
  drawn: boolean;
  exhaustiveDraw: boolean;
  tenpai: boolean;
  winPoints: number | null;
  lossPoints: number | null;
};

export type GameLiveSample = {
  rounds: RoundSample[];
  actualFinalPoints: number | null;
  maxDealerRepeats: number | null;
};

const validPoints = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const handPoints = (score: WinBreakdown | undefined) =>
  validPoints(score?.handPoints) && score.handPoints > 0 ? score.handPoints : null;
const rate = (count: number, total: number): number | null => total ? count / total : null;
const mean = (values: number[]): number | null => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

// Convert an immutable, completed-hand log into one member's statistical
// samples. Do not treat a missing/invalid log as a round with zero actions.
export function summarizeLiveGame(raw: unknown, memberId: number, playerCount: number): GameLiveSample | null {
  if (!raw || typeof raw !== "object") return null;
  const payload = raw as LiveResultPayload;
  if (payload.version !== 1 || !Array.isArray(payload.draft?.order) ||
      payload.draft.order.length !== playerCount ||
      !payload.draft.order.includes(memberId) || !Array.isArray(payload.rounds)) return null;
  const order = payload.draft.order;
  const samples: RoundSample[] = [];
  let previous: LiveRoundRecord | null = null;
  let dealerRepeats = 0;
  let maxDealerRepeats = 0;
  for (const [index, round] of payload.rounds.entries()) {
    if (!round || !round.result || !round.result.event ||
        !order.includes(round.dealerId) || !Array.isArray(round.riichi) || !Array.isArray(round.called) ||
        !round.riichi.every(id => order.includes(id)) || !round.called.every(id => order.includes(id)) ||
        round.riichi.some(id => round.called.includes(id)) || typeof round.label !== "string") return null;
    const event = round.result.event;
    // A chombo is not a completed playing hand for statistics. If it
    // advances the dealer, however, the current streak must be reset.
    if (event.type === "chombo") {
      if (event.advanceDealer) { dealerRepeats = 0; previous = null; }
      continue;
    }
    let wins: { win: WinEvent; score: WinBreakdown | undefined }[] = [];
    if (event.type === "win") wins = [{ win: event, score: round.result.win }];
    else if (event.type === "multiWin") {
      if (!Array.isArray(event.wins) || event.wins.length < 2) return null;
      wins = event.wins.map((win, i) => ({ win, score: round.result.wins?.[i] }));
    } else if (event.type === "draw") {
      if (!Array.isArray(event.tenpai) || !event.tenpai.every(id => order.includes(id))) return null;
    } else if (event.type === "abortiveDraw") {
      if (!availableAbortiveDraws(playerCount).includes(event.reason)) return null;
    } else return null;

    if (wins.some(({ win }) => !win || !order.includes(win.winner) ||
      (win.method !== "ron" && win.method !== "tsumo") ||
      (win.method === "ron" && (!order.includes(win.loser!) || win.loser === win.winner)) ||
      (win.method === "tsumo" && win.loser !== null)) ||
      new Set(wins.map(w => w.win.winner)).size !== wins.length) return null;

    const winner = wins.find(w => w.win.winner === memberId);
    const losses = wins.filter(w => w.win.method === "ron" && w.win.loser === memberId);
    const pointLosses = losses.map(w => handPoints(w.score));
    const lossPoints = losses.length && pointLosses.every((n): n is number => n !== null)
      ? pointLosses.reduce((sum, n) => sum + (n ?? 0), 0) : null;
    samples.push({
      dealer: round.dealerId === memberId,
      riichi: round.riichi.includes(memberId),
      called: round.called.includes(memberId),
      won: !!winner,
      tsumo: winner?.win.method === "tsumo",
      dealtIn: losses.length > 0,
      drawn: event.type === "draw" || event.type === "abortiveDraw",
      exhaustiveDraw: event.type === "draw",
      tenpai: event.type === "draw" && event.tenpai.includes(memberId),
      winPoints: handPoints(winner?.score),
      lossPoints,
    });

    // Count each completed hand that actually awards a dealer continuation.
    // The first continuation is 1, not 0; a child win (or a dealer change)
    // resets it. A terminal auto-finish never awards another continuation.
    const retained = event.type === "abortiveDraw" ||
      (event.type === "draw" && (event.retainDealer ?? event.tenpai.includes(round.dealerId))) ||
      wins.some(({win}) => win.winner === round.dealerId);
    const autoFinished = index === payload.rounds.length - 1 &&
      (payload.finishMode === "automatic" || !!payload.endReason);
    if (round.dealerId !== memberId ||
        previous?.dealerId !== round.dealerId || previous?.label !== round.label) dealerRepeats = 0;
    if (round.dealerId === memberId && retained && !autoFinished) {
      dealerRepeats++;
      maxDealerRepeats = Math.max(maxDealerRepeats, dealerRepeats);
    } else dealerRepeats = 0;
    previous = round;
  }

  const points = payload.finalPoints?.[memberId];
  return {
    rounds: samples,
    actualFinalPoints: validPoints(points) ? points : null,
    maxDealerRepeats: samples.length ? maxDealerRepeats : null,
  };
}

export function summarizeRounds(rounds: RoundSample[]) {
  const won = rounds.filter(r => r.won);
  const dealt = rounds.filter(r => r.dealtIn);
  const riichi = rounds.filter(r => r.riichi);
  const called = rounds.filter(r => r.called);
  const draws = rounds.filter(r => r.exhaustiveDraw);
  const winPoints = won.flatMap(r => r.winPoints === null ? [] : [r.winPoints]);
  const lossPoints = dealt.flatMap(r => r.lossPoints === null ? [] : [r.lossPoints]);
  return {
    roundCount: rounds.length,
    winCount: won.length,
    dealInCount: dealt.length,
    winRate: rate(won.length, rounds.length),
    dealInRate: rate(dealt.length, rounds.length),
    riichiRate: rate(riichi.length, rounds.length),
    callRate: rate(called.length, rounds.length),
    tsumoRate: rate(won.filter(r => r.tsumo).length, won.length),
    tenpaiRate: rate(draws.filter(r => r.tenpai).length, draws.length),
    averageWin: mean(winPoints),
    averageLoss: mean(lossPoints),
    winPointCount: winPoints.length,
    lossPointCount: lossPoints.length,
    riichiWinRate: rate(riichi.filter(r => r.won).length, riichi.length),
    riichiDealInRate: rate(riichi.filter(r => r.dealtIn).length, riichi.length),
    callWinRate: rate(called.filter(r => r.won).length, called.length),
    callDealInRate: rate(called.filter(r => r.dealtIn).length, called.length),
    winTypes: [
      won.filter(r => r.riichi).length,
      won.filter(r => !r.riichi && r.called).length,
      won.filter(r => !r.riichi && !r.called).length,
    ],
  };
}

export type DeclarationSummary = {
  count: number;
  frequency: number | null;
  winRate: number | null;
  dealInRate: number | null;
  averageWin: number | null;
  // One mutually exclusive outcome for each completed declared hand:
  // own win, deal-in (including multiple ron), other player's win, draw.
  outcomeCounts: [number, number, number, number];
};

export function summarizeDeclarations(rounds: RoundSample[]): {
  riichi: DeclarationSummary;
  call: DeclarationSummary;
} {
  const summarize = (group: RoundSample[]): DeclarationSummary => {
    const outcomeCounts: DeclarationSummary["outcomeCounts"] = [0, 0, 0, 0];
    const winPoints: number[] = [];
    for (const round of group) {
      if (round.won) {
        outcomeCounts[0]++;
        if (validPoints(round.winPoints)) winPoints.push(round.winPoints);
      } else if (round.dealtIn) {
        outcomeCounts[1]++;
      } else if (round.drawn) {
        outcomeCounts[3]++;
      } else {
        outcomeCounts[2]++;
      }
    }
    return {
      count: group.length,
      frequency: rate(group.length, rounds.length),
      winRate: rate(outcomeCounts[0], group.length),
      dealInRate: rate(outcomeCounts[1], group.length),
      averageWin: mean(winPoints),
      outcomeCounts,
    };
  };
  return {
    riichi: summarize(rounds.filter(r => r.riichi)),
    call: summarize(rounds.filter(r => r.called)),
  };
}

export function summarizeGames(games: PlayerGame[], live: ReadonlyMap<number, GameLiveSample>, playerCount: number) {
  const counts = Array.from({length: playerCount}, (_, i) => games.filter(g => g.rank === i + 1).length);
  const observedBusts = games.flatMap(g => {
    const actual = live.get(g.gameId)?.actualFinalPoints;
    if (actual !== null && actual !== undefined) return [actual < 0];
    // In box-below-off manual records, 0 can represent a negative score.
    // Only nonzero manually entered raw scores identify bust status reliably.
    return validPoints(g.rawScore) && g.rawScore !== 0 ? [g.rawScore < 0] : [];
  });
  const repeats = games.flatMap(g => {
    const n = live.get(g.gameId)?.maxDealerRepeats;
    return n === null || n === undefined ? [] : [n];
  });
  let longestTop = 0, streak = 0;
  for (const game of games) {
    streak = game.rank === 1 ? streak + 1 : 0;
    longestTop = Math.max(longestTop, streak);
  }
  return {
    gameCount: games.length,
    counts,
    averageRank: mean(games.map(g => g.rank)),
    lastAvoidance: rate(games.length - counts[playerCount - 1], games.length),
    totalScore: games.reduce((sum, g) => sum + g.score, 0),
    longestTop,
    bustRate: rate(observedBusts.filter(Boolean).length, observedBusts.length),
    bustKnownCount: observedBusts.length,
    maxDealerRepeats: repeats.length ? Math.max(...repeats) : null,
    liveGameCount: games.filter(g => (live.get(g.gameId)?.rounds.length ?? 0) > 0).length,
  };
}

export const STYLE_WINDOW = 50;

export function memberStyle(games: PlayerGame[], live: ReadonlyMap<number, GameLiveSample>, playerCount: number) {
  const samples = games.flatMap(g => live.get(g.gameId)?.rounds ?? []).slice(-STYLE_WINDOW);
  const hand = summarizeRounds(samples);
  const recent = summarizeGames(games.slice(-STYLE_WINDOW), live, playerCount);
  const clamp = (value: number | null, scale: (n: number) => number) =>
    value === null ? null : Math.round(Math.max(0, Math.min(100, scale(value))));
  return {
    roundCount: samples.length,
    gameCount: recent.gameCount,
    axes: [
      { label: "攻", name: "攻撃", value: clamp(hand.averageWin, n => n / 10000 * 100), actual: hand.averageWin, color: "#fb7185" },
      { label: "安", name: "安定性", value: clamp(recent.lastAvoidance, n => n * 100), actual: recent.lastAvoidance, color: "#e5c27a" },
      { label: "防", name: "守備", value: clamp(hand.dealInRate, n => (1 - n / 0.30) * 100), actual: hand.dealInRate, color: "#75d19a" },
      { label: "速", name: "速攻", value: clamp(hand.winRate, n => n / 0.40 * 100), actual: hand.winRate, color: "#38bdf8" },
    ],
  };
}
