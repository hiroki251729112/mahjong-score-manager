"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  DEFAULT_MUSIC, MAX_MUSIC_BYTES, audioDuration, deleteMusicTrack, downloadMusic, loadMusicSettings,
  loadMusicTracks, loadMemberMusicSettings, musicTime, replaceMusic, saveMusicSettings, updateMusicTrack,
  saveMemberMusicSettings, setRandomTrackEnabled,
} from "@/lib/riichi-music";
import type { MemberMusicSettings, MusicSettings, MusicTrack } from "@/lib/riichi-music";
import { MAX_VIDEO_BYTES, musicEnd, prepareMusicImport, trimLargeMusic, validateMusicRange } from "@/lib/music-media";
import type { LocalMusic } from "@/lib/music-media";
import { DEFAULT_MEMBER_MUSIC, MAX_TRACKS_PER_MEMBER, fixedMusicTrack, nextMusicSlot } from "@/lib/music-selection";
import type { MemberMusicPreference } from "@/lib/music-selection";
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
  const [editingSlot, setEditingSlot] = useState<number | null>(null);
  const [memberMusic, setMemberMusic] = useState<MemberMusicSettings[]>([]);
  const memberTracks = tracks.filter(t => t.member_id === memberId).sort((a,b) => a.slot-b.slot);
  const preference = memberMusic.find(p => p.member_id === memberId) ?? DEFAULT_MEMBER_MUSIC;
  const fixedTrack = fixedMusicTrack(memberTracks, preference);
  const freeSlot = nextMusicSlot(memberTracks);
  const totalBytes = tracks.reduce((sum, track) => sum + track.size_bytes, 0);
  const selected = memberTracks.find(t => t.slot === editingSlot) ?? null;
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
  const editor = useRef<HTMLElement>(null);
  const trackEditor = useRef<HTMLDivElement>(null);
  const trackList = useRef<HTMLDivElement>(null);
  const returnToTrackList = useRef(false);
  useEffect(() => {
    if (memberId !== null) editor.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [memberId]);
  useEffect(() => {
    if (editingSlot !== null) {
      trackEditor.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else if (returnToTrackList.current) {
      // Wait until React has removed the editor and updated the list.
      returnToTrackList.current = false;
      trackList.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [editingSlot]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (!user || authError) { if (active) router.replace("/login"); return; }
        const [music, allTracks, memberPrefs, memberResult] = await Promise.all([
          loadMusicSettings(user.id), loadMusicTracks(user.id), loadMemberMusicSettings(user.id),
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
        setMemberMusic(memberPrefs);
      } catch (e) {
        if (active) setLoadError("設定を読み込めませんでした。立直音楽の複数曲対応SQLの実行状況を確認してください。" + "（" + errorText(e) + "）");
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
  const resetEditor = (slot: number | null, track?: MusicTrack) => {
    previewGeneration.current++;
    preview.current?.pause();
    setEditingSlot(slot); setChosen(null); setTitle(track?.title ?? ""); setStart(track?.start_seconds ?? 0);
    setEnd(track ? musicEnd(track) : 0);
    if (fileInput.current) fileInput.current.value = "";
    clearMessages();
  };
  const mayDiscard = () => {
    const dirty = chosen || (selected && (title !== selected.title || start !== selected.start_seconds || end !== musicEnd(selected)));
    return !dirty || window.confirm("保存していない曲の変更を破棄して移動しますか？");
  };
  const chooseMember = (id: number) => {
    if (lock.current || !mayDiscard()) return;
    setMemberId(id);
    resetEditor(null);
  };
  const openTrack = (slot: number, track?: MusicTrack) => {
    if (lock.current) return;
    if (editingSlot === slot) { trackEditor.current?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (!mayDiscard()) return;
    resetEditor(slot, track);
  };
  const changeMemberPreference = async (patch: Partial<MemberMusicPreference>) => {
    if (memberId === null || lock.current) return;
    lock.current = true; setBusy(true); clearMessages();
    try {
      const changed = await saveMemberMusicSettings(userId, memberId, {
        mode: preference.mode, fixed_slot: fixedTrack?.slot ?? preference.fixed_slot, ...patch,
      });
      setMemberMusic(previous => [...previous.filter(p => p.member_id !== memberId), changed]);
      setNotice("再生設定を保存しました。");
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  };
  const changeRandomTrack = async (track: MusicTrack, enabled: boolean) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); clearMessages();
    try {
      const changed = await setRandomTrackEnabled(track, enabled);
      setTracks(previous => previous.map(t => t.member_id === changed.member_id && t.slot === changed.slot ? changed : t));
      setNotice("ランダム対象を保存しました。");
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  };

  const chooseFile = async (file: File | undefined) => {
    if (!file || editingSlot === null || lock.current) return;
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
    if (memberId === null || editingSlot === null || lock.current || (!chosen && !selected)) return;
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
        ({ track, warning } = await replaceMusic(userId, memberId, editingSlot, selected, file, title, length, from, to));
      } else {
        track = await updateMusicTrack(selected!, title, start, end);
      }
      setTracks(previous => [...previous.filter(t => t.member_id !== memberId || t.slot !== track.slot), track]);
      returnToTrackList.current = true;
      resetEditor(null);
      setNotice((trimmed ? "指定範囲だけ切り出して保存しました。" : "曲を保存しました。") + (warning ? " " + warning : ""));
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); setWorkStatus(""); setProgress(null); }
  };

  const deleteTrack = async (target: MusicTrack) => {
    if (lock.current || !window.confirm("「" + target.title + "」を削除しますか？")) return;
    lock.current = true; setBusy(true); clearMessages();
    previewGeneration.current++;
    preview.current?.pause();
    try {
      let warning = await deleteMusicTrack(target);
      const remaining = memberTracks.filter(t => t.slot !== target.slot);
      setTracks(previous => previous.filter(t => t.member_id !== target.member_id || t.slot !== target.slot));
      if (editingSlot === target.slot) resetEditor(null);
      // Persist the fallback when deleting the selected fixed track, so
      // reusing the freed slot later does not silently switch the fixed song.
      if (fixedTrack?.slot === target.slot || preference.fixed_slot === target.slot) {
        try {
          const updated = await saveMemberMusicSettings(userId, target.member_id, {
            mode: preference.mode, fixed_slot: remaining[0]?.slot ?? 1,
          });
          setMemberMusic(previous => [...previous.filter(p => p.member_id !== target.member_id), updated]);
        } catch {
          warning += " 固定曲の変更を保存できませんでした。設定を確認してください。";
        }
      }
      setNotice("曲を削除しました。" + (warning ? " " + warning : ""));
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  };

  const audition = () => {
    const player = preview.current;
    if (!player || !duration || start < 0 || start >= end || end > duration) return;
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
            <div className="rounded-xl border border-[#365c42] bg-[#191f1b] p-3 space-y-2">
              <div className="flex justify-between gap-2 text-sm"><span>登録曲の容量</span><strong className="tabular-nums">{(totalBytes / 1_000_000).toFixed(1)} MB</strong></div>
              <div className="h-2 rounded-full bg-[#303930] overflow-hidden" aria-label="無料枠1GBに対する登録曲の容量"><div className="h-full rounded-full bg-[#508b65]" style={{width: Math.min(100,totalBytes / 1_000_000_000 * 100) + "%"}} /></div>
              <div className="flex justify-between gap-2 text-xs text-gray-500"><span>{tracks.length}曲</span><span>無料枠 1GB（目安）</span></div>
              <p className="text-xs text-gray-500">他のファイルやアカウントの使用量は含みません。</p>
              {totalBytes >= 800_000_000 && <p className="text-xs text-[#fbbf24]">保存容量が上限に近づいています。</p>}
            </div>
            {!members.length && <p className="text-sm text-gray-500">メンバー管理でメンバーを追加してください。</p>}
            <div className="divide-y divide-[#333333]">
              {members.map(member => {
                const songs = tracks.filter(t => t.member_id === member.id);
                const pref = memberMusic.find(p => p.member_id === member.id) ?? DEFAULT_MEMBER_MUSIC;
                const fixed = fixedMusicTrack(songs, pref);
                return (
                  <button type="button" key={member.id} className={`flex w-full items-center gap-3 rounded-lg p-3 text-left disabled:opacity-50 ${memberId === member.id ? "bg-[#193b29]" : ""}`}
                    onClick={() => chooseMember(member.id)} disabled={busy} aria-pressed={memberId === member.id}>
                    <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#22362a] text-xl text-[#a7dfb8]">♪</span>
                    <span className="min-w-0 flex-1"><strong className="block break-words">{member.name}</strong>
                      <span className="block truncate text-sm text-gray-500">{songs.length ? (pref.mode === "random" ? `ランダム：${songs.filter(t => t.random_enabled).length}曲対象` : fixed?.title) : "未登録"}</span>
                    </span>
                    <span className="shrink-0 text-sm text-[#a7dfb8]">{songs.length}/{MAX_TRACKS_PER_MEMBER}曲</span>
                  </button>
                );
              })}
            </div>
          </section>
          {memberId !== null && (
            <section ref={editor} className={card}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold break-all">{members.find(m => m.id === memberId)?.name}の立直音楽</h2>
                <button className={button} disabled={busy} onClick={() => { if (!mayDiscard()) return; resetEditor(null); setMemberId(null); }}>閉じる</button>
              </div>
              <fieldset disabled={busy} className="space-y-2">
                <legend className="text-sm font-semibold">再生方法</legend>
                <div className="grid grid-cols-2 gap-2">
                  {([{ value: "fixed", label: "曲を指定" }, { value: "random", label: "ランダム" }] as const).map(option => (
                    <button key={option.value} type="button" aria-pressed={preference.mode === option.value}
                      className={button + (preference.mode === option.value ? " bg-[#193b29] border-[#86c99d] text-[#a7dfb8]" : " bg-[#222222]")}
                      onClick={() => { if (preference.mode !== option.value) void changeMemberPreference({ mode: option.value }); }}>{option.label}</button>
                  ))}
                </div>
              </fieldset>
              <div ref={trackList} className="flex scroll-mt-4 items-center justify-between gap-2 text-sm">
                <strong>登録曲</strong><span className="tabular-nums text-gray-500">{memberTracks.length}/{MAX_TRACKS_PER_MEMBER}曲 · {(memberTracks.reduce((sum,t) => sum + t.size_bytes,0)/1_000_000).toFixed(1)} MB</span>
              </div>
              {preference.mode === "random" && <p className="text-xs text-gray-500">{memberTracks.filter(t => t.random_enabled).length}曲をランダム再生の対象に選択中</p>}
              {preference.mode === "random" && !memberTracks.some(t => t.random_enabled) && memberTracks.length > 0 && <p className="text-xs text-[#fbbf24]">選択中の曲がありません。立直時は再生されません。</p>}
              <div className="space-y-2">
                {memberTracks.map(track => {
                  const checked = preference.mode === "random" ? track.random_enabled : fixedTrack?.slot === track.slot;
                  return (
                    <div key={track.slot} className={"rounded-xl border p-3 space-y-2 " + (checked ? "border-[#86c99d] bg-[#193b29]" : "border-[#365c42] bg-[#222222]")}>
                      <label className="flex gap-3 items-center">
                        <input type={preference.mode === "random" ? "checkbox" : "radio"} name="member-track-selection" checked={checked}
                          className="h-5 w-5 shrink-0 accent-[#86c99d]" disabled={busy}
                          aria-label={track.title + (preference.mode === "random" ? "をランダム対象にする" : "を固定曲にする")}
                          onChange={e => { if (preference.mode === "random") void changeRandomTrack(track, e.target.checked); else if (e.target.checked) void changeMemberPreference({ fixed_slot: track.slot }); }} />
                        <span className="min-w-0 flex-1"><strong className="block break-words">{track.title}</strong><span className="text-xs text-gray-500">{musicTime(musicEnd(track) - track.start_seconds)} · {(track.size_bytes / 1_000_000).toFixed(2)} MB</span></span>
                      </label>
                      <div className="flex justify-end gap-2">
                        <button type="button" className={button + " !py-2"} disabled={busy} onClick={() => openTrack(track.slot, track)}>{editingSlot === track.slot ? "編集中" : "編集・試聴"}</button>
                        <button type="button" className={button + " !py-2 text-[#fb7185]"} disabled={busy} onClick={() => void deleteTrack(track)}>削除</button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <button type="button" className={primary + " w-full"} disabled={busy || freeSlot === null} onClick={() => { if (freeSlot !== null) openTrack(freeSlot); }}>
                {freeSlot === null ? "10曲登録済み" : "＋ 曲を追加"}
              </button>
              {(notice || err) && <p role={err ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${err ? "border-[#6a353b] text-[#fb7185]" : "border-[#365c42] text-[#a7dfb8]"}`}>{err || notice}</p>}
              {editingSlot !== null && <div ref={trackEditor} className="space-y-4 rounded-xl border border-[#365c42] bg-[#171c19] p-3">
                <div className="flex justify-between items-center gap-2">
                  <strong className="break-words">{selected ? "曲の編集" : "新しい曲を登録"}</strong>
                  <button type="button" className={button + " !py-2"} disabled={busy} onClick={() => { if (mayDiscard()) resetEditor(null); }}>閉じる</button>
                </div>
              <div className="space-y-2">
                <a href={busy ? undefined : "tolmil://"} aria-disabled={busy}
                  onClick={e => { if (busy) { e.preventDefault(); return; } stopPreview(); }}
                  className="flex w-full items-center justify-center gap-3 rounded-xl border border-[#365c42] bg-[#222222] px-4 py-4 aria-disabled:opacity-40">
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#31543b] text-[#a7dfb8]">↗</span>
                  <strong>トルミルを開く</strong>
                </a>
                <div className="text-right text-xs">
                  <a href="https://apps.apple.com/jp/app/id1577495806" target="_blank" rel="noopener noreferrer"
                    onClick={e => { if (busy) { e.preventDefault(); return; } stopPreview(); }}
                    className="text-[#a7dfb8] underline">開けない場合（App Store）</a>
                </div>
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
              {(notice || err) && <p aria-hidden="true" className={`rounded-xl border p-3 text-sm ${err ? "border-[#6a353b] text-[#fb7185]" : "border-[#365c42] text-[#a7dfb8]"}`}>{err || notice}</p>}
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

                </>
              )}
              </div>}
            </section>
          )}
          <p className="text-xs text-gray-500">使用・保存する権利のある音源を登録してください。最大{MAX_MUSIC_BYTES / (1024 * 1024)}MB／曲。</p>
        </>
      )}
    </main>
  );
}
