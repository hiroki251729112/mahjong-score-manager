"use client";

import type { Dispatch, SetStateAction } from "react";
import { ABORTIVE_DRAW_LABELS, availableAbortiveDraws, END_TARGET_OPTIONS } from "@/lib/live-mahjong";
import type { LiveRules } from "@/lib/live-mahjong";

export function LiveMatchRuleControls({ rules, setRules, count, returnPoint }: {
  rules: LiveRules;
  setRules: Dispatch<SetStateAction<LiveRules>>;
  count: number;
  returnPoint: number;
}) {
  return (
    <section className="rounded-xl bg-white p-4 shadow">
      <div className="mb-4 flex items-center gap-3"><div className="h-8 w-2 bg-purple-700" /><h2 className="text-xl font-bold">対局進行ルール</h2></div>
      <div className="space-y-4">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>飛び終了<span className="mt-1 block text-xs text-gray-500">局終了時に誰かが0点未満なら終了（箱下清算とは別）</span></span>
          <input type="checkbox" checked={rules.tobi === true} onChange={(e) => setRules((r) => ({ ...r, tobi: e.target.checked }))} className="h-5 w-5 shrink-0 accent-[#267344]" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>切り上げ満貫（30符4翻・60符3翻）</span>
          <input type="checkbox" checked={rules.kiriage} onChange={(e) => setRules((r) => ({ ...r, kiriage: e.target.checked }))} className="h-5 w-5 shrink-0 accent-[#267344]" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            数え役満
            <span className="mt-1 block text-xs text-gray-500">
              13翻以上を{rules.countedYakuman ? "役満" : "三倍満"}として計算
            </span>
          </span>
          <input type="checkbox" checked={rules.countedYakuman} onChange={(e) => setRules((r) => ({ ...r, countedYakuman: e.target.checked }))} className="h-5 w-5 shrink-0 accent-[#267344]" />
        </label>
        {count === 4 && (
          <button type="button" onClick={() => setRules((r) => ({ ...r, kiriage: true, countedYakuman: false }))}
            className="w-full rounded-lg border border-[#365c42] px-3 py-2.5 text-sm font-semibold text-[#a7dfb8]">
            Mリーグの点数計算方式を適用
          </button>
        )}
        {count === 3 && (
          <>
            <p className="text-xs leading-relaxed text-gray-500">三人麻雀はツモ損ありで計算します。</p>
            <label className="block space-y-1 text-sm">
              <span>1本場の加算（ロン / ツモ1人あたり）</span>
              <select value={`${rules.honbaRon}:${rules.honbaTsumo}`} onChange={(e) => {
                const [honbaRon, honbaTsumo] = e.target.value.split(":").map(Number);
                setRules((r) => ({ ...r, honbaRon, honbaTsumo }));
              }} className="w-full rounded-lg border border-[#444444] p-3">
                <option value="300:100">300点 / 100点</option>
                <option value="200:100">200点 / 100点</option>
                <option value="1000:500">1000点 / 500点</option>
                <option value="1000:1000">1000点 / 1000点</option>
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span>ノーテン罰符（合計）</span>
              <select value={rules.notenTotal} onChange={(e) => setRules((r) => ({ ...r, notenTotal: Number(e.target.value) }))} className="w-full rounded-lg border border-[#444444] p-3">
                <option value={2000}>2000点</option><option value={3000}>3000点</option><option value={4000}>4000点</option>
              </select>
            </label>
          </>
        )}
        <div className="space-y-3 border-t border-gray-300 pt-4">
          <h3 className="text-sm font-bold">途中流局</h3>
          {availableAbortiveDraws(count).map(reason => (
            <label key={reason} className="flex items-center justify-between gap-3 text-sm">
              <span>{ABORTIVE_DRAW_LABELS[reason]}</span>
              <input type="checkbox" checked={rules.abortiveDraws?.includes(reason) ?? false}
                onChange={e => setRules(r => ({ ...r, abortiveDraws: availableAbortiveDraws(count).filter(value =>
                  value === reason ? e.target.checked : r.abortiveDraws?.includes(value)) }))}
                className="h-5 w-5 shrink-0 accent-[#267344]" />
            </label>
          ))}
          <p className="text-xs leading-relaxed text-gray-500">有効にした途中流局を局終了時に選択できます。親は連荘、本場＋1、供託持ち越し、ノーテン罰符なしで進行します。</p>
        </div>
        <div className="border-t border-gray-300 pt-4">
          <label className="block space-y-2 text-sm">
            <span className="font-bold">終了基準点</span>
            <select
              value={rules.endTargetMode === "fixed" ? String(rules.endTarget) : "return"}
              onChange={(e) => {
                const value = e.target.value;
                setRules((previous) => ({
                  ...previous,
                  endTargetMode: value === "return" ? "return" : "fixed",
                  endTarget: value === "return" ? undefined : Number(value),
                }));
              }}
              className="w-full rounded-lg border border-[#444444] p-3 font-semibold"
            >
              <option value="return">
                返し点と同じ{Number.isFinite(returnPoint) && returnPoint > 0 ? `（${returnPoint.toLocaleString("ja-JP")}点）` : ""}
              </option>
              {END_TARGET_OPTIONS.map((points) => (
                <option key={points} value={points}>{points.toLocaleString("ja-JP")}点</option>
              ))}
            </select>
          </label>
          <p className="mt-2 text-xs leading-relaxed text-gray-500">
            南の最終局で全員が基準点未満のまま親が流れると西入、西の最終局でも同じ条件なら北入します。西入・北入中は局終了時に基準点へ到達すると終了し、北の最終局で親が流れた場合も終了します。
          </p>
          <p className="mt-1 text-xs text-gray-500">設定の変更は次の対局開始時から適用されます。</p>
        </div>
      </div>
    </section>
  );
}

