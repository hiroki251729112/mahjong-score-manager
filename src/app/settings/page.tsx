"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import MusicWebSearch from "@/components/MusicWebSearch";
import {
  DEFAULT_MUSIC, MAX_MUSIC_BYTES, audioDuration, deleteMusicTrack, downloadMusic, loadMusicSettings,
  loadMusicTracks, musicTime, replaceMusic, saveMusicSettings, updateMusicTrack,
} from "@/lib/riichi-music";
import type { MusicSettings, MusicTrack } from "@/lib/riichi-music";
import { MAX_VIDEO_BYTES, musicEnd, prepareMusicImport, trimLargeMusic, validateMusicRange } from "@/lib/music-media";
import type { LocalMusic } from "@/lib/music-media";
import { MusicVolume } from "@/lib/music-volume";
import { MusicSettingsAutosave } from "@/lib/music-settings-autosave";
import type { SaveStatus } from "@/lib/music-settings-autosave";

type Member = { id: number; name: string };
type ChosenFile = LocalMusic & { duration: number };
const card = "space-y-4 rounded-2xl border border-[#365c42] bg-[#141414] p-4";
const button = "rounded-xl border border-[#365c42] px-4 py-3 text-sm font-semibold disabled:opacity-40";
const primary = "rounded-xl bg-[#267344] px-4 py-3 font-semibold text-white disabled:opacity-40";
const field = "w-full rounded-xl border border-[#365c42] p-3";
const errorText = (error: unknown) => error && typeof error === "object" && "message" in error
  ? String(error.message) : "操作に失敗しました。もう一度お試しください。";

export default function SettingsPage() {
  const router = useRouter();
  const [userId, setUserId] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [settings, setSettings] = useState<MusicSettings>({ ...DEFAULT_MUSIC });
  const saveQueue = useRef<MusicSettingsAutosave | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");
  const lock = useRef(false);
  const [memberId, setMemberId] = useState<number | null>(null);
  const selected = tracks.find(t => t.member_id === memberId) ?? null;
  const [chosen, setChosen] = useState<ChosenFile | null>(null);
  const [title, setTitle] = useState("");
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [workStatus, setWorkStatus] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const duration = chosen?.duration ?? selected?.duration_seconds ?? 0;
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const preview = useRef<HTMLAudioElement>(null);
  const previewVolume = useRef<MusicVolume | null>(null);
  const previewGeneration = useRef(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const [webSearchOpen, setWebSearchOpen] = useState(false);
  const editor = useRef<HTMLElement>(null);
  useEffect(() => {
    if (memberId !== null) editor.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [memberId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (!user || authError) { if (active) router.replace("/login"); return; }
        const [music, allTracks, memberResult] = await Promise.all([
          loadMusicSettings(user.id), loadMusicTracks(user.id),
          supabase.from("members").select("id,name").eq("user_id", user.id).order("name"),
        ]);
        if (memberResult.error) throw memberResult.error;
        if (!active) return;
        setUserId(user.id);
        setMembers((memberResult.data ?? []) as Member[]);
        setSettings(music);
        saveQueue.current = new MusicSettingsAutosave(music,
          value => saveMusicSettings(user.id, value),
          status => { if (active) setSaveStatus(status); });
        setTracks(allTracks);
      } catch (e) {
        if (active) setLoadError("設定を読み込めませんでした。立直音楽用のSQLの実行状況を確認してください。" + "（" + errorText(e) + "）");
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [router]);

  useEffect(() => {
    let active = true;
    let url = "";
    setPreviewUrl("");
    setPreviewError("");
    setPreviewLoading(Boolean(chosen || selected));
    setPreviewPlaying(false);
    setPreviewTime(0);
    previewGeneration.current++;
    const previousAudio = preview.current;
    previousAudio?.pause();
    previewVolume.current?.dispose();
    previewVolume.current = null;
    if (chosen || selected) void (async () => {
      try {
        const blob = chosen?.file ?? await downloadMusic(selected!);
        if (!active) return;
        url = URL.createObjectURL(blob);
        setPreviewUrl(url);
      } catch {
        if (active) setPreviewError("試聴用の音楽を読み込めませんでした。");
      } finally { if (active) setPreviewLoading(false); }
    })();
    return () => {
      active = false;
      previousAudio?.pause();
      if (url) URL.revokeObjectURL(url);
    };
  }, [chosen, selected]);

  useEffect(() => {
    return () => {
      previewGeneration.current++;
      previewVolume.current?.dispose();
      previewVolume.current = null;
    };
  }, [previewUrl]);

  // The latest settings are queued automatically; the home link also waits
  // for the last write so immediate navigation cannot lose a slider change.
  useEffect(() => {
    const online = () => { if (saveQueue.current?.pending) void saveQueue.current.flush(); };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (saveQueue.current?.pending) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("online", online);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, []);

  const changeSettings = (patch: Partial<MusicSettings>) => {
    const queue = saveQueue.current;
    if (!queue) return;
    const next = queue.change(patch);
    setSettings(next);
    if (patch.volume !== undefined) previewVolume.current?.setVolume(next.volume);
  };

  const clearMessages = () => { setNotice(""); setErr(""); };
  const chooseMember = (id: number) => {
    if (lock.current) return;
    preview.current?.pause();
    setWebSearchOpen(false);
    const track = tracks.find(t => t.member_id === id);
    setMemberId(id); setChosen(null); setTitle(track?.title ?? ""); setStart(track?.start_seconds ?? 0);
    setEnd(track ? musicEnd(track) : 0);
    if (fileInput.current) fileInput.current.value = "";
    clearMessages();
  };

  const chooseFile = async (file: File | undefined) => {
    if (!file || lock.current) return;
    setWebSearchOpen(false);
    lock.current = true; setBusy(true); clearMessages();
    previewGeneration.current++;
    preview.current?.pause();
    setWorkStatus("音声を準備中…"); setProgress(null);
    try {
      const imported = await prepareMusicImport(file, setProgress);
      const length = await audioDuration(imported.file);
      setChosen({ ...imported, duration: length });
      setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, 200));
      setStart(0); setEnd(length);
    } catch (e) { setErr(errorText(e)); }
    finally {
      if (fileInput.current) fileInput.current.value = "";
      lock.current = false; setBusy(false); setWorkStatus(""); setProgress(null);
    }
  };

  const saveTrack = async () => {
    if (memberId === null || lock.current || (!chosen && !selected)) return;
    setWebSearchOpen(false);
    lock.current = true; setBusy(true); clearMessages();
    previewGeneration.current++;
    preview.current?.pause();
    setWorkStatus("曲を保存中…"); setProgress(null);
    try {
      validateMusicRange(start, end, duration);
      let track: MusicTrack, warning = "";
      let trimmed = false;
      if (chosen) {
        let file = chosen.file, length = chosen.duration, from = start, to = end;
        if (file.size > MAX_MUSIC_BYTES) {
          setWorkStatus("指定した範囲を切り出し中…");
          file = await trimLargeMusic(file, start, end, length, setProgress);
          length = await audioDuration(file);
          from = 0; to = length;
          trimmed = true;
          setWorkStatus("曲を保存中…"); setProgress(null);
        }
        ({ track, warning } = await replaceMusic(userId, memberId, selected, file, title, length, from, to));
      } else {
        track = await updateMusicTrack(selected!, title, start, end);
      }
      setTracks(previous => [...previous.filter(t => t.member_id !== memberId), track]);
      setChosen(null);
      setTitle(track.title); setStart(track.start_seconds); setEnd(musicEnd(track));
      setNotice((trimmed ? "指定範囲だけ切り出して保存しました。" : "曲を保存しました。") + (warning ? " " + warning : ""));
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); setWorkStatus(""); setProgress(null); }
  };

  const deleteTrack = async () => {
    if (!selected || lock.current || !window.confirm("登録した立直音楽を削除しますか？")) return;
    setWebSearchOpen(false);
    lock.current = true; setBusy(true); clearMessages();
    preview.current?.pause();
    try {
      const warning = await deleteMusicTrack(selected);
      setTracks(previous => previous.filter(t => t.member_id !== selected.member_id));
      setChosen(null); setTitle(""); setStart(0); setEnd(0);
      setNotice("曲を削除しました。" + (warning ? " " + warning : ""));
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  };

  const audition = () => {
    const player = preview.current;
    if (!player || !duration || start < 0 || start >= end || end > duration) return;
    setWebSearchOpen(false);
    const generation = ++previewGeneration.current;
    setPreviewError("");
    try {
      if (!previewVolume.current) previewVolume.current = new MusicVolume(player);
      const volume = previewVolume.current;
      volume.setVolume(saveQueue.current?.value.volume ?? settings.volume);
      player.currentTime = start;
      setPreviewTime(start);
      const ready = volume.activate();
      const playback = player.play();
      setPreviewPlaying(true);
      void Promise.all([ready, playback]).catch(() => {
        if (previewGeneration.current !== generation) return;
        player.pause();
        setPreviewPlaying(false);
        setPreviewError("曲を再生できませんでした。もう一度お試しください。");
      });
    } catch {
      setPreviewPlaying(false);
      setPreviewError("曲を再生できませんでした。");
    }
  };

  const stopPreview = () => {
    previewGeneration.current++;
    preview.current?.pause();
    setPreviewPlaying(false);
  };

  // Keep at least one second between handles when possible. Short clips
  // can still be imported, and full-length legacy endpoints are preserved.
  const minGap = Math.min(1, duration);
  const startMax = Math.max(0, end - minGap);
  const endMin = Math.min(duration, start + minGap);
  const rangeValid = duration > 0 && start >= 0 && start < end && end <= duration;
  const setRangeStart = (value: number) => {
    stopPreview();
    const next = Math.max(0, Math.min(startMax, Number.isFinite(value) ? value : 0));
    setStart(next); setPreviewTime(next);
  };
  const setRangeEnd = (value: number) => {
    stopPreview();
    const next = Math.max(endMin, Math.min(duration, Number.isFinite(value) ? value : duration));
    setEnd(next); setPreviewTime(Math.min(previewTime, next));
  };
  const resetRange = () => {
    stopPreview(); setStart(0); setEnd(duration); setPreviewTime(0);
  };

  const volumeControl = () => (
    <label className="block space-y-2">
      <span className="flex justify-between text-sm">音量 <strong>{settings.volume}%</strong></span>
      <input className="w-full accent-[#86c99d]" type="range" min={0} max={100} step={5} value={settings.volume}
        disabled={busy} onChange={e => changeSettings({ volume: Number(e.target.value) })} />
    </label>
  );

  return (
    <main className="mx-auto min-h-screen max-w-lg space-y-5 bg-[#090909] p-4 pb-10">
      <Link href="/" className="inline-block text-sm text-[#a7dfb8]" onClick={e => {
        if (busy) { e.preventDefault(); return; }
        if (!saveQueue.current?.pending) return;
        e.preventDefault();
        void (async () => {
          if (await saveQueue.current?.flush()) router.push("/");
          else window.alert("設定を保存できませんでした。通信状況を確認して、再試行してください。");
        })();
      }}>← ホームへ戻る</Link>
      <h1 className="text-2xl font-bold">設定</h1>
      {loading ? <p role="status" className="text-gray-500">読み込み中…</p> : loadError ? (
        <section className={card}>
          <p role="alert" className="text-sm text-[#fb7185]">{loadError}</p>
          <button className={button} onClick={() => window.location.reload()}>再読み込み</button>
        </section>
      ) : (
        <>
          <section className={card}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">立直音楽</h2>
              <button type="button" role="switch" aria-checked={settings.enabled} aria-label="立直音楽"
                disabled={busy} onClick={() => changeSettings({ enabled: !settings.enabled })}
                className={`min-w-20 rounded-full border px-4 py-2 font-bold ${settings.enabled ? "border-[#86c99d] bg-[#267344]" : "border-[#444444] bg-[#222222] text-gray-500"}`}>
                {settings.enabled ? "ON" : "OFF"}
              </button>
            </div>
            {volumeControl()}
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-sm font-semibold">複数人が立直した場合</legend>
              <div className="grid grid-cols-2 gap-2">
                {([{ value: "first", label: "先制立直優先" }, { value: "latest", label: "追っかけ立直優先" }] as const).map(item => (
                  <button type="button" key={item.value} aria-pressed={settings.priority === item.value}
                    onClick={() => changeSettings({ priority: item.value })}
                    className={`${button} ${settings.priority === item.value ? "bg-[#193b29] border-[#86c99d] text-[#a7dfb8]" : "bg-[#222222]"}`}>
                    {item.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="flex min-h-6 flex-wrap items-center justify-end gap-2 text-xs" role="status" aria-live="polite">
              {saveStatus === "saved" ? <span className="text-[#a7dfb8]">✓ 自動保存済み</span> :
                saveStatus === "saving" ? <span className="text-gray-500">保存中…</span> :
                  <><span className="text-[#fb7185]">設定を保存できませんでした</span><button type="button" className="text-[#a7dfb8] underline" onClick={() => void saveQueue.current?.flush()}>再試行</button></>}
            </div>
          </section>
          <section className={card}>
            <h2 className="text-lg font-bold">メンバー別の曲</h2>
            {!members.length && <p className="text-sm text-gray-500">メンバー管理でメンバーを追加してください。</p>}
            <div className="divide-y divide-[#333333]">
              {members.map(member => {
                const track = tracks.find(t => t.member_id === member.id);
                return (
                  <button type="button" key={member.id} className={`flex w-full items-center gap-3 rounded-lg p-3 text-left disabled:opacity-50 ${memberId === member.id ? "bg-[#193b29]" : ""}`}
                    onClick={() => chooseMember(member.id)} disabled={busy} aria-pressed={memberId === member.id}>
                    <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#22362a] text-xl text-[#a7dfb8]">♪</span>
                    <span className="min-w-0 flex-1"><strong className="block break-words">{member.name}</strong>
                      <span className="block truncate text-sm text-gray-500">{track ? track.title : "未登録"}</span>
                    </span>
                    <span className="shrink-0 text-sm text-[#a7dfb8]">{track ? "変更" : "登録"}</span>
                  </button>
                );
              })}
            </div>
          </section>
          {memberId !== null && (
            <section ref={editor} className={card}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold break-all">{members.find(m => m.id === memberId)?.name}の立直音楽</h2>
                <button className={button} disabled={busy} onClick={() => { preview.current?.pause(); setWebSearchOpen(false); setMemberId(null); setChosen(null); clearMessages(); }}>閉じる</button>
              </div>
              <div className="space-y-2">
                {webSearchOpen ? (
                  <MusicWebSearch key={memberId} disabled={busy} onClose={() => setWebSearchOpen(false)}
                    onPreview={stopPreview} />
                ) : (
                  <button type="button" disabled={busy} onClick={() => { stopPreview(); setWebSearchOpen(true); }}
                    className="flex w-full items-center justify-center gap-3 rounded-xl border border-[#365c42] bg-[#222222] px-4 py-4 disabled:opacity-40">
                    <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#31543b] text-[#a7dfb8]">
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg>
                    </span>
                    <span className="text-left"><strong className="block">動画を探す</strong><span className="block text-xs text-gray-500">YouTube・Bilibili</span></span>
                  </button>
                )}
                <button type="button" className="flex w-full items-center justify-center gap-3 rounded-xl border border-[#528b65] bg-[#1e3828] px-4 py-4 text-[#d4efdb] disabled:opacity-40"
                  disabled={busy} onClick={() => fileInput.current?.click()}>
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#31543b] text-2xl text-[#a7dfb8]">♪</span>
                  <span className="text-left">
                    <strong className="block">音楽・動画を選択</strong>
                    <span className="block text-xs text-[#a7dfb8]">写真ライブラリ・ファイル</span>
                  </span>
                </button>
                <input ref={fileInput} type="file" accept="audio/*,video/*,.mp3,.m4a,.wav,.aac,.mp4,.mov,.m4v,.webm" className="sr-only" tabIndex={-1}
                  aria-label="音楽・動画ファイルを選択" disabled={busy} onChange={e => void chooseFile(e.target.files?.[0])} />
                <p className="text-xs leading-relaxed text-gray-500">MP4・MOVなどの動画は音声のみを抽出。MP3・M4A・WAV・AACにも対応。動画は最大{MAX_VIDEO_BYTES / (1024 * 1024)}MB、保存音声は最大10MB。</p>
              </div>
              {busy && workStatus && <div className="space-y-2 rounded-xl border border-[#365c42] bg-[#191f1b] p-3" role="status" aria-live="polite">
                <div className="flex items-center justify-between gap-2 text-sm text-[#a7dfb8]"><span>{workStatus}</span>{progress !== null && <strong>{progress}%</strong>}</div>
                {progress !== null && <progress className="h-2 w-full accent-[#86c99d]" value={progress} max={100} />}
              </div>}
              {chosen && <div className="rounded-xl border border-[#365c42] bg-[#191f1b] p-3">
                <p className="break-all text-sm font-semibold text-[#a7dfb8]">{chosen.sourceName}</p>
                <p className="mt-1 text-xs text-gray-500">{chosen.extracted ? "音声抽出済み · " : ""}{chosen.file.name.split(".").pop()?.toUpperCase()} · {(chosen.file.size / (1024 * 1024)).toFixed(2)}MB · {musicTime(chosen.duration)}</p>
                {chosen.file.size > MAX_MUSIC_BYTES && <p className="mt-2 text-xs text-[#fbbf24]">10MBを超えているため、再生範囲を短くしてください。保存時に指定範囲だけ切り出します。</p>}
              </div>}
              {(notice || err) && <p role={err ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${err ? "border-[#6a353b] text-[#fb7185]" : "border-[#365c42] text-[#a7dfb8]"}`}>{err || notice}</p>}
              {(chosen || selected) && (
                <>
                  <label className="block space-y-2">
                    <span className="text-sm font-semibold">曲名</span>
                    <input className={field} value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)} />
                  </label>
                  <div className="space-y-4 rounded-xl border border-[#365c42] bg-[#191f1b] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-sm">再生範囲</strong>
                      <button type="button" disabled={busy} className="text-xs text-[#a7dfb8] underline disabled:opacity-40" onClick={resetRange}>全体に戻す</button>
                    </div>
                    <div>
                      <div className="relative h-5 overflow-hidden rounded-full bg-[#303930]" aria-hidden="true">
                        <div className="absolute inset-y-0 rounded-md bg-[#508b65]" style={{ left: `${duration ? 100 * start / duration : 0}%`, width: `${duration ? 100 * Math.max(0, end - start) / duration : 0}%` }} />
                        {previewPlaying && <div className="absolute inset-y-0 w-0.5 bg-white" style={{left: `${duration ? Math.min(100, 100 * previewTime / duration) : 0}%`}} />}
                      </div>
                      <div className="mt-1 flex justify-between text-xs tabular-nums text-gray-500"><span>0:00</span><span>{musicTime(duration)}</span></div>
                    </div>
                    <label className="block space-y-2">
                      <span className="flex justify-between text-sm">開始位置 <strong className="tabular-nums text-[#a7dfb8]">{musicTime(start)}</strong></span>
                      <input className="w-full accent-[#86c99d]" type="range" min={0} max={Math.max(0, startMax)} step="any" value={start} disabled={busy || startMax <= 0}
                        onChange={e => setRangeStart(Number(e.target.value))} />
                    </label>
                    <label className="block space-y-2">
                      <span className="flex justify-between text-sm">終了位置 <strong className="tabular-nums text-[#a7dfb8]">{musicTime(end)}</strong></span>
                      <input className="w-full accent-[#86c99d]" type="range" min={endMin} max={duration} step="any" value={end} disabled={busy || duration <= endMin}
                        onChange={e => setRangeEnd(Number(e.target.value))} />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-xs text-gray-500">開始秒数
                        <input type="number" inputMode="decimal" min={0} max={startMax} step={0.1}
                          className="mt-1 w-full rounded-lg border border-[#365c42] p-2 tabular-nums text-white"
                          disabled={busy} value={Number(start.toFixed(1))} onChange={e => setRangeStart(Number(e.target.value))} />
                      </label>
                      <label className="block text-xs text-gray-500">終了秒数
                        <input type="number" inputMode="decimal" min={endMin} max={duration} step={0.1}
                          className="mt-1 w-full rounded-lg border border-[#365c42] p-2 tabular-nums text-white"
                          disabled={busy} value={Number(end.toFixed(1))} onChange={e => setRangeEnd(Number(e.target.value))} />
                      </label>
                    </div>
                    <p className="text-center text-sm text-[#a7dfb8]">再生時間 <strong className="tabular-nums">{musicTime(Math.max(0, end - start))}</strong></p>
                  </div>
                  {previewLoading && <p className="text-sm text-gray-500">音楽を読み込み中…</p>}
                  {previewUrl && <>
                    <audio key={previewUrl} ref={preview} src={previewUrl} preload="metadata"
                      onTimeUpdate={e => {
                        const player = e.currentTarget;
                        if (!player.paused && end < duration && player.currentTime >= end) {
                          player.pause();
                          player.currentTime = end;
                        }
                        setPreviewTime(Math.min(player.currentTime, end));
                      }}
                      onEnded={() => setPreviewPlaying(false)}
                      onPause={() => setPreviewPlaying(false)}
                      onError={() => { setPreviewPlaying(false); setPreviewError("曲を再生できませんでした。"); }} />
                    <div className="space-y-3 rounded-xl border border-[#365c42] bg-[#191f1b] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-gray-500">試聴 {musicTime(previewTime)} / {musicTime(duration)}</span>
                        <button className={button} disabled={busy || !rangeValid} type="button" onClick={previewPlaying ? stopPreview : audition}>
                          {previewPlaying ? "停止" : "再生範囲を試聴"}
                        </button>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[#333333]" aria-hidden="true">
                        <div className="h-full bg-[#86c99d]" style={{ width: `${duration ? Math.min(100, 100 * previewTime / duration) : 0}%` }} />
                      </div>
                      {volumeControl()}
                    </div>
                  </>}
                  {previewError && <p role="alert" className="text-sm text-[#fb7185]">{previewError}</p>}
                  <button type="button" className={`${primary} w-full`} disabled={busy || !title.trim() || !rangeValid}
                    onClick={saveTrack}>{busy ? "処理中…" : "曲を保存"}</button>
                  {chosen && <button className={`${button} w-full`} disabled={busy} onClick={() => {
                    stopPreview(); setChosen(null); setTitle(selected?.title ?? ""); setStart(selected?.start_seconds ?? 0); setEnd(selected ? musicEnd(selected) : 0); clearMessages();
                  }}>ファイル選択を取り消す</button>}
                  {selected && !chosen && <button type="button" className={`${button} w-full text-[#fb7185]`} onClick={deleteTrack} disabled={busy}>登録曲を削除</button>}
                </>
              )}
            </section>
          )}
          <p className="text-xs text-gray-500">使用・保存する権利のある音源を登録してください。最大{MAX_MUSIC_BYTES / (1024 * 1024)}MB／曲。</p>
        </>
      )}
    </main>
  );
}
