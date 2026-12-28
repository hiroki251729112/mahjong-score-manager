"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { useRiichiMusic } from "@/lib/use-riichi-music";
import {
  WINDS,
  ABORTIVE_DRAW_LABELS,
  addEvent,
  addTransfer,
  createDraft,
  defaultRules,
  matchRules,
  END_REASON_LABELS,
  getLiveState,
  roundLabel,
  seatWind,
  parseDraft,
  undoTransfer,
  redoEvent,
  toggleRiichiEvent,
  toggleCallEvent,
  completedRoundDeltas,
  isRoundEndEvent,
} from "@/lib/live-mahjong";
import type { LiveDraft, LiveEvent, LiveRules, EventRecord } from "@/lib/live-mahjong";
import { AbortiveDrawForm, ChomboForm, DrawForm, WinForm } from "./LiveHandForm";
import { LiveTable } from "./LiveTable";
import { LiveOverlay } from "./LiveOverlay";
import { LiveFinishForm } from "./LiveFinishForm";
import { DiceRoller, useDiceRoller } from "./DiceRoller";
import { wallOpening } from "@/lib/dice";
import { parsePendingLiveSave } from "@/lib/live-results";
import {
  EMPTY_CLOUD_DRAFT, acknowledged, parseCloudCache, parseCloudRow,
  prepareCloudWrite, resolveCloudResume, sameCloudContent, sameCloudDraft,
} from "@/lib/live-cloud";
import type { CloudDraftSnapshot } from "@/lib/live-cloud";
import type { FinalSettings, PendingLiveSave, LiveResultPayload, FinishMode } from "@/lib/live-results";
import styles from "./live.module.css";

type Member = { id: number; name: string };
type MatchPlayer = { member_id: number; seat_order: number };
type MatchConfig = Omit<FinalSettings, "start_point" | "player_count"> & { player_count: number; start_point: string | number; live_rules?: unknown };
type RecentRound = { changes: Record<number, number>; expiresAt: number };
const ROUND_CHANGE_MS = 20_000;
const cloudKey = (key: string) => key + ":cloud-v1";

function saveCloudCache(key: string, snapshot: CloudDraftSnapshot) {
  localStorage.setItem(cloudKey(key), JSON.stringify(snapshot));
  // Only remove the previous format after the new one is durably stored.
  try { localStorage.removeItem(key); } catch { /* the new cache takes precedence */ }
}

function clearCloudCache(key: string) {
  localStorage.removeItem(key);
  localStorage.removeItem(cloudKey(key));
  localStorage.removeItem(key + ":pending-result");
}

function clearCompletedCache(key: string, submissionId: string) {
  // Another tab may already have started a new generation after the final
  // transaction committed. Keep that new generation's local record.
  const raw = localStorage.getItem(cloudKey(key));
  if (!raw || JSON.parse(raw).draftId === submissionId) {
    localStorage.removeItem(key);
    localStorage.removeItem(cloudKey(key));
  }
  const pending = localStorage.getItem(key + ":pending-result");
  if (pending && JSON.parse(pending).submissionId === submissionId) {
    localStorage.removeItem(key + ":pending-result");
  }
}

function signed(value: number) {
  return `${value > 0 ? "+" : ""}${value.toLocaleString("ja-JP")}`;
}

function scoreColor(value: number) {
  return value > 0 ? "text-[#38bdf8]" : value < 0 ? "text-[#fb7185]" : "text-gray-500";
}

function randomBelow(limit: number) {
  const max = 0x100000000 - (0x100000000 % limit);
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= max);
  return value[0] % limit;
}

function RuleSummary({ rules, compact = false }: { rules: LiveRules; compact?: boolean }) {
  return (
    <dl className="space-y-3 rounded-lg border border-[#43544a] p-3 text-sm">
      <div className="flex justify-between gap-3"><dt>切り上げ満貫</dt><dd>{rules.kiriage ? "あり" : "なし"}</dd></div>
      <div className="flex justify-between gap-3"><dt>数え役満</dt><dd>{rules.countedYakuman ? "あり" : "なし"}</dd></div>
      <div className="flex justify-between gap-3"><dt>飛び終了</dt><dd>{rules.tobi ? "あり" : "なし"}</dd></div>
      <div className="flex justify-between gap-3"><dt>終了基準点</dt><dd>{rules.endTarget === undefined ? "手動終了" : rules.endTarget.toLocaleString("ja-JP") + "点"}</dd></div>
      <div className="flex justify-between gap-3"><dt>途中流局</dt><dd className="text-right">{rules.abortiveDraws?.length ? rules.abortiveDraws.map(reason => ABORTIVE_DRAW_LABELS[reason]).join("・") : "なし"}</dd></div>
      {!compact && (
        <>
          {rules.endTarget !== undefined && <div className="flex justify-between gap-3"><dt>延長局</dt><dd>{rules.northEntry ? "西入・北入あり" : "西入まで"}</dd></div>}
          <div className="flex justify-between gap-3"><dt>1本場（ロン / ツモ1人）</dt><dd>{rules.honbaRon} / {rules.honbaTsumo}点</dd></div>
          <div className="flex justify-between gap-3"><dt>ノーテン罰符（合計）</dt><dd>{rules.notenTotal}点</dd></div>
        </>
      )}
    </dl>
  );
}

export default function LiveMahjongPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const matchId = Number(id);
  const matchPath = `/matches/${id}`;

  const [members, setMembers] = useState<Member[]>([]);
  const [startPoint, setStartPoint] = useState(0);
  const [finalSettings, setFinalSettings] = useState<FinalSettings | null>(null);
  const [pendingSave, setPendingSave] = useState<PendingLiveSave | null>(null);
  const [savingFinal, setSavingFinal] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [canReturn, setCanReturn] = useState(false);
  const finalSaveLock = useRef(false);
  const [order, setOrder] = useState<number[]>([]);
  const [draft, setDraft] = useState<LiveDraft | null>(null);
  const [storageKey, setStorageKey] = useState("");
  const [storageMessage, setStorageMessage] = useState("");
  const [cloud, setCloud] = useState<CloudDraftSnapshot | null>(null);
  const cloudRef = useRef<CloudDraftSnapshot | null>(null);
  const cloudLock = useRef(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudMessage, setCloudMessage] = useState("");
  const [cloudConflict, setCloudConflict] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState<"table" | "list">("table");
  const [recentRound, setRecentRound] = useState<RecentRound | null>(null);

  const [rules, setRules] = useState<LiveRules>(defaultRules(4));
  const [finishMode, setFinishMode] = useState<FinishMode>("manual");
  const [panel, setPanel] = useState<"player" | "win" | "draw" | "abortiveDraw" | "chombo" | "transfer" | "end" | "history" | "menu" | "rules" | "finish" | "dice" | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");
  const [payer, setPayer] = useState("");
  const [receiver, setReceiver] = useState("");
  const [amount, setAmount] = useState("");
  const [transferError, setTransferError] = useState("");
  const activeGame = Boolean(draft && !loading && !error && !cloudConflict);
  useEffect(() => {
    if (!activeGame) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [activeGame]);

  useEffect(() => {
    if (!recentRound) return;
    let timeout: number | undefined;
    const expire = () => {
      window.clearTimeout(timeout);
      const remaining = recentRound.expiresAt - Date.now();
      if (remaining <= 0) {
        setRecentRound((current) => current === recentRound ? null : current);
      } else {
        timeout = window.setTimeout(expire, remaining);
      }
    };
    expire();
    document.addEventListener("visibilitychange", expire);
    window.addEventListener("focus", expire);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", expire);
      window.removeEventListener("focus", expire);
    };
  }, [recentRound]);

  const updateCloud = (snapshot: CloudDraftSnapshot | null) => {
    cloudRef.current = snapshot;
    setCloud(snapshot);
  };

  // At most one in-flight immutable write. The local cache remains dirty
  // until a matching revision is acknowledged by the server.
  const runCloudWrite = async (write: CloudDraftSnapshot, key: string, ids: number[], start: number,
    isActive: () => boolean = () => true) => {
    if (!write.dirty || cloudLock.current) return;
    cloudLock.current = true;
    setCloudBusy(true);
    setCloudMessage("");
    try {
      const { data, error: writeError } = await supabase.rpc("write_live_draft", {
        p_match_id: matchId, p_expected_revision: write.revision,
        p_draft_id: write.draftId, p_write_id: write.writeId, p_draft: write.draft,
      });
      if (writeError) {
        if (writeError.code === "40001") {
          if (isActive()) setCloudConflict(true);
          return;
        }
        throw new Error(writeError.code === "PGRST202"
          ? "Supabaseでクラウド途中保存用のSQLを実行してください。"
          : "クラウドに保存できませんでした。通信状況を確認して再試行してください。");
      }
      const clean = parseCloudRow(data, ids, start);
      if (!acknowledged(write, clean)) throw new Error("クラウドの保存結果を確認できません。再試行してください。");
      if (!isActive()) return;
      try {
        // Another tab might have replaced the local cache while the request
        // was in flight. Do not overwrite that tab's newest cache.
        const raw = localStorage.getItem(cloudKey(key));
        if (raw !== JSON.stringify(write) && raw !== JSON.stringify(clean)) {
          setCloudConflict(true);
          return;
        }
        saveCloudCache(key, clean);
      } catch {
        // Cloud save succeeded. Retry on a future load can recognize the
        // same write ID if the old dirty local cache could not be replaced.
        setStorageMessage("クラウド保存済みですが、端末内の下書きを更新できませんでした。");
      }
      updateCloud(clean);
    } catch (e) {
      if (isActive()) setCloudMessage(e instanceof Error ? e.message : "クラウド保存に失敗しました。再試行してください。");
    } finally {
      cloudLock.current = false;
      if (isActive()) setCloudBusy(false);
    }
  };

  useEffect(() => {
    setRecentRound(null);
    setLoading(true);
    setError("");
    setCloudBusy(false);
    setCloudConflict(false);
    setCloudMessage("");
    setStorageMessage("");
    updateCloud(null);
    setPendingSave(null);
    setSaveError("");
    setCanReturn(false);
    setPanel(null);
    let active = true;
    const load = async () => {
      try {
        if (!Number.isSafeInteger(matchId) || matchId <= 0) {
          throw new Error("対戦IDが正しくありません。");
        }
        const { data: auth, error: authError } = await supabase.auth.getUser();
        if (authError || !auth.user) {
          if (!auth.user && (!authError || authError.name === "AuthSessionMissingError")) {
            if (active) router.replace("/login");
            return;
          }
          throw new Error("ログイン情報を確認できませんでした。通信状況を確認してください。");
        }

        const { data: match, error: matchError } = await supabase
          .from("matches")
          .select("player_count, start_point, return_point, uma, split_uma, bankruptcy, tip, live_rules")
          .eq("id", matchId)
          .eq("user_id", auth.user.id)
          .single();
        if (matchError || !match) {
          if (matchError?.message?.includes("live_rules")) throw new Error("Supabaseで対局進行ルール追加用のSQLを実行してください。");
          throw new Error("対戦情報を取得できませんでした。");
        }

        const config = match as MatchConfig;
        const count = Number(config.player_count);
        const points = Number(config.start_point);
        if (![3, 4].includes(count) || !Number.isSafeInteger(points) ||
            points <= 0 || points > 1000000) {
          throw new Error("対戦の人数または持ち点の設定を確認してください。");
        }

        const { data: players, error: playerError } = await supabase
          .from("match_players")
          .select("member_id, seat_order")
          .eq("match_id", matchId)
          .order("seat_order", { ascending: true });
        if (playerError) throw new Error("参加メンバーを取得できませんでした。");

        const memberIds = ((players ?? []) as MatchPlayer[]).map((player) => player.member_id);
        if (memberIds.length !== count || new Set(memberIds).size !== count) {
          throw new Error("参加メンバーの人数が設定と一致していません。");
        }

        const { data: rows, error: memberError } = await supabase
          .from("members")
          .select("id, name")
          .in("id", memberIds)
          .eq("user_id", auth.user.id);
        if (memberError) throw new Error("メンバー情報を取得できませんでした。");
        const sorted = memberIds.map((memberId) =>
          (rows ?? []).find((member: Member) => member.id === memberId)
        );
        if (sorted.some((member) => !member)) {
          throw new Error("参加メンバーの情報に不足があります。");
        }
        if (!active) return;

        const key = `mahjong-live-v1:${auth.user.id}:${matchId}`;
        const configured = matchRules(count, Number(config.return_point), config.live_rules);
        let local: CloudDraftSnapshot | null = null;
        let legacy: LiveDraft | null = null;
        let pending: PendingLiveSave | null = null;
        let completedElsewhere = false;
        const rawPending = localStorage.getItem(key + ":pending-result");
        if (rawPending) {
          pending = parsePendingLiveSave(rawPending);
          if (!pending) throw new Error("保存待ち記録を確認できません。端末内の記録は保持しています。");
          // A response may have been lost after a successful final transaction.
          const { data: completed, error: completedError } = await supabase.from("game_live_records")
            .select("game_id,payload").eq("user_id", auth.user.id).eq("submission_id", pending.submissionId).maybeSingle();
          if (completedError) throw new Error("保存待ちの成績を確認できません。通信状況を確認してください。");
          if (!active) return;
          if (completed && sameCloudContent(completed.payload, pending.payload)) {
            clearCompletedCache(key, pending.submissionId);
            router.replace(matchPath);
            return;
          }
          completedElsewhere = !!completed;
        }
        const rawCache = localStorage.getItem(cloudKey(key));
        if (rawCache) local = parseCloudCache(rawCache, memberIds, points);
        else {
          const raw = localStorage.getItem(key);
          if (raw) {
            legacy = parseDraft(raw, memberIds, points);
            if (!legacy) throw new Error("以前の端末内の下書きが現在の対戦設定と一致しません。記録は保持しています。");
          }
          if (pending) {
            legacy = parseDraft(JSON.stringify(pending.payload.draft), memberIds, points);
            if (!legacy) throw new Error("保存待ちの対局が現在の対戦設定と一致しません。");
          }
          // Adopt legacy drafts once, without replacing a started game's rules.
          if (legacy && !pending && !legacy.history.length && !legacy.redoHistory.length) {
            legacy = createDraft(legacy.order, points, configured);
          }
        }
        const { data: cloudRow, error: cloudError } = await supabase.from("match_live_drafts")
          .select("revision,draft_id,draft,last_write_id")
          .eq("match_id", matchId).eq("user_id", auth.user.id).maybeSingle();
        if (cloudError) {
          if (cloudError.code === "PGRST205" || cloudError.code === "42P01" || cloudError.message.includes("match_live_drafts")) {
            throw new Error("Supabaseでクラウド途中保存用のSQLを実行してください。端末内の記録は保持しています。");
          }
          throw new Error("クラウド下書きを確認できませんでした。通信状況を確認してください。");
        }
        if (!active) return;
        const remote = parseCloudRow(cloudRow, memberIds, points);
        if (!local && legacy && (!sameCloudDraft(legacy, remote.draft) ||
            (pending && pending.submissionId !== remote.draftId))) {
          // If any cloud revision exists, this legacy local-only game is
          // unversioned and cannot safely overwrite it.
          local = prepareCloudWrite(EMPTY_CLOUD_DRAFT, legacy, pending?.submissionId);
        }
        let resumed = resolveCloudResume(local, remote);
        if (pending && local && !local.dirty &&
            (local.revision !== remote.revision || pending.submissionId !== remote.draftId)) {
          resumed = { snapshot: local, conflict: true };
        }
        if (completedElsewhere || (pending && pending.submissionId !== resumed.snapshot.draftId)) resumed.conflict = true;
        const snapshot = resumed.snapshot;
        const restored = snapshot.draft;
        if (localStorage.getItem(cloudKey(key)) !== rawCache) {
          // Preserve the other tab's local cache and let the user explicitly
          // refresh. The in-memory snapshot is available for backup.
          resumed.conflict = true;
        } else {
          saveCloudCache(key, snapshot);
        }
        updateCloud(snapshot);
        setCloudConflict(resumed.conflict);
        if (pending) setPendingSave(pending);
        if (pending && restored && !resumed.conflict) {
          setFinishMode(pending.payload.finishMode ?? "manual");
          setPanel("finish");
        } else if (restored && getLiveState(restored).endReason) {
          setFinishMode("automatic");
          setPanel("finish");
        }

        setMembers(sorted as Member[]);
        setStartPoint(points);
        setFinalSettings({ player_count: count, start_point: points, return_point: config.return_point,
          uma: config.uma, split_uma: config.split_uma, bankruptcy: config.bankruptcy, tip: config.tip });
        setRules(configured);
        setOrder(restored?.order ?? memberIds);
        setDraft(restored);
        setStorageKey(key);
        if (snapshot.dirty && !resumed.conflict) void runCloudWrite(snapshot, key, memberIds, points, () => active);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "読み込みに失敗しました。");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [matchId, router, matchPath]);

  const getName = (memberId: number) =>
    members.find((member) => member.id === memberId)?.name ?? "不明";

  const retryCloud = () => {
    const write = cloudRef.current;
    if (!write?.dirty || cloudConflict || cloudLock.current || !storageKey) return;
    void runCloudWrite(write, storageKey, members.map(m => m.id), startPoint);
  };

  useEffect(() => {
    if (!cloud?.dirty || cloudConflict || !storageKey) return;
    const retry = () => {
      const write = cloudRef.current;
      if (write?.dirty && !cloudLock.current) {
        void runCloudWrite(write, storageKey, members.map(m => m.id), startPoint);
      }
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [cloud?.dirty, cloudConflict, storageKey, members, startPoint]);

  const persist = (next: LiveDraft | null) => {
    if (pendingSave || finalSaveLock.current) throw new Error("成績の保存を先に確認してください。");
    const base = cloudRef.current;
    if (!base || cloudConflict || cloudLock.current || base.dirty) {
      throw new Error("クラウド保存を確認してから操作してください。");
    }
    const write = prepareCloudWrite(base, next);
    // Local persistence precedes optimistic UI and the network request.
    // Do not replace another tab's different unsaved cache.
    try {
      const raw = localStorage.getItem(cloudKey(storageKey));
      if (raw !== JSON.stringify(base)) {
        if (raw) {
          const existing = parseCloudCache(raw, members.map(m => m.id), startPoint);
          if (!(existing.dirty && acknowledged(existing, base))) {
            setCloudConflict(true);
            throw new Error("別の画面で下書きが更新されました。");
          }
        } else {
          setCloudConflict(true);
          throw new Error("端末内の下書きが更新されました。");
        }
      }
      saveCloudCache(storageKey, write);
      setStorageMessage("");
    } catch (e) {
      throw new Error(e instanceof Error && e.message.includes("下書きが更新") ? e.message : "下書きを端末に保存できませんでした。記録は変更していません。");
    }
    const previousLength = draft?.history.length ?? 0;
    const nextLength = next?.history.length ?? 0;
    if (!next || !draft || nextLength === 0 ||
        (nextLength < previousLength && isRoundEndEvent(draft.history[previousLength - 1]))) {
      setRecentRound(null);
    } else if (nextLength === previousLength + 1 && isRoundEndEvent(next.history[nextLength - 1])) {
      const changes = completedRoundDeltas(getLiveState(next));
      setRecentRound(changes ? { changes, expiresAt: Date.now() + ROUND_CHANGE_MS } : null);
    }
    updateCloud(write);
    setDraft(next);
    // Music is a best-effort effect only; it must never prevent score saving.
    try {
      const nextState = next ? getLiveState(next) : null;
      music.reconcile(nextState?.riichi ?? [], !!nextState && !nextState.endReason, true);
    } catch { /* continue score recording */ }
    void runCloudWrite(write, storageKey, members.map(m => m.id), startPoint);
  };

  const syncReady = !!cloud && !cloud.dirty && !cloudBusy && !cloudConflict;
  const cloudStatus = cloudBusy ? "クラウド保存中…" : cloud?.dirty ? "端末保存済み・同期待ち" : "クラウド保存済み";
  const syncWarning = cloud?.dirty && !cloudBusy;
  const confirmReload = () => {
    if (cloudLock.current || finalSaveLock.current || !storageKey) return;
    if (!window.confirm("クラウドの最新記録を読み込みます。この端末だけに残っている変更は破棄されます。必要なら先にバックアップを保存してください。")) return;
    try { clearCloudCache(storageKey); window.location.reload(); }
    catch { setCloudMessage("端末内の記録を解除できませんでした。"); }
  };
  const downloadLocalBackup = () => {
    const snapshot = cloudRef.current;
    if (!snapshot) return;
    const blob = new Blob([JSON.stringify({ matchId, snapshot, pending: pendingSave }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `mahjong-live-${matchId}-backup.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const swapSeat = (index: number, memberId: number) => {
    setOrder((previous) => {
      const next = [...previous];
      const otherIndex = next.indexOf(memberId);
      if (otherIndex < 0) return previous;
      [next[index], next[otherIndex]] = [next[otherIndex], next[index]];
      return next;
    });
  };

  const shuffleSeats = () => {
    const next = [...order];
    try {
      for (let i = next.length - 1; i > 0; i--) {
        const j = randomBelow(i + 1);
        [next[i], next[j]] = [next[j], next[i]];
      }
      setOrder(next);
    } catch {
      alert("ランダムな座席順を生成できませんでした。手動で設定してください。");
    }
  };

  const begin = () => {
    try {
      persist(createDraft(order, startPoint, rules));
    } catch (e) {
      alert(e instanceof Error ? e.message : "開始できませんでした。");
    }
  };

  const reset = () => {
    if (!window.confirm("クラウドとこの端末に保存したリアルタイム記録を破棄し、座席設定に戻りますか？ 正式な対局成績には影響しません。")) return;
    try {
      persist(null);
      setOrder(draft?.order ?? order);
      setPanel(null);
      setSelectedPlayer(null);
      setActionError("");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "記録を破棄できませんでした。");
    }
  };

  const openTransfer = () => {
    if (!draft || live?.endReason) return;
    setPayer(String(draft.order[0]));
    setReceiver(String(draft.order[1]));
    setAmount("");
    setTransferError("");
    setActionError("");
    setPanel("transfer");
  };

  const submitTransfer = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!draft) return;
    if (!/^\d+$/.test(amount)) {
      setTransferError("点数は100点単位の正の整数で入力してください。");
      return;
    }
    try {
      persist(addTransfer(draft, {
        from: Number(payer),
        to: Number(receiver),
        amount: Number(amount),
      }));
      setPanel(null);
    } catch (e) {
      setTransferError(e instanceof Error ? e.message : "点数を移動できませんでした。");
    }
  };

  const live = draft ? getLiveState(draft) : null;
  const music = useRiichiMusic(members.map(m => m.id), live?.riichi ?? [],
    activeGame && !live?.endReason && panel !== "finish" && !pendingSave);
  const diceContext = live && draft ? `${matchId}:${draft.order.join(",")}:${live.roundIndex}:${live.honba}:${draft.history.filter(isRoundEndEvent).length}:${live.endReason ?? ""}` : `${matchId}:setup`;
  const diceController = useDiceRoller(diceContext);
  const opening = draft && live && !live.endReason && diceController.roll && diceController.guideVisible && !diceController.rolling
    ? wallOpening(draft.order, live.dealerId, diceController.roll.values) : null;
  const openingGuide = opening && draft && live ? { opening, seats: draft.order.map(id => ({id, name: getName(id), wind: seatWind(draft, live, id)})) } : null;
  const points: Record<number, number> = live?.points ?? {};
  const total = Object.values(points).reduce((sum, value) => sum + value, 0);
  const roundChanges = recentRound?.changes;
  const openPlayer = (memberId: number) => {
    if (live?.endReason) return;
    setSelectedPlayer(memberId);
    setPanel("player");
    setActionError("");
  };
  const openWin = (memberId?: number) => {
    if (!draft || !live || live.endReason) return;
    setSelectedPlayer(memberId ?? null);
    setPanel("win");
    setActionError("");
  };
  const openFinish = (mode: FinishMode) => {
    music.stop();
    setFinishMode(mode);
    setSaveError("");
    setCanReturn(false);
    setActionError("");
    setPanel("finish");
  };
  const applyEvent = (event: LiveEvent) => {
    if (!draft) return;
    try {
      const next = addEvent(draft, event);
      persist(next);
      if (getLiveState(next).endReason) openFinish("automatic");
      else setPanel(null);
      setActionError("");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "記録できませんでした");
    }
  };
  const submitFinal = async (payload: LiveResultPayload) => {
    if (finalSaveLock.current || !storageKey || !draft) return;
    const base = cloudRef.current;
    if (!base || base.dirty || cloudLock.current || cloudConflict || !base.draftId) {
      setSaveError("途中記録のクラウド保存が完了してから成績を登録してください。");
      return;
    }
    finalSaveLock.current = true;
    setSavingFinal(true);
    setSaveError("");
    setCanReturn(false);
    let attempt = pendingSave;
    try {
      if (!attempt) {
        attempt = { submissionId: base.draftId, payload };
        // Keep the immutable request before sending it. If this fails,
        // do not send the request (no safe idempotent retry would be possible).
        localStorage.setItem(storageKey + ":pending-result", JSON.stringify(attempt));
        setPendingSave(attempt);
      }
      if (attempt.submissionId !== base.draftId) {
        setCloudConflict(true);
        return;
      }
      const { data, error: rpcError } = await supabase.rpc("finish_cloud_live_game", {
        p_match_id: matchId, p_expected_revision: base.revision, p_draft_id: base.draftId,
        p_payload: attempt.payload,
      });
      if (rpcError) {
        if (rpcError.code === "40001") {
          setCloudConflict(true);
          return;
        }
        if (rpcError.code === "PGRST202") {
          setCanReturn(true);
          throw new Error("Supabaseの保存機能がまだ追加されていません。SQLを実行してから再試行してください。");
        }
        // For a confirmed validation/permission failure there was no commit.
        // Network failures are ambiguous: keep the immutable ID and payload.
        if (["P0001", "42501"].includes(rpcError.code) &&
            !rpcError.message.includes("保存IDが別の記録")) setCanReturn(true);
        throw new Error(rpcError.message || "保存できませんでした。");
      }
      if (data === null || data === undefined) throw new Error("保存結果を確認できません。再試行してください。");
      // Remove draft before pending marker. If removal fails, the marker
      // remains so another attempt retrieves the same game rather than creating one.
      try {
        clearCompletedCache(storageKey, attempt.submissionId);
      } catch {
        setSaveError("成績は登録済みです。端末の保存待ち記録を消去できなかったため、再試行してください。");
        return;
      }
      router.replace(matchPath);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存結果を確認できませんでした。再試行してください。");
    } finally {
      setSavingFinal(false);
      finalSaveLock.current = false;
    }
  };

  const backFromFinish = () => {
    if (savingFinal || finalSaveLock.current) return;
    if (pendingSave) {
      if (!canReturn) return;
      try { localStorage.removeItem(storageKey + ":pending-result"); }
      catch { setSaveError("保存待ち記録を解除できませんでした。"); return; }
      setPendingSave(null);
    }
    setSaveError("");
    setCanReturn(false);
    setPanel(null);
  };

  const describeRecord = (record: EventRecord) => {
    const event = record.event;
    switch (event.type) {
      case "transfer": return `${getName(event.from)} → ${getName(event.to)} · ${event.amount.toLocaleString("ja-JP")}点`;
      case "riichi": return `${getName(event.memberId)} 立直`;
      case "riichiCancel": return `${getName(event.memberId)} 立直取り消し`;
      case "call": return `${getName(event.memberId)} 副露`;
      case "callCancel": return `${getName(event.memberId)} 副露取り消し`;
      case "win": return `${getName(event.winner)} ${event.method === "ron" ? "ロン" : "ツモ"} · ${record.win?.title ?? ""}${event.loser !== null ? `（放銃：${getName(event.loser)}）` : ""}`;
      case "multiWin": return `${event.wins.map((w, i) => getName(w.winner) + " " + (record.wins?.[i]?.title ?? "")).join("、")} · 複数ロン（放銃：${getName(event.wins[0].loser!)}）`;
      case "chombo": return `${getName(event.memberId)} チョンボ`;
      case "abortiveDraw": return `途中流局 · ${ABORTIVE_DRAW_LABELS[event.reason]}`;
      case "draw": return `荒牌流局 · ${event.tenpai.length ? event.tenpai.map(getName).join("、") + " テンパイ" : "全員ノーテン"}`;
    }
  };

  if (!loading && !error && !cloudConflict && draft && live) {
    const close = () => { if (savingFinal || pendingSave) return; setPanel(null); setActionError(""); };
    const openPanel = (next: typeof panel) => { setPanel(next); setActionError(""); };
    const round = roundLabel(live.roundIndex, draft.order.length);
    const overlayTitle = panel === "dice" ? "サイコロ" : panel === "finish" ? (finishMode === "automatic" ? "対戦終了・結果確認" : "途中終了・結果確認") : panel === "rules" ? "点数計算ルール" : panel === "win" ? "和了入力" : panel === "draw" ? "流局入力" : panel === "abortiveDraw" ? "途中流局入力" : panel === "chombo" ? "チョンボ入力" : panel === "history" ? "対局履歴" : panel === "transfer" ? "点数移動" : panel === "player" ? "座席操作" : panel === "end" ? "局終了" : "その他の操作";

    return (
      <main className={styles.liveScreen}>
        <div className={styles.playFrame}>
          <header className={styles.playHeader}>
            <div className={styles.topLine}>
              <button type="button" className={styles.toolbarButton} onClick={() => openPanel("menu")}>メニュー</button>
              <span className="text-xs font-semibold text-[#a7dfb8]">{draft.order.length === 4 ? "四人麻雀" : "三人麻雀"}</span>
              <button type="button" className={styles.toolbarButton} onClick={() => setView(view === "table" ? "list" : "table")}>{view === "table" ? "一覧表示" : "卓表示"}</button>
            </div>
            <div className={styles.roundStrip}>
              <strong>{live.endReason ? "対戦終了" : round}</strong>
              <span>{live.honba}本場</span>
              <span>供託 {live.deposits}本</span>
              <button type="button" className={styles.diceToolbarButton} onClick={() => openPanel("dice")} aria-label="サイコロを開く">
                <span aria-hidden="true" className={styles.diceToolbarMark}>⚄</span> <span className={styles.diceToolbarLabel}>サイコロ</span>
              </button>
            </div>
          </header>

          {view === "table" ? (
            <LiveTable draft={draft} state={live} getName={getName} roundChanges={roundChanges} onPlayer={openPlayer}
              dice={!live.endReason ? <DiceRoller controller={diceController} compact /> : undefined}
              openingMemberId={diceController.guide ? opening?.memberId : undefined}
              mutationDisabled={!syncReady}
              onRiichi={(memberId) => applyEvent(toggleRiichiEvent(live, memberId))}
              onCall={(memberId) => applyEvent(toggleCallEvent(live, memberId))}
              onRoundEnd={() => live.endReason ? openFinish("automatic") : openPanel("end")} />
          ) : (
            <div className={styles.listStage}>
              {draft.order.map((memberId) => (
                <button type="button" key={memberId} className={styles.listSeat} disabled={!!live.endReason || !syncReady} onClick={() => openPlayer(memberId)}>
                  <div className={styles.listName}>
                    <p className="text-sm font-semibold text-[#a7dfb8]">{seatWind(draft, live, memberId)}{memberId === live.dealerId ? " · 親" : ""}</p>
                    <p className="break-all font-bold">{getName(memberId)}</p>
                    <p className="text-xs text-gray-500">{live.riichi.includes(memberId) ? "立直" : live.called.includes(memberId) ? "副露" : "門前"}</p>
                  </div>
                  <div className={styles.listPoints}>
                    <p className={`text-xl font-bold ${points[memberId] < 0 ? styles.negative : ""}`}>{points[memberId].toLocaleString("ja-JP")}</p>
                    <p className={`text-xs ${scoreColor(roundChanges?.[memberId] ?? 0)}`}
                      aria-label={roundChanges?.[memberId] ? `直前の局の増減 ${signed(roundChanges[memberId])}点` : undefined}>
                      {roundChanges?.[memberId] ? signed(roundChanges[memberId]) : "\u00a0"}
                    </p>
                  </div>
                </button>
              ))}
              <button type="button" className={`${styles.modalAction} ${styles.primary}`} disabled={!syncReady} onClick={() => live.endReason ? openFinish("automatic") : openPanel("end")}>{live.endReason ? "対戦終了・成績保存" : "局終了"}</button>
            </div>
          )}

          <footer className={styles.playFooter}>
            {actionError && !panel && <p role="alert" className="text-center text-xs text-[#fb7185]">{actionError}</p>}
            {storageMessage && <p role="status" className="text-center text-xs text-[#fbbf24]">{storageMessage}</p>}
            <div className={styles.footerButtons}>
              <button type="button" className={styles.toolbarButton} onClick={() => openPanel("history")}>履歴</button>
              <button type="button" className={styles.toolbarButton} disabled={!draft.history.length || !syncReady}
                onClick={() => {
                  try { persist(undoTransfer(draft)); setActionError(""); }
                  catch (e) { setActionError(e instanceof Error ? e.message : "戻せませんでした。"); }
                }}>↶ 1つ戻す</button>
              <button type="button" className={styles.toolbarButton} disabled={!draft.redoHistory.length || !syncReady}
                onClick={() => {
                  try {
                    const next = redoEvent(draft);
                    persist(next);
                    setActionError("");
                    if (getLiveState(next).endReason) openFinish("automatic");
                  }
                  catch (e) { setActionError(e instanceof Error ? e.message : "やり直せませんでした"); }
                }}>↷ 1つ進む</button>
              <button type="button" className={styles.toolbarButton} disabled={!!live.endReason || !syncReady} onClick={openTransfer}>点数移動</button>
            </div>
            <p className={styles.footerMeta} role="status">持ち点＋供託 {(total + live.deposits * 1000).toLocaleString("ja-JP")}点 · {cloudStatus}</p>
            {music.blocked && <button type="button" className={styles.toolbarButton} onClick={music.retry}>♪ 立直音楽を再生</button>}
            {syncWarning && <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-[#eacb83]">
              <span>{cloudMessage || "端末内に記録を保持しています。"}</span>
              <button type="button" className={styles.toolbarButton} onClick={retryCloud}>保存を再試行</button>
            </div>}
          </footer>
        </div>

        {panel && (
          <LiveOverlay key={panel} title={overlayTitle} full={panel === "history" || panel === "finish"} sheet={panel === "win" || panel === "draw" || panel === "abortiveDraw" || panel === "chombo"} onClose={close}>
            {panel === "dice" && <DiceRoller controller={diceController} onClose={close} openingGuide={openingGuide} fourPlayer={draft.order.length === 4} inHand={!live.endReason} />}
            {panel === "finish" && finalSettings && (
              <LiveFinishForm draft={draft} state={live} settings={finalSettings} getName={getName} mode={finishMode}
                pending={pendingSave} saving={savingFinal} error={saveError} canReturn={canReturn}
                syncReady={syncReady} syncBusy={cloudBusy} syncMessage={cloudMessage} onSyncRetry={retryCloud}
                onBack={backFromFinish} onSave={submitFinal} />
            )}

            {panel === "end" && (
              <section className={styles.endMenu}>
                <div className={styles.modalTitle}><h2>局終了</h2><button type="button" className={styles.sheetNav} aria-label="閉じる" onClick={close}>×</button></div>
                <p className={styles.selectionCaption}>{round} · {live.honba}本場</p>
                <button type="button" className={styles.endChoice} onClick={() => openWin()}><span><strong>和了</strong><small>ロン・ツモの点数入力</small></span><span>›</span></button>
                <button type="button" className={styles.endChoice} onClick={() => openPanel("draw")}><span><strong>流局</strong><small>テンパイ・ノーテンの清算</small></span><span>›</span></button>
                {!!draft.rules.abortiveDraws?.length && <button type="button" className={styles.endChoice} onClick={() => openPanel("abortiveDraw")}><span><strong>途中流局</strong><small>九種九牌など・連荘</small></span><span>›</span></button>}
                <button type="button" className={styles.endChoice} onClick={() => openPanel("chombo")}><span><strong>チョンボ</strong><small>罰符・局進行の設定</small></span><span>›</span></button>
                <button type="button" className={styles.cancelChoice} onClick={close}>キャンセル</button>
              </section>
            )}

            {panel === "player" && selectedPlayer !== null && (
              <section className={styles.modalSimple}>
                <div className={styles.modalTitle}>
                  <h2 className="min-w-0 break-all">{seatWind(draft, live, selectedPlayer)} · {getName(selectedPlayer)}</h2>
                  <button type="button" className={styles.toolbarButton} onClick={close}>閉じる</button>
                </div>
                <p className="text-center text-3xl font-bold tabular-nums">{points[selectedPlayer].toLocaleString("ja-JP")}点</p>
                <button type="button" className={styles.modalAction} disabled={!live.riichi.includes(selectedPlayer) && (live.called.includes(selectedPlayer) || points[selectedPlayer] < 1000)}
                  onClick={() => applyEvent(toggleRiichiEvent(live, selectedPlayer))}>{live.riichi.includes(selectedPlayer) ? "立直取り消し（＋1000点）" : "立直（−1000点）"}</button>
                <button type="button" className={styles.modalAction} disabled={live.riichi.includes(selectedPlayer)}
                  aria-pressed={live.called.includes(selectedPlayer)}
                  onClick={() => applyEvent(toggleCallEvent(live, selectedPlayer))}>{live.called.includes(selectedPlayer) ? "副露取り消し" : "副露を記録"}</button>
                <button type="button" className={`${styles.modalAction} ${styles.primary}`} onClick={() => openWin(selectedPlayer)}>この人が和了</button>
                <button type="button" className={styles.modalAction} onClick={() => {
                  openTransfer();
                  setPayer(String(selectedPlayer));
                  setReceiver(String(draft.order.find((memberId) => memberId !== selectedPlayer)!));
                }}>点数移動（修正）</button>
                {actionError && <p role="alert" className="text-sm text-[#fb7185]">{actionError}</p>}
              </section>
            )}

            {panel === "win" && (
              <WinForm draft={draft} state={live} getName={getName} initialWinner={selectedPlayer} onSave={applyEvent} onClose={close} error={actionError} />
            )}

            {panel === "draw" && (
              <DrawForm draft={draft} state={live} getName={getName} onSave={applyEvent} onClose={close} error={actionError} />
            )}

            {panel === "abortiveDraw" && (
              <AbortiveDrawForm draft={draft} state={live} getName={getName} onSave={applyEvent} onClose={close} error={actionError} />
            )}

            {panel === "chombo" && (
              <ChomboForm draft={draft} state={live} getName={getName} onSave={applyEvent} onClose={close} error={actionError} />
            )}

            {panel === "transfer" && (
              <form onSubmit={submitTransfer} className={styles.modalSimple}>
                <div className={styles.modalTitle}><h2>点数移動</h2><button type="button" className={styles.toolbarButton} onClick={close}>閉じる</button></div>
                <label className="block space-y-1">
                  <span className="text-sm text-gray-500">支払う人</span>
                  <select value={payer} onChange={(e) => setPayer(e.target.value)} className="w-full rounded-lg border border-[#444444] p-3">
                    {draft.order.map((memberId) => <option key={memberId} value={memberId}>{seatWind(draft, live, memberId)} · {getName(memberId)}</option>)}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-sm text-gray-500">受け取る人</span>
                  <select value={receiver} onChange={(e) => setReceiver(e.target.value)} className="w-full rounded-lg border border-[#444444] p-3">
                    {draft.order.map((memberId) => <option key={memberId} value={memberId}>{seatWind(draft, live, memberId)} · {getName(memberId)}</option>)}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-sm text-gray-500">移動する点数（例：8000）</span>
                  <input type="text" inputMode="numeric" autoComplete="off" value={amount}
                    onChange={(e) => { setAmount(e.target.value); setTransferError(""); }} placeholder="8000" className="w-full rounded-lg border border-[#444444] p-3 text-lg tabular-nums" />
                </label>
                {transferError && <p role="alert" className="text-sm text-[#fb7185]">{transferError}</p>}
                <button type="submit" className={`${styles.modalAction} ${styles.primary}`}>反映</button>
              </form>
            )}

            {panel === "history" && (
              <div className={styles.wizard} style={{ gridTemplateRows: "auto minmax(0, 1fr)" }}>
                <div className={styles.modalTitle}>
                  <h2>対局履歴（{draft.history.length}件）</h2>
                  <button type="button" className={styles.toolbarButton} onClick={close}>閉じる</button>
                </div>
                <div className={styles.historyList}>
                  {live.records.length === 0 ? <p className="p-4 text-center text-sm text-gray-500">まだ記録はありません。</p> : (
                    <ol>
                      {[...live.records].reverse().map((record, index) => (
                        <li key={draft.history.length - index} className="space-y-1 border-b border-[#333333] px-2 py-3 text-sm last:border-b-0">
                          <p className="text-xs text-gray-500">{record.roundLabel} · {record.honba}本場</p>
                          <p className="break-words font-semibold">{describeRecord(record)}</p>
                          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
                            {draft.order.filter((id) => record.deltas[id] !== 0).map((id) => (
                              <span key={id}>{getName(id)} <span className={scoreColor(record.deltas[id])}>{signed(record.deltas[id])}</span></span>
                            ))}
                            {record.depositChange !== 0 && <span>供託 {signed(record.depositChange)}</span>}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            )}

            {panel === "rules" && (
              <section className={styles.modalSimple}>
                <div className={styles.modalTitle}>
                  <h2>点数計算ルール</h2>
                  <button type="button" className={styles.toolbarButton} onClick={() => openPanel("menu")}>戻る</button>
                </div>
                <RuleSummary rules={draft.rules} />
                <p className={styles.wizardHelp}>対戦ルール変更から設定できます。開始済みの対局には開始時のルールを使用します。</p>
                {actionError && <p role="alert" className="text-sm text-[#fb7185]">{actionError}</p>}
              </section>
            )}

            {panel === "menu" && (
              <section className={styles.matchMenu}>
                <div className={styles.menuHeader}>
                  <div><h2>対局メニュー</h2><span>{round} · {live.honba}本場</span></div>
                  <button type="button" className={styles.menuClose} aria-label="閉じる" onClick={close}>×</button>
                </div>

                <div className={styles.menuGroup}>
                  <h3>対局情報・操作</h3>
                  <div className={styles.menuRows}>
                    <button type="button" className={styles.menuRow} onClick={() => openPanel("history")}>
                      <span className={styles.menuIcon} aria-hidden="true">≡</span><span className={styles.menuLabel}><strong>対局履歴</strong><small>局ごとの記録を確認</small></span><span className={styles.menuChevron} aria-hidden="true">›</span>
                    </button>
                    <button type="button" className={styles.menuRow} onClick={() => openPanel("rules")}>
                      <span className={styles.menuIcon} aria-hidden="true">⚙</span><span className={styles.menuLabel}><strong>対局進行ルール</strong><small>切り上げ満貫・飛び終了など</small></span><span className={styles.menuChevron} aria-hidden="true">›</span>
                    </button>
                    <button type="button" className={styles.menuRow} disabled={!!live.endReason || !syncReady} onClick={openTransfer}>
                      <span className={styles.menuIcon} aria-hidden="true">±</span><span className={styles.menuLabel}><strong>点数移動（修正）</strong></span><span className={styles.menuChevron} aria-hidden="true">›</span>
                    </button>
                  </div>
                </div>

                <div className={styles.menuGroup}>
                  <h3>立直音楽</h3>
                  <div className={styles.menuRows}>
                    {music.enabled ? <button type="button" role="switch" aria-checked={!music.muted} className={styles.menuRow} onClick={music.toggleMute}>
                      <span className={styles.menuIcon} aria-hidden="true">♪</span><span className={styles.menuLabel}><strong>立直音楽</strong><small>{music.playing ? `再生中：${getName(music.playing.member_id)} · ${music.playing.title}` : "この対局での再生"}</small></span><span className={`${styles.menuSwitch} ${!music.muted ? styles.menuSwitchOn : ""}`}>{music.muted ? "OFF" : "ON"}</span>
                    </button> : <div className={styles.menuRow}><span className={styles.menuIcon} aria-hidden="true">♪</span><span className={styles.menuLabel}><strong>立直音楽</strong><small>{music.loading ? "読み込み中…" : music.failed ? "読み込めませんでした" : "ホームの設定で変更できます"}</small></span><span className={styles.menuSwitch}>OFF</span></div>}
                    {music.blocked && <button type="button" className={styles.menuRow} onClick={music.retry}><span className={styles.menuLabel}><strong>音楽を再生する</strong></span><span className={styles.menuChevron}>›</span></button>}
                  </div>
                  {music.failed && music.enabled && <p className={styles.menuMessage}>一部の音楽を読み込めませんでした。</p>}
                </div>

                <div className={styles.menuGroup}>
                  <div className={styles.menuGroupHeader}>
                    <h3>終了・中断</h3>
                    <span role="status" className={syncReady ? styles.menuSaved : styles.menuSyncing}>{syncReady ? "✓ 保存済み" : cloudStatus}</span>
                  </div>
                  {!syncReady && <button type="button" className={styles.menuRetry} disabled={cloudBusy} onClick={retryCloud}>クラウド保存を再試行</button>}
                  <button type="button" className={`${styles.menuRow} ${styles.menuFinish}`} disabled={!syncReady}
                    onClick={() => openFinish(live.endReason ? "automatic" : "manual")}>
                    <span className={styles.menuIcon} aria-hidden="true">✓</span><span className={styles.menuLabel}><strong>{live.endReason ? "対戦終了・成績保存" : "途中終了"}</strong><small>{live.endReason ? END_REASON_LABELS[live.endReason] : "現在の点数で成績を確定する"}</small></span><span className={styles.menuChevron} aria-hidden="true">›</span>
                  </button>
                  {syncReady ? <Link href={`${matchPath}/record`} className={`${styles.menuRow} ${styles.menuSeparate}`}><span className={styles.menuIcon} aria-hidden="true">Ⅱ</span><span className={styles.menuLabel}><strong>中断して戻る</strong><small>下書きを保持して後から再開</small></span><span className={styles.menuChevron} aria-hidden="true">›</span></Link> :
                    <button type="button" className={`${styles.menuRow} ${styles.menuSeparate}`} disabled><span className={styles.menuLabel}><strong>中断して戻る</strong><small>クラウド保存待ち</small></span></button>}
                </div>

                <button type="button" className={styles.menuDiscard} disabled={!syncReady} onClick={reset}>記録を破棄して座席設定へ</button>
                {actionError && <p role="alert" className="text-sm text-[#fb7185]">{actionError}</p>}
              </section>
            )}
          </LiveOverlay>
        )}
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen max-w-lg p-4">
      <Link href={`${matchPath}/record`} className="mb-5 inline-block text-sm text-purple-700">
        ← 記録方法へ戻る
      </Link>

      {loading ? (
        <p className="text-gray-500" role="status">対戦情報を読み込み中...</p>
      ) : cloudConflict ? (
        <section className="space-y-3 rounded-xl border border-[#785e39] bg-[#211b13] p-4">
          <h1 className="text-xl font-bold">別の端末で記録が更新されました</h1>
          <p className="text-sm leading-relaxed text-[#eacb83]">古い記録でクラウドを上書きしないように操作を停止しました。この端末の記録は保持しています。最新記録を読み込む前に、必要ならバックアップを保存してください。</p>
          <button type="button" className={styles.modalAction} onClick={downloadLocalBackup}>端末内の記録をバックアップ（JSON）</button>
          <button type="button" className={`${styles.modalAction} ${styles.primary}`} onClick={confirmReload}>クラウドの最新記録を読み込む</button>
          {cloudMessage && <p role="alert" className="text-sm text-[#fb7185]">{cloudMessage}</p>}
        </section>
      ) : error ? (
        <section className="rounded-xl border border-[#6a353b] bg-[#201416] p-4">
          <p role="alert" className="text-sm text-[#fb7185]">{error}</p>
          <button type="button" className="mt-3 rounded-lg border border-gray-300 px-4 py-2 text-sm" onClick={() => window.location.reload()}>再読み込み</button>
        </section>
      ) : !draft || !live ? (
        <div className="space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-2xl font-bold">座席設定</h1>
              <button type="button" className={styles.diceToolbarButton} onClick={() => setPanel("dice")} aria-label="サイコロを開く">
                <span aria-hidden="true" className={styles.diceToolbarMark}>⚄</span> サイコロ
              </button>
            </div>
            <p className="mt-2 text-sm text-gray-500">東席が起家です。実際の座席に合わせて設定してください。</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-[#333333] bg-[#141414] p-4">
              <div className="text-xs text-gray-500">人数</div>
              <div className="mt-1 text-lg font-bold">{members.length === 3 ? "三人麻雀" : "四人麻雀"}</div>
            </div>
            <div className="rounded-xl border border-[#333333] bg-[#141414] p-4">
              <div className="text-xs text-gray-500">持ち点</div>
              <div className="mt-1 text-lg font-bold tabular-nums">{startPoint.toLocaleString("ja-JP")} 点</div>
            </div>
          </div>

          <section className="rounded-2xl border border-[#365c42] bg-[#141414] p-4">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="font-bold">参加メンバー</h2>
              <button type="button" onClick={shuffleSeats} className="rounded-lg border border-[#365c42] px-3 py-2 text-sm font-bold text-[#a7dfb8]">
                ランダム配置
              </button>
            </div>
            <div className="space-y-3">
              {order.map((memberId, index) => (
                <label key={index} className="flex items-center gap-3">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg border text-lg font-bold ${index === 0 ? "border-[#86c99d] bg-[#193b29] text-[#a7dfb8]" : "border-[#444444] bg-[#202020]"}`}>
                    {WINDS[index]}
                  </span>
                  <select aria-label={`${WINDS[index]}席のメンバー`} value={memberId}
                    onChange={(e) => swapSeat(index, Number(e.target.value))}
                    className="min-w-0 flex-1 rounded-lg border border-[#444444] p-3 font-semibold">
                    {members.map((member) => (
                      <option key={member.id} value={member.id}>{member.name}</option>
                    ))}
                  </select>
                  <span className="w-9 shrink-0 text-center text-xs text-[#a7dfb8]">{index === 0 ? "起家" : ""}</span>
                </label>
              ))}
            </div>
            <p className="mt-4 text-xs leading-relaxed text-gray-500">別の座席のメンバーを選ぶと、2人の座席が入れ替わります。</p>
          </section>

          <section className="space-y-4 rounded-xl border border-[#333333] bg-[#141414] p-4">
            <h2 className="font-bold">点数計算ルール</h2>
            <RuleSummary rules={rules} compact />
            <Link href={`${matchPath}/settings`} className="block text-sm font-semibold text-[#a7dfb8]">対戦ルール変更</Link>
          </section>

          {storageMessage && <p role="status" className="text-sm text-[#fbbf24]">{storageMessage}</p>}
          {cloud?.dirty && <div className="space-y-2 rounded-xl border border-[#785e39] p-3 text-sm text-[#eacb83]">
            <p role="status">{cloudStatus} {cloudMessage}</p>
            <button type="button" className={styles.modalAction} disabled={cloudBusy} onClick={retryCloud}>クラウド保存を再試行</button>
          </div>}
          <button type="button" onClick={begin} disabled={!syncReady} className="w-full rounded-xl bg-[#267344] py-4 font-bold text-white disabled:opacity-50">
            対局を開始
          </button>
          <p className="text-center text-xs leading-relaxed text-gray-500">対局中の記録はクラウドと端末に自動保存します。終了時に最終成績と局ごとの記録を登録します。</p>
        </div>
      ) : null}
      {!loading && !error && !cloudConflict && panel === "dice" && (
        <LiveOverlay title="サイコロ" onClose={() => setPanel(null)}>
          <DiceRoller controller={diceController} onClose={() => setPanel(null)} />
        </LiveOverlay>
      )}
    </main>
  );
}
