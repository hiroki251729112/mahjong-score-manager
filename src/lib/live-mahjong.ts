export const WINDS = ["東", "南", "西", "北"] as const;
export const FU_VALUES = [20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110] as const;

export type Transfer = { from: number; to: number; amount: number };
export type WinEvent = {
  type: "win";
  winner: number;
  method: "ron" | "tsumo";
  loser: number | null;
  han: number;
  fu: number;
  yakuman: number;
};
export const ABORTIVE_DRAW_LABELS = {
  nineTerminals: "九種九牌",
  fourWinds: "四風連打",
  fourKans: "四槓散了",
  fourRiichi: "四家立直",
} as const;
export type AbortiveDrawReason = keyof typeof ABORTIVE_DRAW_LABELS;

export function availableAbortiveDraws(count: number): AbortiveDrawReason[] {
  return count === 4 ? ["nineTerminals", "fourWinds", "fourKans", "fourRiichi"] : ["nineTerminals", "fourKans"];
}

export type LiveEvent =
  | (Transfer & { type: "transfer" })
  | { type: "riichi" | "riichiCancel" | "call" | "callCancel"; memberId: number }
  | WinEvent
  | { type: "multiWin"; wins: WinEvent[] }
  | { type: "draw"; tenpai: number[]; retainDealer?: boolean }
  | { type: "abortiveDraw"; reason: AbortiveDrawReason }
  | { type: "chombo"; memberId: number; payments: Payment[]; advanceDealer: boolean };

export type LiveRules = {
  kiriage: boolean;
  countedYakuman: boolean;
  honbaRon: number;
  honbaTsumo: number;
  notenTotal: number;
  tobi?: boolean;
  endTarget?: number;
  endTargetMode?: "return" | "fixed";
  // Missing for older drafts: they used west as the final wind.
  northEntry?: boolean;
  abortiveDraws?: AbortiveDrawReason[];
};

export type LiveDraft = {
  version: 2;
  startPoint: number;
  order: number[];
  rules: LiveRules;
  history: LiveEvent[];
  redoHistory: LiveEvent[];
};

export type Payment = { memberId: number; amount: number };
export type WinBreakdown = {
  payments: Payment[];
  title: string;
  handPoints: number;
  honbaPoints: number;
  depositPoints: number;
  total: number;
};

export type EventRecord = {
  event: LiveEvent;
  roundLabel: string;
  honba: number;
  deltas: Record<number, number>;
  depositChange: number;
  dealerId: number;
  riichiBefore: number[];
  calledBefore: number[];
  win?: WinBreakdown;
  wins?: WinBreakdown[];
};
export type LiveEndReason = "tobi" | "allLastDealerTop" | "allLast" | "westTarget" | "westLast" | "northTarget" | "northLast";

export const END_REASON_LABELS: Record<LiveEndReason, string> = {
  tobi: "飛び終了",
  allLastDealerTop: "オーラスの親が基準点以上のトップ",
  allLast: "オーラス終了",
  westTarget: "西入で終了基準点に到達",
  westLast: "西の最終局終了",
  northTarget: "北入で終了基準点に到達",
  northLast: "北の最終局終了",
};

export type LiveState = {
  endReason: LiveEndReason | null;
  points: Record<number, number>;
  roundIndex: number;
  dealerId: number;
  honba: number;
  deposits: number;
  riichi: number[];
  called: number[];
  records: EventRecord[];
};

export function defaultRules(count: number): LiveRules {
  return { kiriage: true, countedYakuman: false, honbaRon: 300, honbaTsumo: 100, notenTotal: count === 3 ? 2000 : 3000 };
}

export const END_TARGET_OPTIONS = Array.from({ length: 9 }, (_, i) => 20000 + i * 5000);

// New games use match-wide rules. Historical drafts lacking endTarget retain
// their original replay behavior; enabling automatic end must not rewrite them.
export function matchRules(count: number, returnPoint: number, raw?: unknown): LiveRules {
  const defaults = defaultRules(count);
  const row = raw && typeof raw === "object" ? raw as Partial<LiveRules> : {};
  if (!Number.isSafeInteger(returnPoint) || returnPoint <= 0 || returnPoint > 1000000) {
    throw new Error("返し点は1〜1,000,000点の整数で設定してください。");
  }
  const fixedTarget = row.endTargetMode === "fixed" && END_TARGET_OPTIONS.includes(row.endTarget ?? -1);
  const validHonba = count === 3 && ["300:100", "200:100", "1000:500", "1000:1000"].includes(`${row.honbaRon}:${row.honbaTsumo}`);
  return {
    kiriage: typeof row.kiriage === "boolean" ? row.kiriage : defaults.kiriage,
    countedYakuman: typeof row.countedYakuman === "boolean" ? row.countedYakuman : defaults.countedYakuman,
    honbaRon: validHonba ? row.honbaRon! : defaults.honbaRon,
    honbaTsumo: validHonba ? row.honbaTsumo! : defaults.honbaTsumo,
    notenTotal: count === 3 && [2000, 3000, 4000].includes(row.notenTotal ?? -1) ? row.notenTotal! : defaults.notenTotal,
    tobi: row.tobi === true,
    endTarget: fixedTarget ? row.endTarget! : returnPoint,
    endTargetMode: fixedTarget ? "fixed" : "return",
    northEntry: true,
    abortiveDraws: availableAbortiveDraws(count).filter(reason => Array.isArray(row.abortiveDraws) && row.abortiveDraws.includes(reason)),
  };
}

export function createDraft(order: number[], startPoint: number, rules = defaultRules(order.length)): LiveDraft {
  if (![3, 4].includes(order.length) || new Set(order).size !== order.length ||
      !order.every(Number.isSafeInteger) || !Number.isSafeInteger(startPoint) ||
      startPoint <= 0 || startPoint > 1000000) {
    throw new Error("座席または持ち点の設定が正しくありません");
  }
  if (typeof rules.kiriage !== "boolean" || typeof rules.countedYakuman !== "boolean" ||
      ![rules.honbaRon, rules.honbaTsumo, rules.notenTotal].every(
        (v) => Number.isSafeInteger(v) && v >= 0 && v <= 10000 && v % 100 === 0
      ) ||
      rules.notenTotal % (order.length === 4 ? 600 : 200) !== 0 ||
      (rules.tobi !== undefined && typeof rules.tobi !== "boolean") ||
      (rules.endTargetMode !== undefined && rules.endTargetMode !== "return" && rules.endTargetMode !== "fixed") ||
      (rules.northEntry !== undefined && typeof rules.northEntry !== "boolean") ||
      (rules.abortiveDraws !== undefined && (!Array.isArray(rules.abortiveDraws) ||
        new Set(rules.abortiveDraws).size !== rules.abortiveDraws.length ||
        !rules.abortiveDraws.every(reason => availableAbortiveDraws(order.length).includes(reason)))) ||
      (rules.endTarget !== undefined && (!Number.isSafeInteger(rules.endTarget) || rules.endTarget <= 0 || rules.endTarget > 1000000))) {
    throw new Error("対局ルールが正しくありません");
  }
  return { version: 2, startPoint, order: [...order], rules: { ...rules }, history: [], redoHistory: [] };
}

export function roundLabel(roundIndex: number, count: number) {
  const wind = WINDS[Math.floor(roundIndex / count)];
  return wind ? `${wind}${roundIndex % count + 1}局` : `第${roundIndex + 1}局`;
}

export function seatWind(draft: LiveDraft, state: LiveState, memberId: number) {
  const index = draft.order.indexOf(memberId);
  const dealer = draft.order.indexOf(state.dealerId);
  return WINDS[(index - dealer + draft.order.length) % draft.order.length];
}

export function isValidTransfer(t: Transfer, order: number[]) {
  return order.includes(t.from) && order.includes(t.to) && t.from !== t.to &&
    Number.isSafeInteger(t.amount) && t.amount > 0 && t.amount <= 1000000 && t.amount % 100 === 0;
}

export function validFuValues(han: number, method: "ron" | "tsumo"): number[] {
  if (han >= 5) return [0];
  return FU_VALUES.filter((fu) =>
    (fu !== 20 || (method === "tsumo" && han >= 2)) &&
    (fu !== 25 || han >= (method === "tsumo" ? 3 : 2))
  );
}

export function basicPoints(han: number, fu: number, yakuman: number, method: "ron" | "tsumo", kiriage: boolean, countedYakuman: boolean) {
  if (!Number.isSafeInteger(yakuman) || yakuman < 0 || yakuman > 6) throw new Error("役満の数が不正です");
  if (yakuman > 0) return { base: 8000 * yakuman, title: yakuman === 1 ? "役満" : `${yakuman}倍役満` };
  if (!Number.isSafeInteger(han) || han < 1 || han > 13) throw new Error("翻数を選択してください");
  if (!validFuValues(han, method).includes(fu)) throw new Error("符数を選択してください");
  if (han >= 13 && countedYakuman) return { base: 8000, title: "数え役満" };
  if (han >= 11) return { base: 6000, title: "三倍満" };
  if (han >= 8) return { base: 4000, title: "倍満" };
  if (han >= 6) return { base: 3000, title: "跳満" };
  const base = fu * 2 ** (han + 2);
  if (han === 5 || base >= 2000 || (kiriage && base === 1920)) return { base: 2000, title: "満貫" };
  return { base, title: `${han}翻 ${fu}符` };
}

const ceil100 = (value: number) => Math.ceil(value / 100) * 100;

export function calculateWin(draft: LiveDraft, state: LiveState, event: WinEvent): WinBreakdown {
  const { winner, loser, method, han, fu, yakuman } = event;
  if (!draft.order.includes(winner) || !["ron", "tsumo"].includes(method)) {
    throw new Error("和了者と和了方法を選択してください");
  }
  if (method === "ron" && (loser === null || !draft.order.includes(loser) || loser === winner)) {
    throw new Error("和了者とは異なる放銃者を選択してください");
  }
  if (method === "tsumo" && loser !== null) throw new Error("ツモでは放銃者を指定できません");
  if (yakuman === 0 && state.called.includes(winner) && (fu === 20 || fu === 25)) {
    throw new Error("副露している場合、20符・25符の和了は選択できません");
  }
  const { base, title } = basicPoints(han, fu, yakuman, method, draft.rules.kiriage, draft.rules.countedYakuman);
  const parent = winner === state.dealerId;
  const payers = method === "ron" ? [loser!] : draft.order.filter((id) => id !== winner);
  const basePayments = payers.map((id) => ({
    memberId: id,
    amount: ceil100(base * (method === "ron" ? (parent ? 6 : 4) : (parent || id === state.dealerId ? 2 : 1))),
  }));
  const handPoints = basePayments.reduce((sum, p) => sum + p.amount, 0);
  const perPayer = state.honba * (method === "ron" ? draft.rules.honbaRon : draft.rules.honbaTsumo);
  const payments = basePayments.map((p) => ({ ...p, amount: p.amount + perPayer }));
  const honbaPoints = perPayer * payers.length;
  const depositPoints = state.deposits * 1000;
  return { payments, title, handPoints, honbaPoints, depositPoints, total: handPoints + honbaPoints + depositPoints };
}

// Custom multiple-ron rule: the discarder pays each winner (including honba).
// Unclaimed riichi sticks go to the first winner in turn order from the discarder.
export function calculateMultiWin(draft: LiveDraft, state: LiveState, wins: WinEvent[]): WinBreakdown[] {
  if (!Array.isArray(wins) || wins.length < 2 || wins.length >= draft.order.length ||
      wins.some((w) => !w || w.type !== "win" || w.method !== "ron" || w.loser !== wins[0].loser) ||
      new Set(wins.map((w) => w.winner)).size !== wins.length) {
    throw new Error("複数ロンでは放銃者を共通にし、異なる和了者を選択してください");
  }
  const loserIndex = draft.order.indexOf(wins[0].loser!);
  const distance = (id: number) => (draft.order.indexOf(id) - loserIndex + draft.order.length) % draft.order.length;
  const priority = [...wins].sort((a, b) => distance(a.winner) - distance(b.winner))[0].winner;
  return wins.map((win) => calculateWin(draft, { ...state, deposits: win.winner === priority ? state.deposits : 0 }, win));
}

export function getLiveState(draft: LiveDraft): LiveState {
  const state: LiveState = {
    points: Object.fromEntries(draft.order.map((id) => [id, draft.startPoint])),
    roundIndex: 0, dealerId: draft.order[0], honba: 0, deposits: 0,
    riichi: [], called: [], records: [], endReason: null,
  };
  const initialTotal = draft.order.length * draft.startPoint;
  const advance = (retainDealer: boolean, nextHonba: number) => {
    if (!retainDealer) state.roundIndex++;
    state.dealerId = draft.order[state.roundIndex % draft.order.length];
    state.honba = nextHonba;
    state.riichi = [];
    state.called = [];
  };
  for (const event of draft.history) {
    if (!event || typeof event !== "object") throw new Error("履歴が不正です");
    if (state.endReason) throw new Error("終了した対戦には新しい局を追加できません。");
    const oldRound = state.roundIndex;
    const before = { ...state.points };
    const oldDeposits = state.deposits;
    const record: EventRecord = {
      event, roundLabel: roundLabel(state.roundIndex, draft.order.length), honba: state.honba,
      deltas: {}, depositChange: 0,
      dealerId: state.dealerId, riichiBefore: [...state.riichi], calledBefore: [...state.called],
    };
    switch (event.type) {
      case "transfer":
        if (!isValidTransfer(event, draft.order)) throw new Error("異なる2人と100点単位の正の点数を入力してください");
        state.points[event.from] -= event.amount;
        state.points[event.to] += event.amount;
        break;
      case "riichi":
        if (!draft.order.includes(event.memberId) || state.riichi.includes(event.memberId) ||
            state.called.includes(event.memberId)) throw new Error("この局では立直できません");
        if (state.points[event.memberId] < 1000) throw new Error("立直には1000点以上の持ち点が必要です");
        state.points[event.memberId] -= 1000;
        state.deposits++;
        state.riichi.push(event.memberId);
        break;
      case "riichiCancel":
        if (!draft.order.includes(event.memberId) || !state.riichi.includes(event.memberId)) {
          throw new Error("この局で宣言した立直だけ取り消せます");
        }
        state.points[event.memberId] += 1000;
        state.deposits--;
        state.riichi = state.riichi.filter((id) => id !== event.memberId);
        break;
      case "call":
        if (!draft.order.includes(event.memberId) || state.riichi.includes(event.memberId) ||
            state.called.includes(event.memberId)) throw new Error("この局では副露を追加できません");
        state.called.push(event.memberId);
        break;
      case "callCancel":
        if (!draft.order.includes(event.memberId) || !state.called.includes(event.memberId)) {
          throw new Error("この局で記録した副露だけ取り消せます");
        }
        state.called = state.called.filter((id) => id !== event.memberId);
        break;
      case "win": {
        const result = calculateWin(draft, state, event);
        for (const payment of result.payments) state.points[payment.memberId] -= payment.amount;
        state.points[event.winner] += result.total;
        state.deposits = 0;
        record.win = result;
        const retain = event.winner === state.dealerId;
        advance(retain, retain ? state.honba + 1 : 0);
        break;
      }
      case "multiWin": {
        const results = calculateMultiWin(draft, state, event.wins);
        for (let i = 0; i < results.length; i++) {
          for (const payment of results[i].payments) state.points[payment.memberId] -= payment.amount;
          state.points[event.wins[i].winner] += results[i].total;
        }
        state.deposits = 0;
        record.wins = results;
        const retain = event.wins.some((w) => w.winner === state.dealerId);
        advance(retain, retain ? state.honba + 1 : 0);
        break;
      }
      case "draw": {
        if ((event.retainDealer !== undefined && typeof event.retainDealer !== "boolean") ||
            !Array.isArray(event.tenpai) || new Set(event.tenpai).size !== event.tenpai.length ||
            !event.tenpai.every((id) => draft.order.includes(id)) ||
            !state.riichi.every((id) => event.tenpai.includes(id))) {
          throw new Error("流局のテンパイ者を確認してください。立直者はテンパイ扱いです");
        }
        const noten = draft.order.filter((id) => !event.tenpai.includes(id));
        if (event.tenpai.length && noten.length) {
          for (const id of event.tenpai) state.points[id] += draft.rules.notenTotal / event.tenpai.length;
          for (const id of noten) state.points[id] -= draft.rules.notenTotal / noten.length;
        }
        advance(event.retainDealer ?? event.tenpai.includes(state.dealerId), state.honba + 1);
        break;
      }
      case "abortiveDraw": {
        if (!availableAbortiveDraws(draft.order.length).includes(event.reason) ||
            !draft.rules.abortiveDraws?.includes(event.reason)) {
          throw new Error("この途中流局は対戦ルールで有効になっていません。");
        }
        if (event.reason === "fourRiichi" && state.riichi.length !== 4) {
          throw new Error("四家立直には全員の立直を記録してください。");
        }
        // An abortive draw has no noten payment. Carry over all sticks,
        // retain this dealer and increase honba; the next hand starts fresh.
        advance(true, state.honba + 1);
        break;
      }
      case "chombo": {
        const recipients = draft.order.filter((id) => id !== event.memberId);
        if (!draft.order.includes(event.memberId) || typeof event.advanceDealer !== "boolean" ||
            !Array.isArray(event.payments) || event.payments.length !== recipients.length ||
            new Set(event.payments.map((p) => p.memberId)).size !== recipients.length ||
            !event.payments.every((p) => recipients.includes(p.memberId) &&
              Number.isSafeInteger(p.amount) && p.amount >= 0 && p.amount <= 1000000 && p.amount % 100 === 0)) {
          throw new Error("チョンボの支払額を確認してください（100点単位）");
        }
        for (const payment of event.payments) {
          state.points[event.memberId] -= payment.amount;
          state.points[payment.memberId] += payment.amount;
        }
        // Return only riichi sticks placed in this hand. Earlier deposits remain.
        for (const id of state.riichi) state.points[id] += 1000;
        state.deposits -= state.riichi.length;
        advance(!event.advanceDealer, event.advanceDealer ? state.honba + 1 : state.honba);
        break;
      }
      default: throw new Error("不明な記録です");
    }
    if (isRoundEndEvent(event) && draft.rules.endTarget !== undefined) {
      const target = draft.rules.endTarget;
      const count = draft.order.length;
      const highest = Math.max(...Object.values(state.points));
      const retained = oldRound === state.roundIndex;
      // A chombo that restarts the same hand is not an all-last completion.
      const completed = event.type !== "abortiveDraw" && (event.type !== "chombo" || event.advanceDealer);
      if (draft.rules.tobi && Object.values(state.points).some((p) => p < 0)) {
        state.endReason = "tobi";
      } else if (completed && oldRound === 2 * count - 1) {
        if (retained && state.points[record.dealerId] === highest && highest >= target) {
          state.endReason = "allLastDealerTop";
        } else if (!retained && highest >= target) {
          state.endReason = "allLast";
        }
      } else if (completed && oldRound >= 2 * count) {
        if (oldRound >= 3 * count && draft.rules.northEntry) {
          if (highest >= target) state.endReason = "northTarget";
          else if (!retained && oldRound >= 4 * count - 1) state.endReason = "northLast";
        } else {
          if (highest >= target) state.endReason = "westTarget";
          // Keep earlier saved results reproducible. Only new rules allow
          // west's final hand to advance to north.
          else if (!draft.rules.northEntry && !retained && oldRound >= 3 * count - 1) state.endReason = "westLast";
        }
      }
      if (state.endReason) {
        // Show the actual last hand on the table, not a phantom next hand.
        state.roundIndex = oldRound;
        state.dealerId = record.dealerId;
        state.honba = record.honba;
      }
    }
    const total = Object.values(state.points).reduce((sum, value) => sum + value, 0) + state.deposits * 1000;
    if (!Object.values(state.points).every(Number.isSafeInteger) || total !== initialTotal) {
      throw new Error("点数合計が一致しません");
    }
    record.deltas = Object.fromEntries(draft.order.map((id) => [id, state.points[id] - before[id]]));
    record.depositChange = (state.deposits - oldDeposits) * 1000;
    state.records.push(record);
  }
  return state;
}

export function isRoundEndEvent(event: LiveEvent | undefined): boolean {
  return event?.type === "win" || event?.type === "multiWin" ||
    event?.type === "draw" || event?.type === "abortiveDraw" || event?.type === "chombo";
}

// Include all point movements since the last hand ended, including the
// riichi sticks placed or cancelled during this hand. A repeated hand or
// chombo still constitutes a separate hand even if its round index is unchanged.
export function completedRoundDeltas(state: LiveState): Record<number, number> | null {
  const records = state.records;
  if (!records.length || !isRoundEndEvent(records[records.length - 1].event)) return null;
  const deltas: Record<number, number> = Object.fromEntries(Object.keys(state.points).map((id) => [Number(id), 0]));
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (i !== records.length - 1 && isRoundEndEvent(record.event)) break;
    for (const [id, amount] of Object.entries(record.deltas)) deltas[Number(id)] += amount;
  }
  return deltas;
}

export function getLivePoints(draft: LiveDraft): Record<number, number> { return getLiveState(draft).points; }

export function addEvent(draft: LiveDraft, event: LiveEvent): LiveDraft {
  const next = { ...draft, history: [...draft.history, event], redoHistory: [] };
  getLiveState(next);
  return next;
}

export function addTransfer(draft: LiveDraft, transfer: Transfer): LiveDraft {
  return addEvent(draft, { ...transfer, type: "transfer" });
}

export function undoTransfer(draft: LiveDraft): LiveDraft {
  if (!draft.history.length) return draft;
  return {
    ...draft,
    history: draft.history.slice(0, -1),
    redoHistory: [draft.history[draft.history.length - 1], ...(draft.redoHistory ?? [])],
  };
}

export function redoEvent(draft: LiveDraft): LiveDraft {
  const [event, ...remaining] = draft.redoHistory ?? [];
  if (!event) return draft;
  const next = { ...draft, history: [...draft.history, event], redoHistory: remaining };
  getLiveState(next);
  return next;
}

export function toggleRiichiEvent(state: LiveState, memberId: number): LiveEvent {
  return { type: state.riichi.includes(memberId) ? "riichiCancel" : "riichi", memberId };
}

export function toggleCallEvent(state: LiveState, memberId: number): LiveEvent {
  return { type: state.called.includes(memberId) ? "callCancel" : "call", memberId };
}

export function pointDifference(state: LiveState, memberId: number, referenceId: number): number {
  return state.points[memberId] - state.points[referenceId];
}

export function parseDraft(raw: string, memberIds: number[], startPoint: number): LiveDraft | null {
  try {
    const value = JSON.parse(raw);
    if (!value || ![1, 2].includes(value.version) || value.startPoint !== startPoint ||
        !Array.isArray(value.order) || !Array.isArray(value.history) ||
        value.order.length !== memberIds.length ||
        !memberIds.every((id) => value.order.includes(id))) return null;
    // Previously saved v2 games used counted yakuman unconditionally.
    // Preserve those rules so replaying their history cannot change points.
    const savedRules = value.version === 2
      ? value.rules && {
          ...value.rules,
          countedYakuman: value.rules.countedYakuman === undefined
            ? true
            : value.rules.countedYakuman,
        }
      : defaultRules(memberIds.length);
    if (!savedRules) return null;
    const draft = createDraft(value.order, startPoint, savedRules);
    if (value.version === 1) {
      if (!value.history.every((t: Transfer | null) => t && typeof t === "object" && isValidTransfer(t, draft.order))) return null;
      draft.history = value.history.map(({ from, to, amount }: Transfer) => ({ type: "transfer", from, to, amount }));
    } else {
      draft.history = value.history;
    }
    getLiveState(draft);
    // An invalid optional redo stack must not discard valid current results.
    if (value.version === 2 && Array.isArray(value.redoHistory) && value.redoHistory.length) {
      try {
        getLiveState({ ...draft, history: [...draft.history, ...value.redoHistory] });
        draft.redoHistory = value.redoHistory;
      } catch { /* keep the current draft, discard only invalid redo actions */ }
    }
    return draft;
  } catch {
    return null;
  }
}
