"use client";
import { useLayoutEffect, useRef, useState } from "react";
function TableFitName({name}: {name: string}) {
  const box = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = box.current, text = label.current;
    if (!el || !text) return;
    let active = true;
    const fit = () => {
      if (!active || !el.clientWidth) return;
      text.style.fontSize = "";
      const base = parseFloat(getComputedStyle(text).fontSize);
      const width = text.getBoundingClientRect().width;
      if (width > el.clientWidth) text.style.fontSize = `${base * el.clientWidth / width * 0.97}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    document.fonts?.ready.then(fit);
    return () => { active = false; observer.disconnect(); };
  }, [name]);
  return <div ref={box} className="w-full min-w-0 text-center" style={{whiteSpace:"nowrap", overflow:"visible"}}><span ref={label} style={{display:"inline-block", whiteSpace:"nowrap", maxWidth:"none"}}>{name}</span></div>;
}

type Player = { id: number; name: string; color: string };
type Result = { member_id: number; rank: number; raw_score: number; final_score: number; chip: number };
type Game = { id: number; game_number: number; results: Result[] };
const signed = (n: number, digits = 0) => `${n > 0 ? "+" : ""}${n.toLocaleString("ja-JP", {minimumFractionDigits: digits, maximumFractionDigits: digits})}`;
const rankColors = ["#16a34a", "#2563eb", "#a16207", "#dc2626"];
// Lighten dark member colors for readability on forest chart backgrounds.
function chartColor(value: string, index: number): string {
  const fallback = ["#c084fc", "#60a5fa", "#4ade80", "#fb7185"][index % 4];
  const hex = value.trim().replace(/^#/, "");
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return fallback;
  const full = hex.length === 3 ? hex.split("").map(c => c+c).join("") : hex;
  let rgb = [0,2,4].map(i => parseInt(full.slice(i,i+2),16));
  const luminance = (channels: number[]) => channels.map(v => { const c=v/255; return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4); }).reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0);
  while ((luminance(rgb)+0.05)/(luminance([20,32,25])+0.05)<4.5) rgb=rgb.map(v=>Math.ceil(v+(255-v)*0.08));
  return "#"+rgb.map(v=>v.toString(16).padStart(2,"0")).join("");
}
function InlineScores({items}: {items: {id:number; name:string; color:string; score:string}[]}) {
  const outer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = outer.current;
    if (!box) return;
    const fit = () => {
      box.querySelectorAll<HTMLElement>("[data-fit]").forEach(el => {
        const base = Number(el.dataset.fit);
        el.style.fontSize = `${base}px`;
        if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth) {
          el.style.fontSize = `${base * el.clientWidth / el.scrollWidth * 0.98}px`;
        }
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [items]);
  return <div ref={outer} className="mt-2 grid w-full min-w-0 gap-1" style={{gridTemplateColumns:`repeat(${Math.max(1,items.length)}, minmax(0, 1fr))`}}>{items.map(p => <div key={p.id} className="min-w-0 text-center">
    <div data-fit="12" className="block w-full whitespace-nowrap font-medium" style={{color:p.color,lineHeight:"18px"}}>{p.name}</div>
    <div data-fit="18" className={`block w-full whitespace-nowrap font-bold tabular-nums ${p.score.startsWith("+") ? "text-score-positive" : p.score.startsWith("-") ? "text-score-negative" : "text-gray-500"}`} style={{lineHeight:"24px"}}>{p.score}</div>
  </div>)}</div>;
}
export default function MatchAnalysis({players, games, rate, tip, lastRank}: {players: Player[]; games: Game[]; rate: number; tip: number; lastRank: number}) {
  const [hidden, setHidden] = useState<number[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const ordered = [...games].sort((a,b) => a.game_number-b.game_number);
  const stats = players.map((p,i) => {
    const results = ordered.flatMap(g => g.results.filter(r => r.member_id === p.id));
    const n = results.length;
    const total = results.reduce((s,r)=>s+Number(r.final_score),0);
    const chips = results.reduce((s,r)=>s+Number(r.chip ?? 0),0);
    const counts = Array.from({length:lastRank},(_,j)=>results.filter(r=>r.rank===j+1).length);
    let sum=0;
    const points=[0,...ordered.map(g=>{sum+=Number(g.results.find(r=>r.member_id===p.id)?.final_score ?? 0);return sum;})];
    return {...p, color:chartColor(p.color || "", i), n,total,chips,counts,points, avg:n?total/n:null, rank:n?results.reduce((s,r)=>s+r.rank,0)/n:null, avoid:n?1-counts[lastRank-1]/n:null, raw:n?results.reduce((s,r)=>s+Number(r.raw_score),0)/n:null, high:n?Math.max(...results.map(r=>Number(r.final_score))):null, low:n?Math.min(...results.map(r=>Number(r.final_score))):null, rawHigh:n?Math.max(...results.map(r=>Number(r.raw_score))):null, rawLow:n?Math.min(...results.map(r=>Number(r.raw_score))):null, money:total*rate+chips*tip};
  });
  const visible=stats.filter(p=>!hidden.includes(p.id));
  const values=visible.flatMap(p=>p.points);
  const min=Math.min(0,...values), max=Math.max(0,...values);
  const step=Math.max(10,Math.ceil((max-min)/40)*10);
  const lo=Math.floor(min/step)*step, hi=Math.max(lo+step,Math.ceil(max/step)*step);
  const x=(i:number)=>42+i*286/Math.max(1,ordered.length);
  const y=(v:number)=>12+(hi-v)*160/(hi-lo);
  const rows: {label:string; values:(number|null)[]; digits?:number; sign?:boolean; unit?:string; lower?:boolean; neutral?:boolean}[] = [
    {label:"半荘数",values:stats.map(p=>p.n),neutral:true}, {label:"合計スコア",values:stats.map(p=>p.n?p.total:null),sign:true}, {label:"平均スコア",values:stats.map(p=>p.avg),digits:1,sign:true}, {label:"平均順位",values:stats.map(p=>p.rank),digits:2,lower:true}, {label:"ラス回避率",values:stats.map(p=>p.avoid),digits:3}, {label:"平均素点",values:stats.map(p=>p.raw)}, {label:"最高スコア",values:stats.map(p=>p.high),sign:true}, {label:"最低スコア",values:stats.map(p=>p.low),sign:true}, {label:"最高素点",values:stats.map(p=>p.rawHigh)}, {label:"最低素点",values:stats.map(p=>p.rawLow)}, {label:"チップ合計",values:stats.map(p=>p.n?p.chips:null),sign:true}, {label:"スコア・チップ収支",values:stats.map(p=>p.n?p.money:null),sign:true,unit:"円"}
  ];
  if (!ordered.length) return <p className="rounded-xl bg-white p-4 text-sm text-gray-500">対局結果を登録すると成績が表示されます。</p>;
  return <div className="space-y-4">
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <h2 className="font-bold">累積スコア推移</h2>
      <p className="mb-3 text-xs text-gray-500">名前を押すと表示切替、グラフをタップするとその時点の累積スコアを確認できます。</p>
      <div className="flex flex-wrap gap-2">{stats.map(p=><button key={p.id} type="button" aria-pressed={!hidden.includes(p.id)} onClick={()=>setHidden(old=>old.includes(p.id)?old.filter(id=>id!==p.id):[...old,p.id])} className={`rounded-full border px-2 py-1 text-xs font-semibold ${hidden.includes(p.id)?"opacity-40":""}`} style={{borderColor:p.color,color:p.color}}>{p.name}</button>)}</div>
      <svg viewBox="0 0 340 200" className="mt-3 w-full" role="img" aria-label="累積スコア折れ線グラフ">
        {Array.from({length:Math.round((hi-lo)/step)+1},(_,i)=>lo+i*step).map(v=><g key={v}><line x1="42" x2="328" y1={y(v)} y2={y(v)} stroke={v===0?"#9ca3af":"#333336"}/><text x="37" y={y(v)+3} textAnchor="end" fontSize="9" fill="#a1a1aa">{v}</text></g>)}
        {[0,...ordered.map((_,i)=>i+1)].filter(i=>i===0||i===ordered.length||i%Math.max(1,Math.ceil(ordered.length/7))===0).map(i=><text key={i} x={x(i)} y="188" textAnchor="middle" fontSize="9" fill="#a1a1aa">{i===0?"開始":ordered[i-1].game_number}</text>)}
        {selected!==null && selected<=ordered.length && <line x1={x(selected)} x2={x(selected)} y1={12} y2={172} stroke="#888888" strokeDasharray="3 4"/>}
        {visible.map(p=><g key={p.id}><polyline points={p.points.map((v,i)=>`${x(i)},${y(v)}`).join(" ")} fill="none" stroke={p.color} strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"/>{selected!==null && selected<p.points.length && <circle cx={x(selected)} cy={y(p.points[selected])} r={3.8} fill={p.color}/>}</g>)}
        {Array.from({length:ordered.length+1},(_,i)=><rect key={i} x={x(i)-143/ordered.length} y="0" width={286/ordered.length} height="180" fill="transparent" onClick={()=>setSelected(old=>old===i?null:i)}/>)}
      </svg>
      {selected!==null && selected<=ordered.length && <div className="rounded-lg bg-gray-100 p-2 text-xs"><b>{selected===0?"開始":`${ordered[selected-1].game_number}回目終了時`}</b><InlineScores items={visible.map(p=>({id:p.id,name:p.name,color:p.color,score:signed(p.points[selected],1)}))}/></div>}
    </section>
    <section className="rounded-2xl bg-white p-3 shadow-sm"><h2 className="mb-3 font-bold">メンバー別成績</h2><div className="overflow-x-auto"><table className="w-full table-fixed text-center text-xs" style={{minWidth:90+stats.length*58}}><thead className="bg-purple-100"><tr><th className="w-[90px] p-2 text-left">項目</th>{stats.map(p=><th key={p.id} className="p-1"><TableFitName name={p.name}/></th>)}</tr></thead><tbody>{rows.map(r=>{const valid=r.values.filter((v):v is number=>v!==null);const highest=Math.max(...valid);const lowest=Math.min(...valid);const best=r.lower?lowest:highest;const worst=r.lower?highest:lowest;return <tr key={r.label} className="border-b border-gray-200"><th className="py-2 pr-1 text-left font-normal">{r.label}</th>{r.values.map((v,i)=><td key={stats[i].id} className={`break-words py-2 ${!r.neutral&&v!==null&&highest!==lowest?(v===best?"font-bold text-score-positive":v===worst?"font-bold text-score-negative":""):""}`}>{v===null?"—":(r.sign?signed(v,r.digits):v.toLocaleString("ja-JP",{minimumFractionDigits:r.digits??0,maximumFractionDigits:r.digits??0}))+(r.unit??"")}</td>)}</tr>})}</tbody></table></div><p className="mt-2 text-xs text-gray-500">水色は各項目の最良値、赤は最悪値（同値含む）。半荘数と全員同値の場合は通常色。収支は場代・追加支出を含みません。</p></section>
    <section className="rounded-2xl bg-white p-4 shadow-sm"><h2 className="mb-3 font-bold">順位分布</h2><div className="mb-3 flex flex-wrap gap-3 text-xs">{Array.from({length:lastRank},(_,i)=><span key={i} style={{color:chartColor(rankColors[i], i)}}>{i+1}着</span>)}</div>{stats.map(p=><div key={p.id} className="mb-3"><div className="mb-1 text-xs font-semibold">{p.name}（{p.n}半荘）</div><div className="flex h-7 overflow-hidden rounded bg-gray-100">{p.counts.map((n,i)=>n>0&&<div key={i} style={{width:`${n/p.n*100}%`,backgroundColor:rankColors[i]}} className="flex items-center justify-center text-xs font-bold text-white" title={`${i+1}着 ${n}回`}>{n}</div>)}</div></div>)}</section>
  </div>;
}
