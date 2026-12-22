import { calculateGameScores } from "./game-score";
import type { ScoreSettings, Result } from "./game-score";
import { getLiveState, isRoundEndEvent, parseDraft } from "./live-mahjong";
import type { LiveDraft, EventRecord, LiveState, LiveEndReason } from "./live-mahjong";

export type FinalSettings = ScoreSettings & { start_point: number; player_count: number };
export type LiveRoundRecord = {
  number: number;
  label: string;
  honba: number;
  dealerId: number;
  startPoints: Record<number, number>;
  endPoints: Record<number, number>;
  startDeposits: number;
  endDeposits: number;
  riichi: number[];
  called: number[];
  result: EventRecord;
  events: EventRecord[];
};
export type FinishMode = "manual" | "automatic";
export type LiveResultPayload = {
  finishMode?: FinishMode;
  endReason?: LiveEndReason;
  unfinishedEvents?: EventRecord[];
  refundedRiichi?: number[];
  version: 1;
  settings: FinalSettings;
  draft: LiveDraft;
  rounds: LiveRoundRecord[];
  tablePoints: Record<number, number>;
  finalPoints: Record<number, number>;
  remainingDeposits: number;
  depositRecipient: number | null;
  results: Result[];
};
export type PendingLiveSave = { submissionId: string; payload: LiveResultPayload };

export function topMemberIds(points: Record<number, number>, order: number[]) {
  const highest = Math.max(...order.map((id) => points[id]));
  return order.filter((id) => points[id] === highest);
}

export function settlementBeforeDeposits(draft: LiveDraft, state: LiveState, mode?: FinishMode) {
  const points = { ...state.points };
  const refundedRiichi = mode === "manual" ? [...state.riichi] : [];
  for (const id of refundedRiichi) points[id] += 1000;
  return { points, refundedRiichi, deposits: state.deposits - refundedRiichi.length,
    leaders: topMemberIds(points, draft.order) };
}

export function createLiveResult(
  draft: LiveDraft, settings: FinalSettings, chips: Record<number, number>,
  depositRecipient: number | null,
  mode?: FinishMode,
): LiveResultPayload {
  if (mode !== undefined && mode !== "manual" && mode !== "automatic") throw new Error("終了方法が不正です。");
  if (mode !== "manual" && (draft.history.length === 0 || !isRoundEndEvent(draft.history[draft.history.length - 1]))) {
    throw new Error("最後の局を和了・流局・チョンボで終了してから保存してください。");
  }
  if (draft.order.length !== settings.player_count || draft.startPoint !== settings.start_point ||
      !Number.isSafeInteger(Number(settings.return_point)) || Number(settings.return_point) <= 0) {
    throw new Error("対戦設定が一致していません。");
  }
  const state = getLiveState(draft);
  if (mode === "automatic" && !state.endReason) throw new Error("自動終了条件を満たしていません。");
  const settlement = settlementBeforeDeposits(draft, state, mode);
  const finalPoints = { ...settlement.points };
  if (settlement.deposits > 0) {
    if (depositRecipient === null || !settlement.leaders.includes(depositRecipient)) {
      throw new Error("残った供託の受取人（トップ）を選択してください。");
    }
    finalPoints[depositRecipient] += settlement.deposits * 1000;
  } else {
    depositRecipient = null;
  }
  if (Object.values(finalPoints).reduce((sum, n) => sum + n, 0) !== draft.startPoint * draft.order.length) {
    throw new Error("合計点数が一致しません。");
  }
  const safeChips: Record<number, number> = {};
  for (const id of draft.order) {
    const chip = settings.tip === "なし" ? 0 : (chips[id] ?? 0);
    if (!Number.isSafeInteger(chip) || Math.abs(chip) > 1000000) throw new Error("チップの枚数を確認してください。");
    safeChips[id] = chip;
  }
  const rounds: LiveRoundRecord[] = [];
  let current = Object.fromEntries(draft.order.map((id) => [id, draft.startPoint]));
  let start = { ...current };
  let deposits = 0;
  let startDeposits = 0;
  let events: EventRecord[] = [];
  for (const record of state.records) {
    events.push(record);
    for (const id of draft.order) current[id] += record.deltas[id] ?? 0;
    deposits += record.depositChange / 1000;
    if (isRoundEndEvent(record.event)) {
      rounds.push({
        number: rounds.length + 1, label: record.roundLabel, honba: record.honba,
        dealerId: record.dealerId, startPoints: start, endPoints: { ...current },
        startDeposits, endDeposits: deposits,
        riichi: record.riichiBefore, called: record.calledBefore,
        result: record, events,
      });
      start = { ...current }; startDeposits = deposits; events = [];
    }
  }
  const results = calculateGameScores(settings, draft.order.map((id) => ({ memberId: id, rawScore: finalPoints[id] })), safeChips);
  if (!results.every((r) => Number.isFinite(r.finalScore) && Number.isFinite(r.umaPoint))) throw new Error("成績の計算ができませんでした。");
  return {
    version: 1, settings: { ...settings }, draft: { ...draft, redoHistory: [] },
    rounds, tablePoints: { ...state.points }, finalPoints,
    remainingDeposits: settlement.deposits, depositRecipient, results,
    ...(mode ? { finishMode: mode } : {}),
    ...(mode === "automatic" && state.endReason ? { endReason: state.endReason } : {}),
    ...(mode === "manual" ? { unfinishedEvents: events, refundedRiichi: settlement.refundedRiichi } : {}),
  };
}

// Rebuild saved data from the action log before displaying or retrying it.
// Never allow a malformed local object to discard the user's ordinary draft.
export function parsePendingLiveSave(raw: string): PendingLiveSave | null {
  try {
    const p = JSON.parse(raw);
    if (!p || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.submissionId) || p.payload?.version !== 1) return null;
    const { payload } = p;
    const draft = parseDraft(JSON.stringify(payload.draft), payload.draft.order, payload.draft.startPoint);
    if (!draft || !Array.isArray(payload.results)) return null;
    const chips = Object.fromEntries(payload.results.map((r: Result) => [r.memberId, r.chip]));
    const rebuilt = createLiveResult(draft, payload.settings, chips, payload.depositRecipient, payload.finishMode);
    // Preserve the exact previous payload for idempotent retries. A changed payload
    // with the same submission ID is rejected by the database.
    const canonical = (value: unknown): string => {
      if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
      if (value !== null && typeof value === "object") {
        const row = value as Record<string, unknown>;
        return "{" + Object.keys(row).sort().map((k) => JSON.stringify(k) + ":" + canonical(row[k])).join(",") + "}";
      }
      return JSON.stringify(value) ?? "null";
    };
    if (canonical(rebuilt) !== canonical(payload)) return null;
    return p;
  } catch { return null; }
}
