"use client";

import { useState } from "react";
import { ABORTIVE_DRAW_LABELS, addEvent, calculateWin, getLiveState, roundLabel, seatWind, validFuValues } from "@/lib/live-mahjong";
import type { AbortiveDrawReason, LiveDraft, LiveState, LiveEvent, WinEvent, WinBreakdown } from "@/lib/live-mahjong";
import { LiveTable } from "./LiveTable";
import styles from "./live.module.css";

type Props = {
  draft: LiveDraft;
  state: LiveState;
  getName: (id: number) => string;
  initialWinner: number | null;
  onSave: (event: LiveEvent) => void;
  onClose: () => void;
  error?: string;
};
type CommonProps = Omit<Props, "initialWinner">;
type Stage = "winner" | "method" | "loser" | "score" | "review";
type Progress = "auto" | "repeat" | "advance";
const format = (n: number) => n.toLocaleString("ja-JP");
const signed = (n: number) => n === 0 ? "±0" : (n > 0 ? "+" : "−") + format(Math.abs(n));

function SheetHeader({ title, draft, state, onClose, onBack }: {
  title: string; draft: LiveDraft; state: LiveState; onClose: () => void; onBack?: () => void;
}) {
  return (
    <header className={styles.sheetHeader}>
      <div className={styles.sheetHandle} aria-hidden="true" />
      <div className={styles.sheetTop}>
        <button type="button" className={styles.sheetNav} onClick={onBack ?? onClose} aria-label={onBack ? "前へ戻る" : "閉じる"}>{onBack ? "‹" : "×"}</button>
        <div><h2>{title}</h2><p>{roundLabel(state.roundIndex, draft.order.length)} · {state.honba}本場 · 供託{state.deposits}本</p></div>
        <button type="button" className={styles.sheetClose} onClick={onClose}>閉じる</button>
      </div>
    </header>
  );
}

// These are fixed physical positions, matching LiveTable's order.
// The wind labels rotate when the dealer changes; the cards never move.
const seatPickerPositions = [styles.pickBottom, styles.pickRight, styles.pickTop, styles.pickLeft];

function SeatPicker({ draft, state, getName, allowed, onPick, highlightedId }: {
  draft: LiveDraft;
  state: LiveState;
  getName: (id: number) => string;
  allowed: number[];
  onPick: (id: number) => void;
  highlightedId?: number | null;
}) {
  return (
    <div className={styles.seatPicker} role="group" aria-label="卓の座席位置から選択">
      <div className={styles.pickerCenter} aria-hidden="true" />
      {draft.order.map((id, index) => {
        const highlighted = id === highlightedId;
        const disabled = !allowed.includes(id);
        return (
          <button type="button" key={id}
            className={`${styles.seatChoice} ${styles.pickerSeat} ${seatPickerPositions[index]} ${highlighted ? styles.pickerWinner : ""}`}
            disabled={disabled} onClick={() => onPick(id)}
            aria-label={`${seatWind(draft, state, id)} ${getName(id)}${highlighted ? " 和了者" : ""}`}>
            <span className={styles.selectWind}>{seatWind(draft, state, id)}{id === state.dealerId && "・親"}</span>
            <strong>{getName(id)}</strong>
            <span>{format(state.points[id])}点</span>
            {highlighted && <span className={styles.pickerWinnerTag}>和了者</span>}
          </button>
        );
      })}
    </div>
  );
}

function DeltaList({ draft, state, next, getName }: {
  draft: LiveDraft; state: LiveState; next: LiveState; getName: (id: number) => string;
}) {
  return (
    <div className={styles.deltaBox}>
      <div className={styles.deltaHeader}><span>メンバー</span><span>点数移動</span><span>清算後</span></div>
      {draft.order.map((id) => {
        const change = next.points[id] - state.points[id];
        return (
          <div key={id} className={styles.deltaRow}>
            <span className={styles.deltaName}>{seatWind(draft, state, id)} {getName(id)}</span>
            <strong className={change > 0 ? styles.positive : change < 0 ? styles.negative : ""}>{signed(change)}</strong>
            <span>{format(next.points[id])}</span>
          </div>
        );
      })}
      <div className={styles.nextRound}>次局：{roundLabel(next.roundIndex, draft.order.length)} {next.honba}本場 · 供託{next.deposits}本</div>
    </div>
  );
}

function Preview({ draft, state, event, getName }: {
  draft: LiveDraft; state: LiveState; event: LiveEvent; getName: (id: number) => string;
}) {
  try { return <DeltaList draft={draft} state={state} next={getLiveState(addEvent(draft, event))} getName={getName} />; }
  catch (e) { return <p role="alert" className={styles.negative}>{e instanceof Error ? e.message : "入力を確認してください"}</p>; }
}

export function WinForm({ draft, state, getName, initialWinner, onSave, onClose, error }: Props) {
  const [stage, setStage] = useState<Stage>(initialWinner === null ? "winner" : "method");
  const [winner, setWinner] = useState<number | null>(initialWinner);
  const [method, setMethod] = useState<"ron" | "tsumo" | null>(null);
  const [loser, setLoser] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [wins, setWins] = useState<WinEvent[]>([]);
  const [editIndex, setEditIndex] = useState<number | null>(null);

  const playerLabel = (id: number) => `${seatWind(draft, state, id)} · ${getName(id)}`;
  const others = wins.filter((_, i) => i !== editIndex);
  const sharedLoser = others.length ? others[0].loser : null;
  const allowedWinners = draft.order.filter((id) => !others.some((w) => w.winner === id) && id !== sharedLoser);
  const makeWin = (han: number, fu: number, yakuman = 0): WinEvent | null =>
    winner !== null && method !== null && (method === "tsumo" || loser !== null)
      ? { type: "win", winner, method, loser: method === "ron" ? loser : null, han, fu, yakuman }
      : null;
  const calculate = (han: number, fu: number, yakuman = 0): WinBreakdown | null => {
    const event = makeWin(han, fu, yakuman);
    if (!event) return null;
    try { return calculateWin(draft, state, event); } catch { return null; }
  };
  const price = (preview: WinBreakdown | null) => {
    if (!preview) return "—";
    if (method === "ron") return format(preview.handPoints);
    const amounts = preview.payments.map((p) => p.amount - state.honba * draft.rules.honbaTsumo);
    const distinct = [...new Set(amounts)].sort((a, b) => a - b);
    return distinct.length === 1 ? `${format(distinct[0])} オール` : distinct.map(format).join(" / ");
  };
  const chooseScore = (han: number, fu: number, yakuman = 0) => {
    const event = makeWin(han, fu, yakuman);
    if (!event || !calculate(han, fu, yakuman)) return;
    setWins((previous) => editIndex === null ? [...previous, event] : previous.map((w, i) => i === editIndex ? event : w));
    setEditIndex(null);
    setExpanded(null);
    setStage("review");
  };
  const chooseWinner = (id: number) => {
    setWinner(id);
    setExpanded(null);
    if (sharedLoser !== null) {
      setMethod("ron"); setLoser(sharedLoser); setStage("score");
    } else {
      setMethod(null); setLoser(null); setStage("method");
    }
  };
  const chooseMethod = (value: "ron" | "tsumo") => {
    setMethod(value); setLoser(null); setExpanded(null); setStage(value === "ron" ? "loser" : "score");
  };
  const startAdd = () => {
    setEditIndex(null); setWinner(null); setMethod("ron"); setLoser(wins[0].loser); setExpanded(null); setStage("winner");
  };
  const editScore = (index: number) => {
    const w = wins[index];
    setEditIndex(index); setWinner(w.winner); setMethod(w.method); setLoser(w.loser);
    setExpanded(w.yakuman || w.han >= 5 ? null : w.han); setStage("score");
  };
  const goBack = () => {
    if (editIndex !== null) { setEditIndex(null); setStage("review"); return; }
    if (stage === "score") setStage(sharedLoser !== null ? "winner" : method === "ron" ? "loser" : "method");
    else if (stage === "loser") setStage("method");
    else if (stage === "method") setStage("winner");
    else if (stage === "winner" && wins.length) setStage("review");
    else onClose();
  };
  const event: LiveEvent | null = wins.length === 1 ? wins[0] : wins.length > 1 ? { type: "multiWin", wins } : null;
  const canAdd = wins.length > 0 && wins[0].method === "ron" && wins.length < draft.order.length - 1;
  const limitRows = [
    { han: 5, label: "満貫", detail: "5翻" },
    { han: 6, label: "跳満", detail: "6–7翻" },
    { han: 8, label: "倍満", detail: "8–10翻" },
    { han: 11, label: "三倍満", detail: draft.rules.countedYakuman ? "11–12翻" : "11翻以上" },
    ...(draft.rules.countedYakuman ? [{ han: 13, label: "数え役満", detail: "13翻以上" }] : []),
  ];
  const choosing = stage === "winner" || stage === "method" || stage === "loser";
  const title = stage === "winner" ? "和了者を選択" : stage === "method" ? "和了方法" : "放銃者を選択";

  return (
    <div className={styles.sheetLayout}>
      <SheetHeader title="和了入力" draft={draft} state={state} onClose={onClose}
        onBack={stage !== "review" && (stage !== "winner" || wins.length > 0) ? goBack : undefined} />
      <div className={styles.sheetBody}>
        {choosing && (
          <div className={styles.selectionZone}>
            <div className={styles.selectionCard}>
              <h3>{title}</h3>
              {winner !== null && stage !== "winner" && <p className={styles.selectionCaption}>{playerLabel(winner)}{winner === state.dealerId ? "（親）" : ""}</p>}
              {stage === "method" ? (
                <div className={styles.methodGrid}>
                  <button type="button" onClick={() => chooseMethod("tsumo")} className={styles.methodChoice}><strong>ツモ</strong><span>全員から受け取る</span></button>
                  <button type="button" onClick={() => chooseMethod("ron")} className={styles.methodChoice}><strong>ロン</strong><span>放銃者から受け取る</span></button>
                </div>
              ) : (
                <SeatPicker draft={draft} state={state} getName={getName}
                  allowed={stage === "winner" ? allowedWinners : draft.order.filter((id) => id !== winner)}
                  highlightedId={stage === "loser" ? winner : null}
                  onPick={(id) => {
                    if (stage === "winner") chooseWinner(id);
                    else { setLoser(id); setStage("score"); }
                  }} />
              )}
              <button type="button" className={styles.cancelChoice} onClick={goBack}>キャンセル</button>
            </div>
          </div>
        )}
        {stage === "score" && winner !== null && method && (
          <>
            <div className={styles.handIdentity}>
              <div><span className={styles.selectWind}>{seatWind(draft, state, winner)}{winner === state.dealerId && "・親"}</span><strong>{getName(winner)}</strong><span className={styles.methodBadge}>{method === "ron" ? "ロン" : "ツモ"}</span></div>
              {method === "ron" && loser !== null && <p>放銃：{getName(loser)}</p>}
            </div>
            <div className={styles.scoreHeading}><strong>翻・符・点数</strong><span>{method === "ron" ? "ロン点数" : winner === state.dealerId ? "1人あたり" : "子 / 親" }（本場別）</span></div>
            <div className={styles.scoreList}>
              {[1, 2, 3, 4].map((han) => {
                const opened = expanded === han;
                return (
                  <div key={han} className={styles.scoreGroup}>
                    <button type="button" className={styles.scoreGroupButton} aria-expanded={opened} onClick={() => setExpanded(opened ? null : han)}>
                      <span><strong>{han}</strong>翻</span><span className={styles.chevron}>{opened ? "−" : "+"}</span>
                    </button>
                    {opened && <div className={styles.fuList}>
                      {validFuValues(han, method).map((fu) => {
                        const candidate = calculate(han, fu);
                        return candidate && <button type="button" key={fu} className={styles.scoreRow} onClick={() => chooseScore(han, fu)}>
                          <span>{han}翻 {fu}符 {candidate.title === "満貫" && <small>満貫</small>}</span><strong>{price(candidate)}</strong>
                        </button>;
                      })}
                    </div>}
                  </div>
                );
              })}
            </div>
            <div className={styles.scoreHeading}><strong>満貫以上</strong></div>
            <div className={styles.scoreList}>
              {limitRows.map(({ han, label, detail }) => (
                <button type="button" key={han} className={styles.scoreRow} onClick={() => chooseScore(han, 0)}>
                  <span><b>{label}</b><small>{detail}</small></span><strong>{price(calculate(han, 0))}</strong>
                </button>
              ))}
              {[1, 2, 3, 4, 5, 6].map((y) => (
                <button type="button" key={y} className={styles.scoreRow} onClick={() => chooseScore(1, 0, y)}>
                  <span><b>{y === 1 ? "役満" : `${y}倍役満`}</b></span><strong>{price(calculate(1, 0, y))}</strong>
                </button>
              ))}
            </div>
          </>
        )}
        {stage === "review" && event && (
          <>
            <div className={styles.scoreHeading}><strong>和了内容</strong><span>{wins.length > 1 ? `${wins.length}人ロン` : "1人和了"}</span></div>
            {wins.map((w, i) => {
              const result = calculateWin(draft, state, w);
              const exactHans = w.yakuman || w.han < 5 ? [] : w.han < 6 ? [5] : w.han < 8 ? [6, 7] : w.han < 11 ? [8, 9, 10] : w.han === 13 && draft.rules.countedYakuman ? [13] : draft.rules.countedYakuman ? [11, 12] : [11, 12, 13];
              return (
                <section key={w.winner} className={styles.winCard}>
                  <div className={styles.winCardTop}><strong>{playerLabel(w.winner)}</strong><span className={styles.methodBadge}>{w.method === "ron" ? "ロン" : "ツモ"}</span></div>
                  <div className={styles.winCardScore}><span>{result.title}{w.yakuman === 0 && w.han >= 5 ? `・${w.han === 13 ? "13以上" : w.han}翻` : ""}</span><strong>{format(result.handPoints)}<small>点</small></strong></div>
                  {w.loser !== null && <p className={styles.selectionCaption}>放銃：{getName(w.loser)}</p>}
                  {exactHans.length > 1 && <label className={styles.exactHan}>実際の翻数<select value={w.han} onChange={(e) => setWins((prev) => prev.map((v, index) => index === i ? { ...v, han: Number(e.target.value) } : v))}>{exactHans.map((h) => <option key={h} value={h}>{h === 13 ? "13翻以上" : `${h}翻`}</option>)}</select></label>}
                  <div className={styles.winCardActions}>
                    <button type="button" onClick={() => editScore(i)}>点数を変更</button>
                    {wins.length > 1 && <button type="button" onClick={() => setWins((prev) => prev.filter((_, index) => index !== i))}>削除</button>}
                    {wins.length === 1 && <button type="button" onClick={() => { setWins([]); setWinner(null); setMethod(null); setLoser(null); setStage("winner"); }}>和了者を変更</button>}
                  </div>
                </section>
              );
            })}
            {canAdd && <button type="button" className={styles.addWinner} onClick={startAdd}>＋ 和了者を追加（複数ロン）</button>}
            {wins.length > 1 && <p className={styles.ruleNote}>複数ロン：放銃者が各和了者へ本場込みで支払い、供託は放銃者から順番が近い和了者が受け取ります。</p>}
            <div className={styles.scoreHeading}><strong>清算確認</strong><span>本場・供託込み</span></div>
            <Preview draft={draft} state={state} event={event} getName={getName} />
          </>
        )}
      </div>
      <footer className={styles.sheetFooter}>
        {error && <p role="alert" className={styles.negative}>{error}</p>}
        {stage === "review" && event ? <button type="button" className={styles.confirmButton} onClick={() => onSave(event)}>清算を確定</button> : <p className={styles.wizardHelp}>{stage === "score" ? "点数を選択すると清算内容を確認できます。" : "選択するまで点数は移動しません。"}</p>}
      </footer>
    </div>
  );
}

export function DrawForm({ draft, state, getName, onSave, onClose, error }: CommonProps) {
  const [tenpai, setTenpai] = useState<number[]>([...state.riichi]);
  const [progress, setProgress] = useState<Progress>("auto");
  const [review, setReview] = useState(false);
  const noten = draft.order.filter((id) => !tenpai.includes(id));
  const mixed = tenpai.length > 0 && noten.length > 0;
  const gain = mixed ? draft.rules.notenTotal / tenpai.length : 0;
  const loss = mixed ? draft.rules.notenTotal / noten.length : 0;
  const retainDealer = progress === "auto" ? tenpai.includes(state.dealerId) : progress === "repeat";
  const event: LiveEvent = { type: "draw", tenpai, retainDealer };
  return (
    <div className={styles.sheetLayout}>
      <SheetHeader title="流局入力" draft={draft} state={state} onClose={onClose} onBack={review ? () => setReview(false) : undefined} />
      {review ? <div className={styles.sheetBody}>
        <div className={styles.scoreHeading}><strong>流局・清算確認</strong></div>
        <p className={styles.ruleNote}>テンパイ：{tenpai.length ? tenpai.map(getName).join("、") : "なし"} · {retainDealer ? "連荘" : "親移動"}</p>
        <Preview draft={draft} state={state} event={event} getName={getName} />
      </div> : (
        <div className={styles.drawSheetBody}>
          <p className={styles.selectionCaption}>テンパイ者をタップ（立直者は固定）</p>
          <LiveTable draft={draft} state={state} getName={getName}
            draw={{ tenpai, gain, loss, onToggle: (id) => setTenpai((previous) => previous.includes(id) ? previous.filter((v) => v !== id) : [...previous, id]) }} />
          <div className={styles.drawSummary}>{tenpai.length}人テンパイ{mixed ? `　+${format(gain)} / −${format(loss)}` : "　罰符なし"}</div>
          <div className={styles.progressRow}><span>次局の親</span><div>
            {([["auto", "自動"], ["repeat", "連荘"], ["advance", "親移動"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={progress === value} className={progress === value ? styles.progressActive : ""} onClick={() => setProgress(value)}>{label}</button>)}
          </div></div>
          <p className={styles.ruleNote}>{retainDealer ? "連荘" : "親移動"} · {state.honba + 1}本場 · 供託持ち越し</p>
        </div>
      )}
      <footer className={styles.sheetFooter}>
        {error && <p role="alert" className={styles.negative}>{error}</p>}
        <button type="button" className={styles.confirmButton} onClick={() => review ? onSave(event) : setReview(true)}>{review ? "流局を確定" : "清算を確認"}</button>
      </footer>
    </div>
  );
}

export function AbortiveDrawForm({ draft, state, getName, onSave, onClose, error }: CommonProps) {
  const [reason, setReason] = useState<AbortiveDrawReason | null>(null);
  const event: LiveEvent | null = reason ? { type: "abortiveDraw", reason } : null;
  const enabled = draft.rules.abortiveDraws ?? [];
  return (
    <div className={styles.sheetLayout}>
      <SheetHeader title="途中流局入力" draft={draft} state={state} onClose={onClose}
        onBack={reason ? () => setReason(null) : undefined} />
      <div className={styles.sheetBody}>
        {!event ? (
          <div className={styles.selectionZone}><div className={styles.selectionCard}>
            <h3>途中流局の種類を選択</h3>
            {enabled.map(value => (
              <button type="button" key={value} className={styles.modalAction}
                disabled={value === "fourRiichi" && state.riichi.length !== 4} onClick={() => setReason(value)}>
                {ABORTIVE_DRAW_LABELS[value]}
              </button>
            ))}
            {enabled.includes("fourRiichi") && state.riichi.length !== 4 && <p className={styles.ruleNote}>四家立直は全員の立直を記録すると選択できます。</p>}
            <button type="button" className={styles.cancelChoice} onClick={onClose}>キャンセル</button>
          </div></div>
        ) : (
          <>
            <div className={styles.scoreHeading}><strong>{ABORTIVE_DRAW_LABELS[reason!]}・清算確認</strong></div>
            <p className={styles.ruleNote}>親は連荘 · 本場＋1 · 供託持ち越し · ノーテン罰符なし</p>
            <Preview draft={draft} state={state} event={event} getName={getName} />
          </>
        )}
      </div>
      <footer className={styles.sheetFooter}>
        {error && <p role="alert" className={styles.negative}>{error}</p>}
        {event && <button type="button" className={styles.confirmButton} onClick={() => onSave(event)}>途中流局を確定</button>}
      </footer>
    </div>
  );
}

export function ChomboForm({ draft, state, getName, onSave, onClose, error }: CommonProps) {
  const [payer, setPayer] = useState<number | null>(null);
  const [payments, setPayments] = useState<Record<number, string>>({});
  const [advanceDealer, setAdvanceDealer] = useState(false);
  const [review, setReview] = useState(false);
  const recipients = draft.order.filter((id) => id !== payer);
  const preset = (id: number) => Object.fromEntries(draft.order.filter((m) => m !== id).map((m) => [m, String(id === state.dealerId || m === state.dealerId ? 4000 : 2000)]));
  const valid = payer !== null && recipients.every((id) => /^\d+$/.test(payments[id] ?? "") && Number(payments[id]) <= 1000000 && Number(payments[id]) % 100 === 0);
  const event: LiveEvent | null = valid && payer !== null ? { type: "chombo", memberId: payer, advanceDealer, payments: recipients.map((id) => ({ memberId: id, amount: Number(payments[id]) })) } : null;
  return (
    <div className={styles.sheetLayout}>
      <SheetHeader title="チョンボ入力" draft={draft} state={state} onClose={onClose} onBack={review ? () => setReview(false) : payer !== null ? () => setPayer(null) : undefined} />
      <div className={styles.sheetBody}>
        {payer === null && <div className={styles.selectionZone}><div className={styles.selectionCard}><h3>対象者を選択</h3><SeatPicker draft={draft} state={state} getName={getName} allowed={draft.order} onPick={(id) => { setPayer(id); setPayments(preset(id)); }} /></div></div>}
        {payer !== null && !review && <>
          <div className={styles.handIdentity}><div><span className={styles.selectWind}>{seatWind(draft, state, payer)}</span><strong>{getName(payer)}</strong></div></div>
          <div className={styles.scoreHeading}><strong>各メンバーへの支払い</strong></div>
          <button type="button" className={styles.addWinner} onClick={() => setPayments(preset(payer))}>満貫払いを設定</button>
          <div className={styles.deltaBox}>{recipients.map((id) => <label className={styles.chomboPayment} key={id}><span>{getName(id)}</span><input type="text" inputMode="numeric" value={payments[id] ?? ""} onChange={(e) => setPayments((p) => ({ ...p, [id]: e.target.value }))} aria-label={`${getName(id)}への支払額`} /><span>点</span></label>)}</div>
          <p className={styles.ruleNote}>100点単位で変更可。この局の立直棒は返却し、それ以前の供託は持ち越します。</p>
          <div className={styles.progressRow}><span>局の進行</span><div><button type="button" aria-pressed={!advanceDealer} className={!advanceDealer ? styles.progressActive : ""} onClick={() => setAdvanceDealer(false)}>同じ局</button><button type="button" aria-pressed={advanceDealer} className={advanceDealer ? styles.progressActive : ""} onClick={() => setAdvanceDealer(true)}>親移動</button></div></div>
          <p className={styles.ruleNote}>{advanceDealer ? "親移動・本場＋1" : "同じ局・本場も維持"}</p>
        </>}
        {review && event && <><div className={styles.scoreHeading}><strong>チョンボ・清算確認</strong></div><Preview draft={draft} state={state} event={event} getName={getName} /></>}
      </div>
      <footer className={styles.sheetFooter}>
        {error && <p role="alert" className={styles.negative}>{error}</p>}
        <button type="button" className={styles.confirmButton} disabled={!valid} onClick={() => review && event ? onSave(event) : setReview(true)}>{review ? "チョンボを確定" : "清算を確認"}</button>
      </footer>
    </div>
  );
}
