"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import AutoFitName from "@/components/AutoFitName";
import { supabase } from "@/lib/supabase";
import type { LiveResultPayload, LiveRoundRecord } from "@/lib/live-results";
import { ABORTIVE_DRAW_LABELS, END_REASON_LABELS } from "@/lib/live-mahjong";
import type { WinEvent, WinBreakdown } from "@/lib/live-mahjong";

import { summarizeLiveGame } from "@/lib/play-style-stats";

type Member = { id: number; name: string; color: string };
type Details = { matchId: number; gameNumber: number; payload: LiveResultPayload; members: Member[]; changed: boolean };
const colors = ["#60a5fa", "#fbbf24", "#4ade80", "#f472b6"];
const fmt = (n: number) => n.toLocaleString("ja-JP", { maximumFractionDigits: 3 });
const signed = (n: number) => (n > 0 ? "+" : "") + fmt(n);
const valueColor = (n: number) => n > 0 ? "text-score-positive" : n < 0 ? "text-score-negative" : "";
const card = "rounded-2xl border border-[#333333] bg-white p-3 shadow-sm";
function winsOf(round: LiveRoundRecord): { win: WinEvent; score: WinBreakdown | undefined }[] {
  const record = round.result;
  if (record.event.type === "win") return [{ win: record.event, score: record.win }];
  if (record.event.type === "multiWin") return record.event.wins.map((win, i) => ({ win, score: record.wins?.[i] }));
  return [];
}

function PointChart({ data, name }: { data: LiveResultPayload; name: (id: number) => string }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const order = data.draft.order;
  const startPoints = data.rounds[0]?.startPoints ?? Object.fromEntries(order.map((id) => [id, data.draft.startPoint]));
  const snapshots = [startPoints, ...data.rounds.map((r) => r.endPoints)];
  const labels = ["開始", ...data.rounds.map((r) => `${r.label} ${r.honba}本場`)];
  if (data.finishMode === "manual") { snapshots.push(data.finalPoints); labels.push("途中終了"); }
  else if (data.remainingDeposits > 0) { snapshots.push(data.finalPoints); labels.push("供託清算"); }
  const values = snapshots.flatMap((p) => Object.values(p));
  const low = Math.floor(Math.min(...values) / 10000) * 10000;
  const high = Math.max(low + 10000, Math.ceil(Math.max(...values) / 10000) * 10000);
  const x = (i: number) => 45 + 280 * i / (snapshots.length - 1);
  const y = (v: number) => 12 + 148 * (high - v) / (high - low);
  const visible = order.filter((id) => !hidden.includes(id));
  const tick = Math.max(1, Math.ceil((snapshots.length - 1) / 6));
  return (
    <section className={card}>
      <h2 className="mb-3 font-bold">持ち点の推移</h2>
      <div className="flex flex-wrap gap-2">
        {order.map((id, i) => <button type="button" key={id} aria-pressed={!hidden.includes(id)}
          onClick={() => setHidden((old) => old.includes(id) ? old.filter((v) => v !== id) : [...old, id])}
          className={`rounded-full border px-2 py-1 text-xs font-bold ${hidden.includes(id) ? "opacity-40" : ""}`}
          style={{ borderColor: colors[i], color: colors[i] }}>{name(id)}</button>)}
      </div>
      <svg role="img" aria-label="局ごとの持ち点の推移" viewBox="0 0 340 190" className="mt-3 w-full">
        {Array.from({length: 5}, (_, i) => low + (high - low) * i / 4).map((v) =>
          <g key={v}><line x1="45" x2="325" y1={y(v)} y2={y(v)} stroke="#424242" />
            <text x="41" y={y(v)+3} fill="#a1a1aa" textAnchor="end" fontSize="9">{fmt(v)}</text></g>)}
        {labels.map((label, i) => (i === 0 || i === snapshots.length - 1 || i % tick === 0) &&
          <text key={i} x={x(i)} y="179" textAnchor="middle" fill="#a1a1aa" fontSize="9">{i === 0 ? label : (i === snapshots.length - 1 && (data.finishMode === "manual" || data.remainingDeposits > 0) ? (data.finishMode === "manual" ? "終了" : "清算") : i + "局")}</text>)}
        {selected !== null && <line x1={x(selected)} x2={x(selected)} y1="12" y2="160" stroke="#999" strokeDasharray="3 4" />}
        {visible.map((id) => <g key={id}>
          <polyline points={snapshots.map((p, i) => `${x(i)},${y(p[id])}`).join(" ")} fill="none" stroke={colors[order.indexOf(id)]} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"/>
          {selected !== null && <circle cx={x(selected)} cy={y(snapshots[selected][id])} r="3.5" fill={colors[order.indexOf(id)]} />}
        </g>)}
        {snapshots.map((_, i) => <rect key={i} x={x(i)-140/(snapshots.length-1)} width={280/(snapshots.length-1)} y="0" height="170" fill="transparent" onClick={() => setSelected((n) => n === i ? null : i)} />)}
      </svg>
      <label className="flex items-center gap-2 text-xs text-gray-500">
        <span className="shrink-0">表示する局</span>
        <select className="min-w-0 flex-1 rounded border border-[#43544a] p-2" value={selected ?? ""} onChange={(e) => setSelected(e.target.value === "" ? null : Number(e.target.value))}>
          <option value="">選択なし</option>{labels.map((label, i) => <option key={i} value={i}>{i > 0 ? i + "：" : ""}{label}</option>)}
        </select>
      </label>
      {selected !== null && <div className="mt-2 grid gap-1 text-center" style={{gridTemplateColumns:`repeat(${order.length}, minmax(0, 1fr))`}}>
        {order.map((id, i) => <div key={id} className="min-w-0"><div style={{color:colors[i]}}><AutoFitName name={name(id)} maxSize={12}/></div><p className="text-xs font-bold tabular-nums">{fmt(snapshots[selected][id])}</p></div>)}
      </div>}
    </section>
  );
}

function HandStats({ data, name }: { data: LiveResultPayload; name: (id: number) => string }) {
  const valid = data.rounds.filter((r) => r.result.event.type !== "chombo");
  const n = valid.length;
  const draws = valid.filter((r) => r.result.event.type === "draw");
  const pct = (count: number, total: number) => total ? (count / total * 100).toFixed(1) + "%" : "—";
  const stats = data.draft.order.map((id) => {
    const won = valid.flatMap((r) => winsOf(r).filter((w) => w.win.winner === id));
    const dealin = valid.filter((r) => winsOf(r).some((w) => w.win.loser === id)).length;
    const riichi = valid.filter((r) => r.riichi.includes(id)).length;
    const called = valid.filter((r) => r.called.includes(id)).length;
    const tenpai = draws.filter((r) => r.result.event.type === "draw" && r.result.event.tenpai.includes(id)).length;
    const maximum = summarizeLiveGame(data, id, data.draft.order.length)?.maxDealerRepeats;
    return { id, values: [String(n), String(won.length), pct(won.length, n), String(dealin), pct(dealin, n),
      pct(riichi,n), pct(called,n), pct(tenpai,draws.length),
      won.length ? fmt(won.reduce((sum,w) => sum+(w.score?.handPoints ?? 0),0)/won.length) : "—", maximum == null ? "—" : maximum + "回"] };
  });
  const rows = ["対象局数","和了回数","和了率","放銃回数","放銃率","立直率","副露率","荒牌流局時聴牌率","平均和了打点","最高連荘数"];
  return <section className={card}><h2 className="mb-3 font-bold">メンバー別成績</h2>
    <table className="w-full table-fixed text-center text-xs tabular-nums">
      <thead className="bg-purple-100"><tr><th className="w-[26%] py-2 text-left pl-1">項目</th>{stats.map((p) => <th key={p.id} className="p-1"><AutoFitName name={name(p.id)} maxSize={12}/></th>)}</tr></thead>
      <tbody>{rows.map((label, i) => <tr key={label} className="border-b border-gray-200 last:border-0"><th className="py-2 text-left font-normal">{label}</th>{stats.map((p) => <td key={p.id} className="py-2 font-medium">{p.values[i]}</td>)}</tr>)}</tbody>
    </table><p className="mt-2 text-xs text-gray-500">チョンボ局を率の分母から除外。聴牌率は荒牌流局のみ。取り消した立直・副露は数えません。平均打点は本場・供託を含みません。</p>
  </section>;
}

export default function GameDetailPage() {
  const { id } = useParams<{id: string}>();
  const [detail, setDetail] = useState<Details | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setDetail(null);
    (async () => {
      try {
        const gameId = Number(id);
        if (!Number.isSafeInteger(gameId) || gameId <= 0) throw new Error("対局IDが正しくありません");
        const {data: auth, error: authError} = await supabase.auth.getUser();
        if (authError || !auth.user) throw new Error("ログインしてください");
        const {data: game, error: gameError} = await supabase.from("games").select("id,match_id,game_number").eq("id",gameId).single();
        if (gameError || !game) throw new Error("対局が見つかりません");
        const {data: row, error: rowError} = await supabase.from("game_live_records").select("payload").eq("game_id",gameId).eq("user_id",auth.user.id).maybeSingle();
        if (rowError) throw new Error("局履歴を取得できませんでした");
        const payload = row?.payload as LiveResultPayload | undefined;
        if (!payload || payload.version !== 1 || !Array.isArray(payload.rounds) || (!payload.rounds.length && payload.finishMode !== "manual") || !Array.isArray(payload.draft?.order) || !Array.isArray(payload.results)) throw new Error("この対局には局ごとの記録がありません");
        const {data: members, error: membersError} = await supabase.from("members").select("id,name,color").in("id",payload.draft.order).eq("user_id",auth.user.id);
        if (membersError) throw new Error("メンバー情報を取得できませんでした");
        const {data: results, error: resultsError} = await supabase.from("game_results").select("member_id, raw_score, rank, final_score, chip").eq("game_id",gameId);
        if (resultsError) throw new Error("最終成績を取得できませんでした");
        const changed = (results?.length ?? 0) !== payload.results.length || payload.results.some((r) => !(results ?? []).some((v) =>
          v.member_id === r.memberId && Number(v.raw_score) === r.rawScore && Number(v.rank) === r.rank && Math.abs(Number(v.final_score)-r.finalScore) < 0.001 && Number(v.chip) === r.chip));
        if (active) setDetail({matchId:game.match_id, gameNumber:game.game_number, payload, members:members ?? [], changed});
      } catch (e) { if (active) setError(e instanceof Error ? e.message : "読み込みに失敗しました"); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [id]);
  if (loading) return <main className="min-h-screen p-4">読み込み中...</main>;
  if (!detail) return <main className="min-h-screen p-4"><Link href="/" className="text-sm text-gray-500">← ホームへ戻る</Link><p className="mt-4">{error}</p></main>;
  const {payload, members} = detail;
  const name = (id: number) => members.find((m) => m.id === id)?.name ?? "メンバー";
  const roundSummary = (r: LiveRoundRecord) => {
    const e = r.result.event;
    if (e.type === "abortiveDraw") return "途中流局 · " + ABORTIVE_DRAW_LABELS[e.reason];
    if (e.type === "draw") return e.tenpai.length ? "流局 · 聴牌 " + e.tenpai.map(name).join("、") : "流局 · 全員不聴";
    if (e.type === "chombo") return name(e.memberId) + " チョンボ";
    return winsOf(r).map(({win,score}) => `${name(win.winner)} ${win.method === "ron" ? "ロン（" + name(win.loser!) + " 放銃）" : "ツモ"} ${score?.title ?? ""}`).join(" / ");
  };
  return <main className="mx-auto min-h-screen max-w-2xl bg-gray-100 p-4">
    <Link href={`/matches/${detail.matchId}`} className="mb-4 inline-block text-sm text-purple-700">← 対戦詳細へ戻る</Link>
    <h1 className="mb-1 text-2xl font-bold">{detail.gameNumber}回目の詳細</h1>
    <p className="mb-5 text-sm text-gray-500">{payload.rounds.length}局の記録</p>
    {payload.finishMode === "manual" && <p className="mb-4 rounded-lg border border-[#785b35] p-3 text-sm text-[#fbbf24]">途中終了：完了した局のみを和了率・放銃率などの集計対象としています。</p>}
    {payload.endReason && <p className="mb-4 text-sm text-gray-500">終了理由：{END_REASON_LABELS[payload.endReason]}</p>}
    {detail.changed && <p className="mb-4 rounded-lg border border-[#785b35] p-3 text-sm text-[#fbbf24]">最終成績は保存後に編集されています。以下は対局時に記録された履歴です。</p>}
    <div className="space-y-4">
      <PointChart data={payload} name={name}/>
      <HandStats data={payload} name={name}/>
      <section className={card}>
        <h2 className="mb-3 font-bold">局別結果</h2>
        <div className="space-y-3">
          {payload.rounds.map((r) => <details key={r.number} className="rounded-xl border border-[#43544a] p-3">
            <summary className="cursor-pointer text-sm font-bold">
              {r.number}局目 · {r.label} {r.honba}本場
              <span className="mt-1 block text-xs font-normal text-gray-500">{roundSummary(r)}</span>
              <div className="mt-2 grid gap-1 text-center" style={{gridTemplateColumns:`repeat(${payload.draft.order.length}, minmax(0,1fr))`}}>
                {payload.draft.order.map((id) => <div key={id}><AutoFitName name={name(id)} maxSize={12}/><p className={`text-xs font-bold ${valueColor(r.endPoints[id]-r.startPoints[id])}`}>{signed(r.endPoints[id]-r.startPoints[id])}</p></div>)}
              </div>
            </summary>
            <div className="mt-3 space-y-2 border-t border-[#43544a] pt-3 text-xs">
              <p>立直：{r.riichi.map(name).join("、") || "なし"}</p>
              <p>副露：{r.called.map(name).join("、") || "なし"}</p>
              <p>供託：{r.startDeposits}本 → {r.endDeposits}本</p>
              {payload.draft.order.map((id) => <div key={id} className="flex justify-between gap-2 border-b border-[#333333] py-1"><span className="min-w-0 break-all">{name(id)}</span><span className="shrink-0 tabular-nums">{fmt(r.startPoints[id])} → {fmt(r.endPoints[id])}点</span></div>)}
            </div>
          </details>)}
          {payload.rounds.length === 0 && <p className="text-sm text-gray-500">完了した局はありません。</p>}
          {!!payload.unfinishedEvents?.length && <details className="rounded-xl border border-[#43544a] p-3">
            <summary className="cursor-pointer text-sm font-bold">途中終了した局の記録</summary>
            <div className="mt-2 space-y-2 text-xs">
              {!!payload.refundedRiichi?.length && <p>立直棒返却：{payload.refundedRiichi.map(name).join("、")}</p>}
              {payload.unfinishedEvents.map((r,i) => <div key={i} className="rounded border border-[#333] p-2">
                <p>{r.event.type === "transfer" ? name(r.event.from) + " → " + name(r.event.to) + " " + fmt(r.event.amount) + "点" :
                  "memberId" in r.event ? name(r.event.memberId) + " " + ({riichi:"立直",riichiCancel:"立直取り消し",call:"副露",callCancel:"副露取り消し",chombo:"チョンボ"} as Record<string,string>)[r.event.type] : "局結果"}</p>
              </div>)}
            </div>
          </details>}
          {!!payload.remainingDeposits && <p className="text-xs text-gray-500">終了時の残り供託：{name(payload.depositRecipient!)} に +{fmt(payload.remainingDeposits*1000)}点</p>}
        </div>
      </section>
    </div>
  </main>;
}
