"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { memberStyle, summarizeDeclarations, summarizeGames, summarizeLiveGame, summarizeRounds } from "@/lib/play-style-stats";
import type { DeclarationSummary, GameLiveSample, PlayerGame, RoundSample } from "@/lib/play-style-stats";

type WindowSize = 10 | 20 | 50 | "all";
const number = (n: number) => Math.round(n).toLocaleString("ja-JP");
const percent = (n: number | null) => n === null ? "—" : (n * 100).toFixed(1) + "%";
const points = (n: number | null) => n === null ? "—" : number(n) + "点";
const signed = (n: number) => (n > 0 ? "+" : "") + n.toLocaleString("ja-JP", {maximumFractionDigits: 1});
const rankColors = ["#70d3ac", "#69a8dc", "#b99b6c", "#f17e89"];
const winColors = ["#38bdf8", "#59bc83", "#b69ae5"];
const panel = "min-w-0 rounded-xl border border-[#303532] bg-[#151816] p-3.5";
const pill = (active: boolean) => "min-w-0 rounded-md px-2 py-2 text-xs font-bold transition " + (active ? "bg-[#267344] text-[#f5fff8]" : "text-[#a6b3aa] hover:bg-[#233129]");

function Heading({ title, right, help }: { title: string; right?: ReactNode; help?: ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#344138] pb-2">
    <div className="flex items-center gap-1">
      <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide text-[#e4f3e9]">
        <span className="h-4 w-[3px] rounded-sm bg-[#80c99c]" />{title}
      </h2>
      {help}
    </div>{right}
  </div>;
}

function StyleHelp() {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = () => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  };
  const close = () => dialog.current?.close();
  const criteria = [
    { axis: "攻", name: "攻撃", color: "#fb7185", description: "直近50局の平均和了打点が高いほど高くなります。" },
    { axis: "防", name: "守備", color: "#75d19a", description: "直近50局の放銃率が低いほど高くなります。" },
    { axis: "速", name: "速攻", color: "#38bdf8", description: "直近50局の和了率が高いほど高くなります。" },
    { axis: "安", name: "安定性", color: "#e5c27a", description: "直近50半荘のラス回避率が高いほど高くなります。" },
  ];
  return <>
    <button type="button" aria-label="スタイル分析の評価基準" aria-haspopup="dialog" aria-controls={id}
      onClick={open} className="grid size-9 shrink-0 place-items-center rounded-full text-[#a7dfb8] hover:bg-[#27372d]">
      <span aria-hidden="true" className="grid size-5 place-items-center rounded-full border border-[#80c99c] text-[13px] font-bold leading-none">?</span>
    </button>
    <dialog ref={dialog} id={id} aria-labelledby={id+"-title"}
      onClick={e=>{if(e.target===e.currentTarget)close();}}
      className="fixed inset-0 m-auto max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-[#486653] bg-[#151816] p-0 text-[#e4f3e9] shadow-2xl backdrop:bg-black/75"
      style={{width:"calc(100% - 2rem)",maxHeight:"calc(100dvh - 2rem)"}}>
      <div className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 border-b border-[#344138] pb-3">
          <h3 id={id+"-title"} className="text-base font-bold">スタイル分析について</h3>
          <button type="button" aria-label="説明を閉じる" onClick={close} className="grid size-9 shrink-0 place-items-center rounded-lg text-xl leading-none text-[#a6b3aa] hover:bg-[#27372d]">×</button>
        </div>
        <div className="divide-y divide-[#303a33]">
          {criteria.map(c=><div key={c.axis} className="flex items-start gap-3 py-3">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#242c27] text-lg font-bold" style={{color:c.color}}>{c.axis}</span>
            <div className="min-w-0">
              <p className="text-sm font-bold" style={{color:c.color}}>{c.name}</p>
              <p className="mt-1 text-sm leading-relaxed text-[#dce7df]">{c.description}</p>
            </div>
          </div>)}
        </div>
        <button type="button" onClick={close} className="mt-4 w-full rounded-xl bg-[#267344] px-4 py-3 text-sm font-bold text-white hover:bg-[#328451]">確認</button>
      </div>
    </dialog>
  </>;
}

function Radar({ style }: { style: ReturnType<typeof memberStyle> }) {
  const at = (i: number, value: number) => {
    const a = i * Math.PI / 2;
    return [112 + 78 * value / 100 * Math.sin(a), 109 - 78 * value / 100 * Math.cos(a)];
  };
  const labels = [[112,19],[205,113],[112,208],[19,113]];
  const complete = style.axes.every(a => a.value !== null);
  return <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] items-center gap-2">
    <dl className="space-y-2">
      {style.axes.map(a => <div key={a.label} className="flex items-center justify-between gap-1">
        <dt className="flex items-center gap-1.5 text-xs sm:text-sm"><span className="grid size-6 shrink-0 place-items-center rounded bg-[#242c27] font-bold" style={{color:a.color}}>{a.label}</span><span className="text-[#bdc8c1]">{a.name}</span></dt>
        <dd className="font-semibold tabular-nums text-[#e3efe6]">{a.value ?? "—"}</dd>
      </div>)}
    </dl>
    <svg viewBox="0 0 224 220" className="mx-auto w-full max-w-[270px]" role="img" aria-label={style.axes.map(a => a.name + (a.value ?? "未集計")).join("、")}>
      {[25,50,75,100].map(n => <polygon key={n} points={style.axes.map((_, i) => at(i,n).join(",")).join(" ")} fill="none" stroke="#39483f" strokeWidth="1"/>)}
      {style.axes.map((_,i) => <line key={i} x1={112} y1={109} x2={at(i,100)[0]} y2={at(i,100)[1]} stroke="#39483f" />)}
      {complete && <polygon points={style.axes.map((a,i) => at(i,a.value!).join(",")).join(" ")} stroke="#81d5a1" strokeWidth="2" fill="#3d8e5a" fillOpacity=".43"/>}
      {style.axes.map((a,i) => <g key={a.label}>
        {a.value !== null && <circle cx={at(i,a.value)[0]} cy={at(i,a.value)[1]} r="3" fill={a.color} stroke="#151816" strokeWidth="1" />}
        <text x={labels[i][0]} y={labels[i][1]} fontSize="13" fontWeight="bold" fill={a.color} textAnchor="middle">{a.label}</text>
      </g>)}
    </svg>
  </div>;
}

function RankTrend({ games, playerCount }: { games: PlayerGame[]; playerCount: number }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const index = games.findIndex(g => g.gameId === selectedId);
  if (!games.length) return <p className="py-9 text-center text-xs text-[#a6b3aa]">順位の記録がありません</p>;
  const left = 29, right = 326, top = 16, bottom = 120;
  const x = (i: number) => games.length === 1 ? (left + right) / 2 : left + (right-left) * i / (games.length-1);
  const y = (rank: number) => top + (bottom-top) * (rank-1) / (playerCount-1);
  const step = Math.max(1, Math.ceil(games.length / 5));
  const labels = Array.from(new Set([0,...games.map((_,i) => i).filter(i => i > 0 && (i+1)%step === 0),games.length-1]));
  const chosen = games[index];
  return <>
    <svg viewBox="0 0 340 150" className="w-full" role="img" aria-label={`直近${games.length}半荘の順位推移。上が1位`}>
      {Array.from({length:playerCount},(_,i) => i+1).map(r => <g key={r}><line x1={left} y1={y(r)} x2={right} y2={y(r)} stroke="#303a33"/><text x={left-5} y={y(r)+4} textAnchor="end" fontSize="10" fill="#a6b3aa">{r}位</text></g>)}
      <polyline points={games.map((g,i) => `${x(i)},${y(g.rank)}`).join(" ")} stroke="#86c99d" strokeWidth="1.65" strokeLinejoin="round" fill="none" />
      {index >= 0 && <line x1={x(index)} x2={x(index)} y1={top} y2={bottom} stroke="#d7e6db" strokeDasharray="3 4"/>}
      {(index >= 0 || games.length === 1) && <circle cx={x(Math.max(index,0))} cy={y(games[Math.max(index,0)].rank)} r="3.5" fill="#e6cf92" stroke="#141414" />}
      {labels.map(i => <text key={i} x={x(i)} y="140" textAnchor="middle" fontSize="9" fill="#a6b3aa">{i+1}</text>)}
      {games.map((g,i) => {
        const cell = games.length === 1 ? (right-left) : (right-left)/(games.length-1);
        const start = i===0 ? left : x(i)-cell/2;
        const end = i===games.length-1 ? right : x(i)+cell/2;
        return <rect key={g.gameId} x={start} y={top-8} width={Math.max(1,end-start)} height={bottom-top+16} fill="transparent" onClick={() => setSelectedId(old => old===g.gameId ? null : g.gameId)}/>;
      })}
    </svg>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#a6b3aa]">
      {chosen ? <div className="font-medium text-[#e4f3e9]">{chosen.date.slice(0,10)} · {chosen.rank}位 · <span className={chosen.score>0?"text-score-positive":chosen.score<0?"text-score-negative":""}>{signed(chosen.score)}</span></div> : <span>グラフをタップして詳細を確認</span>}
      <select aria-label="順位推移の半荘を選択" className="max-w-[140px] rounded-md border border-[#39483f] px-2 py-1.5 text-xs" value={index>=0?selectedId??"":""} onChange={e=>setSelectedId(e.target.value?Number(e.target.value):null)}>
        <option value="">半荘を選択</option>{games.map((g,i)=><option key={g.gameId} value={g.gameId}>{i+1}回目 · {g.rank}位</option>)}
      </select>
    </div>
  </>;
}

function WinMix({ counts, liveReady }: { counts: number[]; liveReady:boolean }) {
  const total = counts.reduce((a,b)=>a+b,0);
  const circumference = 2 * Math.PI * 38;
  let consumed = 0;
  return <div className="min-w-0">
    <h3 className="mb-1 text-xs font-bold text-[#dbe8df]">和了傾向</h3>
    <svg viewBox="0 0 112 110" className="mx-auto w-full max-w-[133px]" role="img" aria-label={`立直、副露、ダマの和了内訳：${counts.join("、")}`}>
      <circle cx="56" cy="54" r="38" fill="none" stroke="#303a33" strokeWidth="13"/>
      {total>0 && counts.map((n,i)=>{
        const len=n/total*circumference;
        const offset=-consumed;
        consumed+=len;
        return n>0?<circle key={i} cx="56" cy="54" r="38" fill="none" stroke={winColors[i]} strokeWidth="13" strokeDasharray={`${Math.max(0,len-.8)} ${circumference-Math.max(0,len-.8)}`} strokeDashoffset={offset} transform="rotate(-90 56 54)"/>:null;
      })}
      <text x="56" y="49" fill="#abb9af" fontSize="10" textAnchor="middle">和了数</text>
      <text x="56" y="67" fill="#f1f6f2" fontSize="21" fontWeight="bold" textAnchor="middle">{liveReady?total:"—"}</text>
    </svg>
    <div className="space-y-1.5">{["立直","副露","ダマ"].map((label,i)=><div key={label} className="flex items-center gap-1 text-xs"><span className="size-2 shrink-0 rounded-full" style={{backgroundColor:winColors[i]}}/><span className="text-[#c1ccc4]">{label}</span><span className="ml-auto tabular-nums text-[#dcebe1]">{total?percent(counts[i]/total):"—"}</span></div>)}</div>
  </div>;
}

function RankMix({ counts, total }: { counts:number[]; total:number }) {
  return <div className="min-w-0">
    <h3 className="mb-4 text-xs font-bold text-[#dbe8df]">順位分布</h3>
    <div className="space-y-3">{counts.map((n,i)=><div key={i}>
      <div className="mb-1 flex justify-between gap-1 text-xs"><span className="text-[#c1ccc4]">{i+1}位 <span className="text-[#85958a]">({n})</span></span><span className="tabular-nums text-[#dcebe1]">{total?percent(n/total):"—"}</span></div>
      <div className="h-2.5 overflow-hidden rounded-sm bg-[#303a33]"><div className="h-full rounded-sm" style={{width:`${total?n/total*100:0}%`,background:rankColors[i]}}/></div>
    </div>)}</div>
  </div>;
}

function DetailGrid({ items }: { items: [string,string][] }) {
  return <dl className="grid grid-cols-2 gap-x-3">
    {items.map(([label,value]) => <div key={label} className="flex min-w-0 flex-col gap-1 border-b border-[#2c3930] py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <dt className="text-xs leading-tight text-[#b0bcb3]">{label}</dt><dd className="font-semibold tabular-nums text-[#d9e9de]">{value}</dd>
    </div>)}
  </dl>;
}

const declarationOutcomes = [
  { label: "和了", color: "#70d3ac" },
  { label: "放銃", color: "#fb7185" },
  { label: "他家和了", color: "#8995a5" },
  { label: "流局", color: "#d3b681" },
] as const;

function DeclarationBar({ label, data, ready }: { label: string; data: DeclarationSummary; ready: boolean }) {
  const ariaLabel = ready && data.count
    ? label + "：" + declarationOutcomes.map((o, i) => o.label + " " + percent(data.outcomeCounts[i] / data.count)).join("、")
    : label + "：" + (ready ? "実施なし" : "局記録なし");
  return <div className="flex items-center gap-2">
    <span className="w-8 shrink-0 text-xs font-bold text-[#c1ccc4]">{label}</span>
    <div role="img" aria-label={ariaLabel} className="flex h-6 min-w-0 flex-1 overflow-hidden rounded-md bg-[#303a33]">
      {ready && data.count > 0
        ? declarationOutcomes.map((o, i) => {
            const count = data.outcomeCounts[i];
            const fraction = count / data.count;
            if (!count) return null;
            return <div key={o.label} title={o.label + " " + count + "局 (" + percent(fraction) + ")"}
              className="flex min-w-0 shrink-0 items-center justify-center overflow-hidden text-[10px] font-bold tabular-nums text-[#101713]"
              style={{width: fraction * 100 + "%", backgroundColor: o.color}}>
              {fraction >= 0.20 && <span className="whitespace-nowrap">{percent(fraction)}</span>}
            </div>;
          })
        : <span className="m-auto text-[11px] text-[#a6b3aa]">{ready ? "実施なし" : "—"}</span>}
    </div>
  </div>;
}

function DeclarationAnalysis({ rounds, halfLabel, liveReady }: { rounds: RoundSample[]; halfLabel: string; liveReady: boolean }) {
  const { riichi, call } = summarizeDeclarations(rounds);
  const ready = liveReady && rounds.length > 0;
  const row = (label: string, r: string, c: string) => [label, r, c] as const;
  const metrics = [
    row("実施回数", number(riichi.count) + "回", number(call.count) + "回"),
    row("実施率", percent(riichi.frequency), percent(call.frequency)),
    row("和了率", percent(riichi.winRate), percent(call.winRate)),
    row("放銃率", percent(riichi.dealInRate), percent(call.dealInRate)),
    row("平均和了打点", points(riichi.averageWin), points(call.averageWin)),
  ];
  const cells = (data: DeclarationSummary, i: number) => ready && data.count > 0 ? percent(data.outcomeCounts[i] / data.count) : "—";
  return <section className={panel}>
    <Heading title="立直・副露分析" right={<span className="text-[11px] text-[#a6b3aa]">{halfLabel} · {liveReady ? number(rounds.length) + "局" : "—"}</span>}/>
    <table className="w-full table-fixed text-center text-xs tabular-nums sm:text-sm">
      <thead className="bg-[#212c25]">
        <tr><th scope="col" className="w-[42%] px-2 py-2 text-left">項目</th><th scope="col" className="text-[#38bdf8]">立直</th><th scope="col" className="text-[#75d19a]">副露</th></tr>
      </thead>
      <tbody>{metrics.map(([label, r, c])=><tr key={label} className="border-b border-[#303a33]">
        <th scope="row" className="py-2.5 text-left font-normal text-[#a6b3aa]">{label}</th>
        <td className="font-semibold text-[#e4f3e9]">{ready ? r : "—"}</td>
        <td className="font-semibold text-[#e4f3e9]">{ready ? c : "—"}</td>
      </tr>)}</tbody>
    </table>
    <h3 className="mb-3 mt-4 text-xs font-bold text-[#dbe8df]">宣言後の局結果</h3>
    <div className="space-y-2">
      <DeclarationBar label="立直" data={riichi} ready={ready}/>
      <DeclarationBar label="副露" data={call} ready={ready}/>
    </div>
    <table className="mt-3 w-full table-fixed text-center text-xs tabular-nums">
      <thead><tr><th scope="col" className="w-[42%] py-1 text-left font-normal text-[#a6b3aa]">局結果</th><th scope="col" className="font-normal text-[#38bdf8]">立直</th><th scope="col" className="font-normal text-[#75d19a]">副露</th></tr></thead>
      <tbody>{declarationOutcomes.map((o,i)=><tr key={o.label}>
        <th scope="row" className="py-1 text-left font-normal text-[#c1ccc4]"><span className="mr-2 inline-block size-2 rounded-sm" style={{backgroundColor:o.color}}/>{o.label}</th>
        <td>{cells(riichi,i)}</td><td>{cells(call,i)}</td>
      </tr>)}</tbody>
    </table>
    {liveReady && !ready
      ? <p className="mt-3 text-xs text-[#a6b3aa]">対象の局記録はまだありません。</p>
      : <p className="mt-3 text-[11px] leading-relaxed text-[#a6b3aa]">実施率は全記録局、和了・放銃・局結果の割合は立直／副露した局を基準に集計。他家和了は自身の放銃以外です。</p>}
  </section>;
}

export default function MemberStyleAnalysis({ games, memberId, memberName }: { games: PlayerGame[]; memberId:number; memberName:string }) {
  const [playerCount,setPlayerCount]=useState<3|4>(() => games.some(g=>g.playerCount===4)||!games.length?4:3);
  const [windowSize,setWindowSize]=useState<WindowSize>(50);
  const [samples,setSamples]=useState<Map<number,GameLiveSample>>(new Map());
  const [loadState,setLoadState]=useState<"loading"|"ready"|"error">("loading");
  const [retry,setRetry]=useState(0);

  // Live recordings are fetched only when this tab is opened. Limit each query
  // to a small batch so large JSON logs do not create one huge response.
  useEffect(()=>{
    let active=true;
    setSamples(new Map());setLoadState("loading");
    (async()=>{
      try {
        const {data:auth,error:authError}=await supabase.auth.getUser();
        if(authError||!auth.user) throw new Error("auth");
        const ids=Array.from(new Set(games.map(g=>g.gameId)));
        const gameById=new Map(games.map(g=>[g.gameId,g]));
        const next=new Map<number,GameLiveSample>();
        for(let offset=0;offset<ids.length;offset+=20){
          if(!active)return;
          const {data,error}=await supabase.from("game_live_records").select("game_id,payload").eq("user_id",auth.user.id).in("game_id",ids.slice(offset,offset+20));
          if(error)throw error;
          for(const row of data??[]){
            const id=Number(row.game_id);const game=gameById.get(id);
            if(!game)continue;
            const summary=summarizeLiveGame(row.payload,memberId,game.playerCount);
            if(summary)next.set(id,summary);
          }
        }
        if(active){setSamples(next);setLoadState("ready");}
      }catch{if(active)setLoadState("error");}
    })();
    return()=>{active=false;};
  },[games,memberId,retry]);

  const eligible=useMemo(()=>games.filter(g=>g.playerCount===playerCount&&Number.isInteger(g.rank)&&g.rank>=1&&g.rank<=playerCount),[games,playerCount]);
  const displayed=windowSize==="all"?eligible:eligible.slice(-windowSize);
  const allRounds=displayed.flatMap(g=>samples.get(g.gameId)?.rounds??[]);
  const hand=summarizeRounds(allRounds);
  const basic=summarizeGames(displayed,samples,playerCount);
  const style=memberStyle(eligible,samples,playerCount);
  const parent=summarizeRounds(allRounds.filter(r=>r.dealer));
  const child=summarizeRounds(allRounds.filter(r=>!r.dealer));
  const liveReady=loadState==="ready";
  const halfLabel=windowSize==="all"?"全期間":`直近${windowSize}半荘`;
  return <section className="min-w-0 space-y-3">
    <header className="rounded-xl border border-[#3c5b48] bg-[#131a16] px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0"><p className="text-xs font-medium text-[#9fb0a5]">個人成績</p><h2 className="break-words text-xl font-bold text-[#eef6f0]">{memberName}</h2></div>
        <div className="grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-[#212b24] p-1">
          {([4,3] as const).map(n=><button type="button" key={n} aria-pressed={playerCount===n} onClick={()=>setPlayerCount(n)} className={pill(playerCount===n)}>{n===4?"四麻":"三麻"}</button>)}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5 border-t border-[#37473d] pt-3 text-center">
        <div><p className="text-[11px] text-[#a6b3aa]">半荘数</p><p className="text-xl font-bold tabular-nums">{eligible.length}</p></div>
        <div className="border-x border-[#37473d]"><p className="text-[11px] text-[#a6b3aa]">平均順位</p><p className="text-xl font-bold tabular-nums">{eligible.length?(eligible.reduce((s,g)=>s+g.rank,0)/eligible.length).toFixed(2):"—"}</p></div>
        <div><p className="text-[11px] text-[#a6b3aa]">累計スコア</p><p className={`text-xl font-bold tabular-nums ${eligible.reduce((s,g)=>s+g.score,0)>0?"text-score-positive":eligible.reduce((s,g)=>s+g.score,0)<0?"text-score-negative":""}`}>{eligible.length?signed(eligible.reduce((s,g)=>s+g.score,0)):"—"}</p></div>
      </div>
    </header>

    <div className={panel}>
      <Heading title="スタイル分析" help={<StyleHelp/>} right={<span className="text-[11px] text-[#a6b3aa]">直近50局・50半荘</span>}/>
      <Radar style={style}/>
      <p className="mt-2 text-center text-[11px] text-[#a6b3aa]">対象：{liveReady?`${style.roundCount}局`:"局記録取得中・未取得"} / {style.gameCount}半荘{(style.roundCount<10||style.gameCount<10)&&"（参考値）"}</p>
    </div>

    <div className="grid grid-cols-4 gap-1 rounded-lg border border-[#303a33] bg-[#1c231e] p-1">
      {([10,20,50,"all"] as const).map(n=><button key={n} type="button" aria-pressed={windowSize===n} onClick={()=>setWindowSize(n)} className={pill(windowSize===n)}>{n==="all"?"全期間":`直近${n}`}</button>)}
    </div>
    <section className={panel}><Heading title="順位推移" right={<span className="text-[11px] text-[#a6b3aa]">{halfLabel} · {displayed.length}件</span>}/>
      <RankTrend games={displayed} playerCount={playerCount}/>
    </section>

    <section className={panel}>
      <Heading title="和了傾向・順位分布"/>
      <div className="grid grid-cols-2 gap-3 sm:gap-6"><WinMix counts={hand.winTypes} liveReady={liveReady&&hand.roundCount>0}/><RankMix counts={basic.counts} total={basic.gameCount}/></div>
      <p className="mt-3 text-[11px] leading-relaxed text-[#9eafa3]">和了傾向は局記録がある半荘、順位分布は最終結果のみの半荘も含みます。</p>
    </section>

    <section className={panel}>
      <Heading title="詳細成績" right={<span className="text-[11px] text-[#a6b3aa]">{displayed.length}半荘 / {liveReady?hand.roundCount:"—"}局</span>}/>
      {loadState==="loading" && <p role="status" className="mb-3 rounded-lg bg-[#202c24] p-2 text-xs text-[#b7d5bf]">局ごとの記録を読み込み中…</p>}
      {loadState==="error" && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#784a50] p-3 text-xs text-[#f6abb4]"><span>局記録を取得できませんでした。</span><button type="button" className="rounded border border-[#784a50] px-3 py-1.5" onClick={()=>setRetry(n=>n+1)}>再試行</button></div>}
      {liveReady && hand.roundCount===0 && <p className="mb-3 rounded-lg border border-[#3d5345] p-3 text-xs text-[#a6b3aa]">対象の局記録はまだありません。リアルタイム記録を保存すると詳細成績が表示されます。</p>}
      <h3 className="mt-1 text-xs font-bold text-[#87c99f]">半荘成績</h3>
      <DetailGrid items={[
        ["対象半荘数",String(basic.gameCount)],
        ["平均順位",basic.averageRank===null?"—":basic.averageRank.toFixed(2)],
        ["ラス回避率",basic.lastAvoidance===null?"—":basic.lastAvoidance.toFixed(3)],
        ["飛び率",liveReady?percent(basic.bustRate):"—"],
        ["最高連続トップ",basic.gameCount?basic.longestTop+"回":"—"],
        ["最高連荘数",liveReady&&basic.maxDealerRepeats!==null?basic.maxDealerRepeats+"回":"—"],
      ]}/>
      <h3 className="mt-4 text-xs font-bold text-[#87c99f]">局別成績</h3>
      <DetailGrid items={[
        ["和了率",percent(hand.winRate)],["放銃率",percent(hand.dealInRate)],
        ["ツモ率（和了時）",percent(hand.tsumoRate)],["荒牌流局時聴牌率",percent(hand.tenpaiRate)],
        ["平均和了打点",points(hand.averageWin)],["平均放銃打点",points(hand.averageLoss)],
      ]}/>
      <h3 className="mt-4 text-xs font-bold text-[#87c99f]">親・子の成績</h3>
      <table className="mt-2 w-full table-fixed text-center text-xs tabular-nums">
        <thead className="bg-[#212c25]"><tr><th className="p-2 text-left">項目</th><th>親</th><th>子</th></tr></thead>
        <tbody>{[
          ["局数",parent.roundCount?String(parent.roundCount):"—",child.roundCount?String(child.roundCount):"—"],
          ["和了率",percent(parent.winRate),percent(child.winRate)],
          ["放銃率",percent(parent.dealInRate),percent(child.dealInRate)],
          ["平均和了打点",points(parent.averageWin),points(child.averageWin)],
        ].map(([label,p,c])=><tr key={label} className="border-b border-[#303a33]"><th className="py-2 text-left font-normal text-[#a6b3aa]">{label}</th><td>{p}</td><td>{c}</td></tr>)}</tbody>
      </table>
      <details className="mt-3 text-xs leading-relaxed text-[#a6b3aa]">
        <summary className="cursor-pointer font-medium text-[#cedbd2]">集計対象・計算方法</summary>
        <ul className="mt-2 space-y-1.5">
          <li>局別成績：完了した局を対象。チョンボ・未完了局は除外します。途中流局は局数に含めますが、聴牌率は荒牌流局のみで集計します。立直・副露は記録された操作に基づき、取り消した宣言は数えません。</li>
          <li>打点：本場・供託を除きます。複数ロンの放銃打点はその局で支払った和了点の合計です。</li>
          <li>飛び率：実際の0点未満を判定可能な{liveReady?basic.bustKnownCount:"—"}半荘で集計。最終入力の0点は箱下補正の判別ができないため対象外です。</li>
          <li>最高連荘数：親が連荘した回数（親の和了、連荘となる荒牌流局・途中流局）です。自動終了した局は連荘に含めません。</li>
          <li>局データがある半荘：{liveReady?basic.liveGameCount:"—"}件。半荘成績は保存済みの最終結果、局別成績は対局時の履歴を使います。</li>
        </ul>
      </details>
    </section>
    <DeclarationAnalysis rounds={allRounds} halfLabel={halfLabel} liveReady={liveReady}/>
  </section>;
}
