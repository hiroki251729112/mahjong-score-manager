"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { pointDifference, roundLabel, seatWind } from "@/lib/live-mahjong";
import type { LiveDraft, LiveState } from "@/lib/live-mahjong";
import styles from "./live.module.css";

type Props = {
  draft: LiveDraft;
  state: LiveState;
  getName: (id: number) => string;
  roundChanges?: Record<number, number>;
  mutationDisabled?: boolean;
  onPlayer?: (id: number) => void;
  onRiichi?: (id: number) => void;
  onCall?: (id: number) => void;
  onRoundEnd?: () => void;
  dice?: ReactNode;
  openingMemberId?: number;
  draw?: { tenpai: number[]; gain: number; loss: number; onToggle: (id: number) => void };
};

const seats = [styles.seatEast, styles.seatSouth, styles.seatWest, styles.seatNorth];
// These are the physical positions on the screen, not the changing seat winds.
const edgePositions = ["bottom", "right", "top", "left"] as const;
const edgeArrows = ["↓", "→", "↑", "←"] as const;
const signed = (n: number) => n === 0 ? "±0" : `${n > 0 ? "+" : ""}${n.toLocaleString("ja-JP")}`;

export function LiveTable({ draft, state, getName, roundChanges, mutationDisabled = false, onPlayer, onRiichi, onCall, onRoundEnd, dice, openingMemberId, draw }: Props) {
  const [referenceId, setReferenceId] = useState<number | null>(null);
  useEffect(() => {
    const clear = () => setReferenceId(null);
    const onVisibility = () => { if (document.hidden) clear(); };
    const clearPrimaryPointer = (event: PointerEvent) => { if (event.isPrimary) clear(); };
    window.addEventListener("blur", clear);
    window.addEventListener("pointerup", clearPrimaryPointer);
    window.addEventListener("pointercancel", clearPrimaryPointer);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", clear);
      window.removeEventListener("pointerup", clearPrimaryPointer);
      window.removeEventListener("pointercancel", clearPrimaryPointer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  const comparing = !draw && referenceId !== null;
  const openingIndex = !draw && !comparing && draft.order.length === 4 && openingMemberId !== undefined
    ? draft.order.indexOf(openingMemberId) : -1;
  const openingWind = openingIndex >= 0 ? seatWind(draft, state, draft.order[openingIndex]) : "";
  const stopComparison = (id: number) => setReferenceId((current) => current === id ? null : current);

  return (
    <div className={styles.boardStage}>
      <section className={`${styles.board} ${draw ? styles.drawBoard : ""} ${dice && !draw ? styles.boardWithDice : ""}`} aria-label={draw ? "テンパイ者選択" : "卓の持ち点表示"}>
        {draft.order.map((memberId, index) => {
          const point = state.points[memberId];
          const name = getName(memberId);
          const parent = memberId === state.dealerId;
          const riichi = state.riichi.includes(memberId);
          const called = state.called.includes(memberId);
          const selected = draw?.tenpai.includes(memberId) ?? false;
          const change = draw ? (selected ? draw.gain : -draw.loss) : (roundChanges?.[memberId] ?? 0);
          const difference = comparing ? pointDifference(state, memberId, referenceId!) : 0;
          const isReference = comparing && referenceId === memberId;
          const isDifference = comparing && !isReference;
          const label = isDifference ? signed(difference) : point.toLocaleString("ja-JP");
          const nameSize = `min(3.8cqw, ${(draw ? 32 : 24) / Math.max(1, Array.from(name).length)}cqw)`;
          const pointSize = `min(7.6cqw, ${(draw ? 67 : 53) / Math.max(1, label.length)}cqw)`;
          const colorValue = isDifference ? difference : point;
          const scoreClass = colorValue < 0 ? styles.negative : isDifference && colorValue > 0 ? styles.positive : "";
          const information = (
            <>
              <div className={styles.seatHeading}>
                <span className={styles.windTag}>{seatWind(draft, state, memberId)}</span>
                <span className={styles.seatName} style={{ fontSize: nameSize }}>{name}</span>
                {parent && <span className={styles.parentTag}>親</span>}
              </div>
              <div className={`${styles.seatPoint} ${scoreClass}`} style={{ fontSize: pointSize }}>{label}</div>
              <div className={`${styles.seatChange} ${!comparing && change > 0 ? styles.positive : !comparing && change < 0 ? styles.negative : ""}`}
                aria-label={!comparing && !draw && change !== 0 ? `直前の局の増減 ${signed(change)}点` : undefined}>
                {isReference ? "点差の基準" : isDifference ? `${point.toLocaleString("ja-JP")}点` : draw || change !== 0 ? signed(change) : "\u00a0"}
                {draw ? <span className={styles.drawStatus}> · {selected ? "聴牌" : "不聴"}{riichi ? "（立直）" : ""}</span> : null}
              </div>
            </>
          );
          const opening = index === openingIndex;
          const seatClass = `${styles.seat} ${seats[index]} ${parent ? styles.dealer : ""} ${selected ? styles.tenpai : ""} ${isReference ? styles.comparisonSeat : ""} ${opening ? styles.openingSeat : ""}`;
          return draw ? (
            <button key={memberId} type="button" className={`${seatClass} ${styles.drawSeat}`}
              aria-pressed={selected} disabled={riichi} onClick={() => draw.onToggle(memberId)}
              aria-label={`${seatWind(draft, state, memberId)} ${name} ${selected ? "テンパイ" : "ノーテン"}`}>
              {information}
            </button>
          ) : (
            <div className={seatClass} key={memberId}>
              {opening && <span className={styles.openingBadge}>開門</span>}
              <div className={styles.seatScoreWrap}>
                <button type="button" className={styles.seatScore} disabled={!!state.endReason || mutationDisabled} onClick={() => onPlayer?.(memberId)}
                  aria-label={`${seatWind(draft, state, memberId)} ${name} ${point.toLocaleString("ja-JP")}点の操作`}>{information}</button>
                <button type="button" className={`${styles.seatManage} ${isReference ? styles.comparisonActive : ""}`}
                  aria-label={`${name}を基準に点差を表示（押している間）`}
                  aria-pressed={isReference}
                  title="押している間だけ点差表示"
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary) return;
                    e.preventDefault();
                    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* window release handlers are the fallback */ }
                    setReferenceId(memberId);
                  }}
                  onPointerUp={(e) => { if (e.isPrimary) stopComparison(memberId); }}
                  onPointerCancel={(e) => { if (e.isPrimary) stopComparison(memberId); }}
                  onLostPointerCapture={() => stopComparison(memberId)}
                  onKeyDown={(e) => {
                    if (e.key !== " " && e.key !== "Enter") return;
                    e.preventDefault();
                    if (!e.repeat) setReferenceId(memberId);
                  }}
                  onKeyUp={(e) => {
                    if (e.key !== " " && e.key !== "Enter") return;
                    e.preventDefault();
                    stopComparison(memberId);
                  }}
                  onBlur={() => stopComparison(memberId)}
                  onContextMenu={(e) => e.preventDefault()}
                >±</button>
              </div>
              <div className={styles.seatActions}>
                <button type="button" disabled={!!state.endReason || mutationDisabled || riichi} onClick={() => onCall?.(memberId)}
                  className={`${styles.callButton} ${called ? styles.actionDone : ""}`}
                  aria-pressed={called} aria-label={`${name} ${called ? "副露を取り消す" : "副露を記録"}`}><span className={styles.tileMark} aria-hidden="true"><i/><i/><i/></span>{called ? "副露 ✓" : "副露"}</button>
                <button type="button" disabled={!!state.endReason || mutationDisabled || (!riichi && (called || point < 1000))} onClick={() => onRiichi?.(memberId)}
                  className={`${styles.riichiButton} ${riichi ? styles.actionDone : ""}`}
                  aria-pressed={riichi} aria-label={`${name} ${riichi ? "立直を取り消す" : "立直を記録"}`}><span className={styles.stickMark} aria-hidden="true"><i/></span>{riichi ? "立直 ✓" : "立直"}</button>
              </div>
            </div>
          );
        })}
        {draft.order.length === 3 && <div className={styles.emptySeat} aria-hidden="true">三人麻雀</div>}
        <div className={`${styles.center} ${dice && !draw && !comparing ? styles.centerWithDice : ""}`}>
          {draw ? (
            <>
              <span className={styles.centerCaption}>流局</span>
              <strong className={styles.centerRound}>{draw.tenpai.length}人</strong>
              <span className={styles.centerCaption}>テンパイ</span>
            </>
          ) : comparing ? (
            <>
              <span className={styles.centerCaption}>点差表示</span>
              <strong className={styles.comparisonName}>{getName(referenceId!)}</strong>
              <span className={styles.centerCaption}>との差</span>
              <span className={styles.centerCaption}>離すと元に戻る</span>
            </>
          ) : (
            <>
              <span className={styles.centerRound}>{roundLabel(state.roundIndex, draft.order.length)}</span>
              <span className={styles.centerCaption}>{state.honba}本場 · 供託{state.deposits}本</span>
              {dice}
              <button type="button" className={styles.roundEnd} disabled={mutationDisabled} onClick={onRoundEnd}>
                <span aria-hidden="true" className={styles.roundArrow}>→</span>
                <span>{state.endReason ? "対戦終了" : "局終了"}</span>
              </button>
            </>
          )}
        </div>
        {openingIndex >= 0 && (
          <div className={styles.openingEdge} data-position={edgePositions[openingIndex]}
            role="status" aria-label={`開門：${openingWind}家、${getName(draft.order[openingIndex])}の山`}>
            <span className={styles.openingEdgeBadge} aria-hidden="true">
              <span className={styles.openingEdgeArrow}>{edgeArrows[openingIndex]}</span>
              <strong>{openingWind}</strong>
              <small>開門</small>
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
