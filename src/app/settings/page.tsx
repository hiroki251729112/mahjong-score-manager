"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  DEFAULT_MUSIC, MAX_MUSIC_BYTES, audioDuration, deleteMusicTrack, downloadMusic, loadMusicSettings,
  loadMusicTracks, musicTime, replaceMusic, saveMusicSettings, updateMusicTrack, validateMP3,
} from "@/lib/riichi-music";
import type { MusicSettings, MusicTrack } from "@/lib/riichi-music";
import { MusicVolume } from "@/lib/music-volume";
import { MusicSettingsAutosave } from "@/lib/music-settings-autosave";
import type { SaveStatus } from "@/lib/music-settings-autosave";

type Member = { id: number; name: string };
type ChosenFile = { file: File; duration: number };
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
    const track = tracks.find(t => t.member_id === id);
    setMemberId(id); setChosen(null); setTitle(track?.title ?? ""); setStart(track?.start_seconds ?? 0);
    if (fileInput.current) fileInput.current.value = "";
    clearMessages();
  };

  const chooseFile = async (file: File | undefined) => {
    if (!file || lock.current) return;
    lock.current = true; setBusy(true); clearMessages();
    preview.current?.pause();
    try {
      validateMP3(file);
      const length = await audioDuration(file);
      setChosen({ file, duration: length });
      setTitle(file.name.replace(/\.mp3$/i, "").slice(0, 200));
      setStart(0);
    } catch (e) { setErr(errorText(e)); }
    finally { if (fileInput.current) fileInput.current.value = ""; lock.current = false; setBusy(false); }
  };

  const saveTrack = async () => {
    if (memberId === null || lock.current || (!chosen && !selected)) return;
    lock.current = true; setBusy(true); clearMessages();
    preview.current?.pause();
    try {
      let track: MusicTrack, warning = "";
      if (chosen) {
        ({ track, warning } = await replaceMusic(userId, memberId, selected, chosen.file, title, chosen.duration, start));
      } else {
        track = await updateMusicTrack(selected!, title, start);
      }
      setTracks(previous => [...previous.filter(t => t.member_id !== memberId), track]);
      setChosen(null);
      setTitle(track.title); setStart(track.start_seconds);
      setNotice("曲を保存しました。" + (warning ? " " + warning : ""));
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  };

  const deleteTrack = async () => {
    if (!selected || lock.current || !window.confirm("登録した立直音楽を削除しますか？")) return;
    lock.current = true; setBusy(true); clearMessages();
    preview.current?.pause();
    try {
      const warning = await deleteMusicTrack(selected);
      setTracks(previous => previous.filter(t => t.member_id !== selected.member_id));
      setChosen(null); setTitle(""); setStart(0);
      setNotice("曲を削除しました。" + (warning ? " " + warning : ""));
    } catch (e) { setErr(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  };

  const audition = () => {
    const player = preview.current;
    if (!player || !duration || start < 0 || start >= duration) return;
    const generation = ++previewGeneration.current;
    setPreviewError("");
    try {
      if (!previewVolume.current) previewVolume.current = new MusicVolume(player);
      const volume = previewVolume.current;
      volume.setVolume(saveQueue.current?.value.volume ?? settings.volume);
      player.currentTime = start;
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
                <button className={button} disabled={busy} onClick={() => { preview.current?.pause(); setMemberId(null); setChosen(null); clearMessages(); }}>閉じる</button>
              </div>
              <label className="block space-y-2">
                <span className="text-sm font-semibold">MP3ファイル（1曲10MBまで）</span>
                <input ref={fileInput} type="file" accept=".mp3,audio/mpeg" disabled={busy} className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-[#267344] file:px-3 file:py-3 file:font-semibold file:text-white"
                  onChange={e => void chooseFile(e.target.files?.[0])} />
              </label>
              {chosen && <p className="break-all text-sm text-[#a7dfb8]">{chosen.file.name} · {(chosen.file.size / (1024 * 1024)).toFixed(2)}MB</p>}
              {(chosen || selected) && (
                <>
                  <label className="block space-y-2">
                    <span className="text-sm font-semibold">曲名</span>
                    <input className={field} value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)} />
                  </label>
                  <label className="block space-y-2">
                    <span className="flex justify-between text-sm font-semibold">再生開始位置 <strong>{musicTime(start)} / {musicTime(duration)}</strong></span>
                    <input className="w-full accent-[#86c99d]" type="range" min={0}
                      max={Math.max(0, Math.floor(duration - 0.001))} step={1} value={start} disabled={busy}
                      onChange={e => setStart(Number(e.target.value))} />
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-2 text-sm">開始秒数
                      <input type="number" min={0} max={Math.max(0, Math.floor(duration - 0.001))} step={1}
                        className="w-24 rounded-lg border border-[#365c42] p-2 tabular-nums"
                        disabled={busy} value={start} onChange={e => setStart(Math.min(Math.max(0, Math.floor(duration - 0.001)), Math.max(0, Math.floor(Number(e.target.value) || 0))))} />
                    </label>
                  </div>
                  {previewLoading && <p className="text-sm text-gray-500">音楽を読み込み中…</p>}
                  {previewUrl && <>
                    <audio key={previewUrl} ref={preview} src={previewUrl} preload="metadata"
                      onTimeUpdate={e => setPreviewTime(e.currentTarget.currentTime)}
                      onEnded={() => setPreviewPlaying(false)}
                      onPause={() => setPreviewPlaying(false)}
                      onError={() => { setPreviewPlaying(false); setPreviewError("曲を再生できませんでした。"); }} />
                    <div className="space-y-3 rounded-xl border border-[#365c42] bg-[#191f1b] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-gray-500">試聴 {musicTime(previewTime)} / {musicTime(duration)}</span>
                        <button className={button} disabled={busy} type="button" onClick={previewPlaying ? stopPreview : audition}>
                          {previewPlaying ? "停止" : "指定位置から試聴"}
                        </button>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[#333333]" aria-hidden="true">
                        <div className="h-full bg-[#86c99d]" style={{ width: `${duration ? Math.min(100, 100 * previewTime / duration) : 0}%` }} />
                      </div>
                      {volumeControl()}
                    </div>
                  </>}
                  {previewError && <p role="alert" className="text-sm text-[#fb7185]">{previewError}</p>}
                  <button type="button" className={`${primary} w-full`} disabled={busy || !title.trim() || start >= duration}
                    onClick={saveTrack}>{busy ? "処理中…" : "曲を保存"}</button>
                  {chosen && <button className={`${button} w-full`} disabled={busy} onClick={() => {
                    setChosen(null); setTitle(selected?.title ?? ""); setStart(selected?.start_seconds ?? 0);
                  }}>ファイル選択を取り消す</button>}
                  {selected && !chosen && <button type="button" className={`${button} w-full text-[#fb7185]`} onClick={deleteTrack} disabled={busy}>登録曲を削除</button>}
                </>
              )}
            </section>
          )}
          {(notice || err) && <p role={err ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${err ? "border-[#6a353b] text-[#fb7185]" : "border-[#365c42] text-[#a7dfb8]"}`}>{err || notice}</p>}
          <p className="text-xs text-gray-500">使用・保存する権利のある音源を登録してください。最大{MAX_MUSIC_BYTES / (1024 * 1024)}MB／曲。</p>
        </>
      )}
    </main>
  );
}
