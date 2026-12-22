"use client";

import { useState } from "react";
import { createLiveResult, settlementBeforeDeposits } from "@/lib/live-results";
import type { FinalSettings, LiveResultPayload, PendingLiveSave, FinishMode } from "@/lib/live-results";
import { END_REASON_LABELS } from "@/lib/live-mahjong";
import type { LiveDraft, LiveState } from "@/lib/live-mahjong";
import styles from "./live.module.css";

export function LiveFinishForm({ draft, state, settings, getName, mode, pending, saving, error, canReturn, syncReady, syncBusy, syncMessage, onSyncRetry, onBack, onSave }: {
  draft: LiveDraft;
  state: LiveState;
  settings: FinalSettings;
  getName: (id: number) => string;
  mode: FinishMode;
  pending: PendingLiveSave | null;
  saving: boolean;
  error: string;
  canReturn: boolean;
  syncReady: boolean;
  syncBusy: boolean;
  syncMessage: string;
  onSyncRetry: () => void;
  onBack: () => void;
  onSave: (payload: LiveResultPayload) => void;
}) {
  const [chips, setChips] = useState<Record<number, number>>({});
  const settlement = settlementBeforeDeposits(draft, state, mode);
  const leaders = settlement.leaders;
  const [recipient, setRecipient] = useState<number | null>(leaders[0] ?? null);
  let payload: LiveResultPayload | null = pending?.payload ?? null;
  let previewError = "";
  if (!payload) {
    try { payload = createLiveResult(draft, settings, chips, recipient, mode); }
    catch (e) { previewError = e instanceof Error ? e.message : "成績を計算できませんでした。"; }
  }
  const locked = saving || !!pending;
  const chipEnabled = (payload?.settings ?? settings).tip !== "なし";
  const fmt = (n: number) => Number(n.toFixed(3)).toLocaleString("ja-JP");
  const signed = (n: number) => (n > 0 ? "+" : "") + fmt(n);
  return (
    <section className={styles.wizard}>
      <header className={styles.modalTitle}>
        <h2>{mode === "automatic" ? "対戦終了・結果確認" : "途中終了・結果確認"}</h2>
        <button type="button" className={styles.toolbarButton} disabled={saving || (!!pending && !canReturn)} onClick={onBack}>戻る</button>
      </header>
      <div className={styles.wizardBody} style={{ justifyContent: "safe start" }}>
        {pending && <p className="rounded-lg border border-[#635935] p-3 text-sm text-[#eacb83]">
          保存内容を保持しています。通信が途切れた場合も、同じ内容で再試行すれば二重登録されません。
        </p>}
        {settlement.deposits > 0 && !pending && (
          <label className="block space-y-2 rounded-xl border border-[#43544a] p-3 text-sm">
            <span>残り供託 {fmt(settlement.deposits * 1000)}点の受取人</span>
            <select className="w-full rounded-lg border border-[#43544a] bg-[#101411] p-3"
              value={recipient ?? ""} onChange={(e) => setRecipient(Number(e.target.value))}>
              {leaders.map((id) => <option key={id} value={id}>{getName(id)}</option>)}
            </select>
            <span className="block text-xs text-[#aab7ad]">トップに加算して清算します。同点の場合は受取人を選択できます。</span>
          </label>
        )}
        {payload ? (
          <>
            <div className="rounded-xl border border-[#43544a] p-3 text-sm text-[#b7d8bd]">
              {payload.endReason && <p className="font-bold">{END_REASON_LABELS[payload.endReason]}</p>}
              {payload.finishMode === "manual" && <p className="mb-1 font-bold text-[#eacb83]">途中終了：半荘1回分として登録します。未完了の局は局別成績の集計対象外です。</p>}
              {!!payload.refundedRiichi?.length && <p>未完了局の立直棒を返却：{payload.refundedRiichi.map(getName).join("、")}</p>}
              {payload.rounds.length}局の記録 · {fmt(payload.settings.start_point)}点持ち
              {payload.remainingDeposits > 0 && <p>残り供託：{getName(payload.depositRecipient!)} に +{fmt(payload.remainingDeposits * 1000)}点</p>}
            </div>
            <div className="overflow-hidden rounded-xl border border-[#43544a]">
              <table className="w-full table-fixed text-center text-sm tabular-nums">
                <thead className="bg-[#24362a]">
                  <tr><th className="py-2">順位</th><th>名前</th><th>素点</th><th>スコア</th></tr>
                </thead>
                <tbody className="divide-y divide-[#43544a]">
                  {payload.results.map((r) => (
                    <tr key={r.memberId}>
                      <td className="py-3 font-bold">{r.rank}位</td>
                      <td className="break-all px-1 font-semibold">{getName(r.memberId)}</td>
                      <td className={r.rawScore < 0 ? styles.negative : ""}>{fmt(r.rawScore)}</td>
                      <td className={`font-bold ${r.finalScore > 0 ? styles.positive : r.finalScore < 0 ? styles.negative : ""}`}>{signed(r.finalScore)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {payload.settings.bankruptcy === "なし" && Object.values(payload.finalPoints).some((n) => n < 0) &&
              <p className="text-xs text-[#aab7ad]">箱下なしのため、負の持ち点は既存の成績計算と同じく0点として扱います。局履歴には実際の持ち点を残します。</p>}
            {chipEnabled && (
              <div className="space-y-2 rounded-xl border border-[#43544a] p-3">
                <h3 className="font-bold">チップ（任意）</h3>
                {payload.results.map((r) => (
                  <div className="flex items-center justify-between gap-2" key={r.memberId}>
                    <span className="min-w-0 flex-1 break-all text-sm">{getName(r.memberId)}</span>
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={locked} className={styles.toolbarButton} aria-label={`${getName(r.memberId)}のチップを1枚減らす`}
                        onClick={() => setChips((prev) => ({ ...prev, [r.memberId]: (prev[r.memberId] ?? 0) - 1 }))}>−</button>
                      <span className="w-12 text-center font-bold tabular-nums">{signed(r.chip)}</span>
                      <button type="button" disabled={locked} className={styles.toolbarButton} aria-label={`${getName(r.memberId)}のチップを1枚増やす`}
                        onClick={() => setChips((prev) => ({ ...prev, [r.memberId]: (prev[r.memberId] ?? 0) + 1 }))}>＋</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : <p role="alert" className="text-sm text-[#fb7185]">{previewError}</p>}
        {!syncReady && <div className="space-y-2 rounded-lg border border-[#635935] p-3 text-sm text-[#eacb83]">
          <p role="status">{syncBusy ? "途中記録をクラウドに保存中…" : syncMessage || "途中記録の保存を確認してください。"}</p>
          {!syncBusy && <button type="button" className={styles.modalAction} onClick={onSyncRetry}>途中記録の保存を再試行</button>}
        </div>}
        {error && <p role="alert" className="rounded-lg border border-[#814c55] p-3 text-sm text-[#fb7185]">{error}</p>}
      </div>
      <footer className={styles.wizardFooter}>
        <p className={styles.wizardHelp}>最終成績と局ごとの記録をまとめて登録します。</p>
        <button type="button" className={`${styles.modalAction} ${styles.primary}`} disabled={!payload || saving || !syncReady}
          onClick={() => { if (payload) onSave(payload); }}>{saving ? "保存中…" : pending ? "保存を再試行" : "成績を保存して終了"}</button>
      </footer>
    </section>
  );
}
