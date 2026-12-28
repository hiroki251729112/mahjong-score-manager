"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { DIE_ORIENTATION, rollDice } from "@/lib/dice";
import type { DicePair, DieFace, WallOpening } from "@/lib/dice";
import styles from "./dice.module.css";
import liveStyles from "./live.module.css";

const ROLL_MS = 1800;
const ZOOM_HOLD_MS = 5000;
const GUIDE_MS = 30_000;
const SOUND_KEY = "mahjong-dice-sound";
const GUIDE_KEY = "mahjong-dice-wall-guide";
const faces: DieFace[] = [1, 2, 3, 4, 5, 6];
const pips: Record<DieFace, number[]> = {
  1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9],
  5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9],
};

type Motion = { tilt: number; direction: number; duration: number };
const initialMotion: [Motion, Motion] = [
  { tilt: -9, direction: 1, duration: 1700 },
  { tilt: 12, direction: -1, duration: ROLL_MS },
];

// Cosmetic variation only. Neither this nor the audio can affect the draw.
function visualMotion(index: 0 | 1): Motion {
  const side = index === 0 ? -1 : 1;
  return {
    tilt: side * (5 + Math.random() * 14),
    direction: Math.random() < .5 ? -1 : 1,
    duration: index === 0 ? 1650 + Math.round(Math.random() * 100) : ROLL_MS,
  };
}

function Die({ value, index, rolling, motion }: { value: DieFace; index: 0 | 1; rolling: boolean; motion: Motion }) {
  const [x, y] = DIE_ORIENTATION[value];
  const direction = motion.direction;
  // The extra whole rotations change only the animation, not the final face.
  const style = {
    "--face-x": x + "deg",
    "--face-y": y + "deg",
    "--spin-x": x + direction * 1080 + "deg",
    "--spin-y": y - direction * 720 + "deg",
    "--spin-z": direction * 720 + "deg",
    "--direction": direction,
    "--tilt": motion.tilt + "deg",
    "--duration": motion.duration + "ms",
  } as CSSProperties;
  return <span className={`${styles.dieSlot} ${index === 0 ? styles.left : styles.right + " " + styles.redDie} ${rolling ? styles.rolling : ""}`} style={style} aria-hidden="true">
    <span className={styles.shadow}/>
    <span className={styles.flight}>
      <span className={styles.cube}>
        {faces.map(face=><span key={face} className={`${styles.face} ${styles["face"+face]}`}>
          {pips[face].map(position=><span key={position} className={`${styles.pip} ${face===1 ? styles.redPip : ""}`}
            style={{gridRow: Math.floor((position-1)/3)+1, gridColumn: (position-1)%3+1}}/>)}
        </span>)}
      </span>
    </span>
  </span>;
}

// Existing impact sound. Start the context from the user's roll-button gesture.
function makeRollSound(duration: number): AudioContext | null {
  let context: AudioContext | null = null;
  try {
    const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Audio) return null;
    context = new Audio();
    const ctx = context;
    void ctx.resume().catch(()=>{});
    const master = ctx.createGain();
    master.gain.value = 0.48;
    master.connect(ctx.destination);
    const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .045), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i=0;i<data.length;i++) data[i] = Math.random()*2-1; // sound texture only
    // Rapid clicks against the chamber and each other, slowing to a stop.
    const impacts = duration < 500
      ? [[0.04,.5],[.18,.25]]
      : [[.04,.55],[.09,.42],[.15,.65],[.21,.38],[.27,.55],[.34,.41],[.40,.58],[.47,.38],[.54,.48],[.61,.40],[.69,.48],[.77,.32],[.86,.43],[.95,.36],[1.05,.29],[1.16,.35],[1.28,.25],[1.42,.30],[1.57,.22],[1.69,.20]];
    const start = ctx.currentTime + .025;
    impacts.forEach(([time, strength], i) => {
      const at = start + time;
      const source = ctx.createBufferSource();
      source.buffer = noise;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = i%2===0 ? 2300 : 1450;
      filter.Q.value = .75;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(strength,at);
      gain.gain.exponentialRampToValueAtTime(.001,at+.030);
      source.connect(filter).connect(gain).connect(master);
      source.start(at);
      source.stop(at+.040);
      const knock = ctx.createOscillator();
      knock.type = "sine";
      knock.frequency.setValueAtTime(240 + (i%3)*60, at);
      knock.frequency.exponentialRampToValueAtTime(110,at+.035);
      const envelope=ctx.createGain();
      envelope.gain.setValueAtTime(strength*.23,at);
      envelope.gain.exponentialRampToValueAtTime(.001,at+.032);
      knock.connect(envelope).connect(master);
      knock.start(at);
      knock.stop(at+.040);
    });
    return ctx;
  } catch {
    if (context && context.state !== "closed") void context.close().catch(()=>{});
    return null;
  }
}

export function useDiceRoller(contextKey = "setup") {
  const [sound, setSound] = useState(true);
  const [guide, setGuide] = useState(true);
  const [roll, setRoll] = useState<{ contextKey: string; id: number; values: DicePair; motion: [Motion, Motion] } | null>(null);
  const [rolling, setRolling] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [guideDeadline, setGuideDeadline] = useState(0);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const lock = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const guideTimer = useRef<number | undefined>(undefined);
  const zoomTimer = useRef<number | undefined>(undefined);
  const audio = useRef<AudioContext | null>(null);

  const stopSound = () => {
    const context=audio.current;
    audio.current=null;
    if (context && context.state !== "closed") void context.close().catch(()=>{});
  };

  useEffect(() => {
    try { setSound(localStorage.getItem(SOUND_KEY)!=="off"); setGuide(localStorage.getItem(GUIDE_KEY)!=="off"); } catch { /* storage unavailable */ }
    return () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(guideTimer.current);
      window.clearTimeout(zoomTimer.current);
      const ctx=audio.current;
      audio.current=null;
      if (ctx && ctx.state !== "closed") void ctx.close().catch(()=>{});
    };
  }, []);

  // When a hand ends (or the scorekeeper moves back), its previous opening
  // must not be presented as the new hand's opening.
  useEffect(() => {
    window.clearTimeout(timer.current);
    window.clearTimeout(guideTimer.current);
    window.clearTimeout(zoomTimer.current);
    setZoomed(false);
    setGuideDeadline(0);
    lock.current = false;
    setRolling(false);
    setRoll(null);
    setError("");
    stopSound();
  }, [contextKey]);

  const toggleGuide = () => {
    const next = !guide;
    setGuide(next);
    try { localStorage.setItem(GUIDE_KEY, next ? "on" : "off"); } catch { /* storage unavailable */ }
  };

  const toggleSound = () => {
    const next=!sound;
    setSound(next);
    if (!next) stopSound();
    try { localStorage.setItem(SOUND_KEY,next?"on":"off"); } catch { /* storage unavailable */ }
  };

  const closeZoom = () => {
    window.clearTimeout(zoomTimer.current);
    setZoomed(false);
  };

  const startRoll = () => {
    if (lock.current) return;
    setError("");
    let values: DicePair;
    try { values=rollDice(); }
    catch { setError("サイコロの乱数を取得できませんでした。もう一度お試しください。"); return; }
    window.clearTimeout(guideTimer.current);
    setGuideDeadline(0);
    lock.current=true;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration=reduced ? 300 : ROLL_MS;
    window.clearTimeout(zoomTimer.current);
    setZoomed(true);
    setRoll({contextKey,id:++sequence.current,values,motion:[visualMotion(0),visualMotion(1)]});
    setRolling(true);
    stopSound();
    if (sound) audio.current=makeRollSound(duration);
    timer.current=window.setTimeout(()=>{
      lock.current=false;
      setRolling(false);
      // Keep the stopped dice enlarged briefly so the player can read them.
      zoomTimer.current = window.setTimeout(() => setZoomed(false), ZOOM_HOLD_MS);
      stopSound();
      // The opening guidance expires, not the dice result.
      setGuideDeadline(Date.now() + GUIDE_MS);
      guideTimer.current = window.setTimeout(() => setGuideDeadline(0), GUIDE_MS);
    },duration);
  };

  // The timestamp also prevents stale highlighting after the app was in the background.
  const currentRoll = roll?.contextKey === contextKey ? roll : null;
  const guideVisible = !!currentRoll && !rolling && guideDeadline > Date.now();
  return { sound, guide, guideVisible, roll: currentRoll, rolling, zoomed: !!currentRoll && zoomed, error, toggleSound, toggleGuide, startRoll, closeZoom };
}

type DiceController = ReturnType<typeof useDiceRoller>;

function Chamber({ controller }: { controller: DiceController }) {
  const { roll, rolling } = controller;
  const values: DicePair = roll?.values ?? [1, 6];
  return <span className={styles.machinePlate} aria-hidden="true"><span className={styles.chamber}>
    <span className={styles.stage} key={roll?.id ?? 0}>
      <Die value={values[0]} index={0} rolling={rolling} motion={roll?.motion[0] ?? initialMotion[0]}/>
      <Die value={values[1]} index={1} rolling={rolling} motion={roll?.motion[1] ?? initialMotion[1]}/>
    </span>
  </span></span>;
}

function rollDescription(controller: DiceController) {
  if (controller.error) return controller.error;
  if (controller.rolling) return "回転中…";
  if (controller.roll) {
    const [a,b] = controller.roll.values;
    return `${a} + ${b} = ${a+b}`;
  }
  return "タップして振る";
}

type OpeningGuide = { opening: WallOpening; seats: { id: number; name: string; wind: string }[] };
// Screen positions are fixed by draft.order: bottom, right, top, left.
// A pointer identifies the wall owner, not the direction of drawing tiles.
const TABLE_ARROWS = ["↓", "→", "↑", "←"];
const TABLE_AREAS = ["bottom", "right", "top", "left"];

function WallGuide({ data }: { data: OpeningGuide }) {
  const { opening, seats } = data;
  const { skip, first, seatIndex } = opening;
  const target = seats[seatIndex];
  const wallColumns = Array.from({length:17}, (_, index) => 17-index);
  return <section className={styles.guide}>
    <div className={styles.guideHeading}><h3>開門位置</h3><span>四人麻雀・1回振り</span></div>
    <div className={styles.guideTable} aria-label={`開門するのは${target.wind}家、${target.name}の山`}>
      {seats.map((seat, index) => <div key={seat.id} style={{gridArea: TABLE_AREAS[index]}}
        className={`${styles.guideSeat} ${index === seatIndex ? styles.guideSeatTarget : ""}`}>
        <span className={styles.guideWind}>{seat.wind}</span><strong>{seat.name}</strong>
      </div>)}
      <div className={styles.guideCenter} aria-hidden="true">
        <div className={styles.seatCompass}>
          <div className={styles.compassTotal}><strong>{skip}</strong><span>合計</span></div>
          <span className={`${styles.compassArrow} ${styles["compass"+TABLE_AREAS[seatIndex]]}`}>{TABLE_ARROWS[seatIndex]}</span>
        </div>
      </div>
    </div>
    <div className={styles.openingResult}>
      <strong>{target.wind}家の山から</strong>
      <span>{target.name}の山 · 右から{skip}列残す</span>
    </div>
    <div className={styles.wallDiagram}>
      <div className={styles.wallCaption}><span>山の持ち主から見た左</span><span>右 （数える側）</span></div>
      <div className={styles.wallFlow} aria-hidden="true">
        <div className={styles.cutMarker} style={{gridColumn: `1 / span ${17-skip}`}}>
          <span className={styles.flowStart}>ここから</span>
        </div>
      </div>
      <div className={styles.wall} role="img" aria-label={`右から${skip}列を残し、${first}列目と${first+1}列目が最初の4枚`}>
        {wallColumns.map(n => <div key={n}
          className={`${styles.stack} ${n<=skip ? styles.stackReserved : ""} ${n===first || n===first+1 ? styles.stackFirst : ""} ${n===skip ? styles.stackCut : ""}`}>
          <i/><i/><span>{n}</span>
        </div>)}
      </div>
      <div className={styles.wallLegend}><span><i/>親が最初に取る4枚</span><span><i/>右に残す{skip}列</span></div>
    </div>
  </section>;
}

// Both views share the same controller, including the opening guide.
export function DiceRoller({ controller, compact = false, onClose, openingGuide, fourPlayer = false, inHand = false }: {
  controller: DiceController; compact?: boolean; onClose?: () => void;
  openingGuide?: OpeningGuide | null; fourPlayer?: boolean; inHand?: boolean;
}) {
  const { sound, guide, guideVisible, roll, rolling, zoomed, error, startRoll, toggleSound, toggleGuide, closeZoom } = controller;
  const status = rollDescription(controller);
  const open = guide && guideVisible && !rolling ? openingGuide?.opening : undefined;
  if (compact) return <div className={styles.compact} data-dice-zoom={zoomed ? "true" : undefined}>
    <div className={styles.compactLens}>
      <button type="button" className={styles.chamberButton} onClick={startRoll} disabled={rolling}
        aria-label="中央のサイコロを振る" aria-describedby="live-dice-status">
        <Chamber controller={controller}/>
      </button>
      {zoomed && !rolling && <button type="button" className={styles.closeZoom}
        onClick={closeZoom} aria-label="拡大表示を閉じる">×</button>}
      <span id="live-dice-status" className={`${styles.compactStatus} ${error ? styles.error : ""}`}
        role="status" aria-live="polite" aria-atomic="true">
        {!error && !rolling && roll ? (
          <span className={styles.compactEquation}>
            <span>{roll.values[0]} + {roll.values[1]} = </span>
            <strong className={styles.compactTotal}>{roll.values[0] + roll.values[1]}</strong>
          </span>
        ) : error ? "再試行してください" : status}
      </span>
    </div>
  </div>;
  return <section className={styles.panel}>
    <div className={liveStyles.modalTitle}>
      <h2>サイコロ</h2>
      <button type="button" className={liveStyles.toolbarButton} onClick={onClose}>閉じる</button>
    </div>
    <div className={styles.mechanism}>
      <button type="button" className={styles.chamberButton} onClick={startRoll} disabled={rolling} aria-label="サイコロを振る">
        <Chamber controller={controller}/>
      </button>
    </div>
    <div className={styles.result} aria-live="polite" aria-atomic="true">
      {rolling ? <p className={styles.status}>回転中…</p> : roll ? (
        <div className={styles.equation}><span>{roll.values[0]}</span><span className={styles.operator}>+</span><span>{roll.values[1]}</span><span className={styles.operator}>=</span><strong>{roll.values[0]+roll.values[1]}</strong></div>
      ) : <p className={styles.status}>サイコロをタップして振る</p>}
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <button type="button" className={styles.rollButton} onClick={startRoll} disabled={rolling}>
      {rolling ? "回転中…" : roll ? "もう一度振る" : "サイコロを振る"}
    </button>
    <div className={styles.controls}>
      {fourPlayer && <button type="button" className={styles.soundButton} aria-pressed={guide} onClick={toggleGuide}>
        <span>開門ガイド</span><span className={guide?styles.soundOn:styles.soundOff}>{guide?"ON":"OFF"}</span>
      </button>}
      <button type="button" className={styles.soundButton} aria-pressed={sound} onClick={toggleSound}>
        <span>効果音</span><span className={sound?styles.soundOn:styles.soundOff}>{sound?"ON":"OFF"}</span>
      </button>
    </div>
    {open && openingGuide && <WallGuide data={openingGuide}/>}
    {inHand && !fourPlayer && <p className={styles.status}>三人麻雀の開門位置は牌山の積み方によって異なるため、出目のみ表示します。</p>}
  </section>;
}
