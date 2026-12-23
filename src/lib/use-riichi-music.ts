"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DEFAULT_MUSIC, downloadMusic, loadMusicSettings, loadMusicTracks, selectRiichiTrack } from "@/lib/riichi-music";
import type { MusicSettings, MusicTrack } from "@/lib/riichi-music";

type LoadedTrack = MusicTrack & { url: string };
type MusicResources = { settings: MusicSettings; tracks: Map<number, LoadedTrack>; failed: boolean; loading: boolean };

export function useRiichiMusic(memberIds: number[], riichi: number[], active: boolean) {
  const key = [...memberIds].sort((a, b) => a - b).join(",");
  const riichiKey = riichi.join(",");
  const [resources, setResources] = useState<MusicResources>({ settings: DEFAULT_MUSIC, tracks: new Map(), failed: false, loading: false });
  const [muted, setMuted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [playing, setPlaying] = useState<MusicTrack | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const current = useRef<LoadedTrack | null>(null);
  const token = useRef(0);

  const stop = useCallback(() => {
    token.current++;
    current.current = null;
    const player = audio.current;
    if (player) {
      player.onended = null;
      player.onerror = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    setPlaying(null);
    setBlocked(false);
  }, []);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const urls: string[] = [];
    stop();
    setResources({ settings: DEFAULT_MUSIC, tracks: new Map(), failed: false, loading: true });
    void (async () => {
      try {
        const { data: { user }, error } = await supabase.auth.getUser();
        if (!user || error) throw error ?? new Error("ログインが必要です。");
        const settings = await loadMusicSettings(user.id);
        const tracks = new Map<number, LoadedTrack>();
        let failed = false;
        if (settings.enabled) {
          const metadata = await loadMusicTracks(user.id, key.split(",").map(Number));
          await Promise.all(metadata.map(async (track) => {
            try {
              const blob = await downloadMusic(track);
              if (!alive) return;
              const url = URL.createObjectURL(blob);
              urls.push(url);
              tracks.set(track.member_id, { ...track, url });
            } catch { failed = true; }
          }));
        }
        if (alive) setResources({ settings, tracks, failed, loading: false });
      } catch {
        if (alive) setResources({ settings: DEFAULT_MUSIC, tracks: new Map(), failed: true, loading: false });
      }
    })();
    return () => {
      alive = false;
      stop();
      urls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [key, stop]);

  const play = useCallback((track: LoadedTrack, retry = false) => {
    // Called synchronously from the riichi tap whenever the file is ready.
    let player = audio.current;
    if (!player) {
      player = new Audio();
      player.preload = "auto";
      audio.current = player;
    }
    player.volume = resources.settings.volume / 100;
    player.muted = resources.settings.volume === 0;
    const unchanged = current.current?.object_path === track.object_path;
    if (unchanged && (!retry || !player.paused)) return;
    const generation = ++token.current;
    current.current = track;
    setBlocked(false);
    const failed = () => {
      if (token.current !== generation) return;
      setPlaying(null);
      setBlocked(true);
    };
    const start = () => {
      try {
        player.currentTime = track.start_seconds;
        void player.play().then(() => {
          if (token.current !== generation) return;
          setPlaying(track);
          setBlocked(false);
        }).catch(failed);
      } catch { failed(); }
    };
    player.onended = start;
    player.onerror = failed;
    if (!unchanged) {
      player.pause();
      player.src = track.url;
    }
    start();
  }, [resources.settings.volume]);

  const reconcile = useCallback((ids: number[], canPlay = true, retry = false) => {
    const track = canPlay && !muted && resources.settings.enabled && !document.hidden
      ? selectRiichiTrack(ids, resources.tracks, resources.settings.priority) : undefined;
    if (track) play(track, retry);
    else if (current.current) stop();
  }, [muted, resources, play, stop]);

  useEffect(() => {
    reconcile(riichiKey ? riichiKey.split(",").map(Number) : [], active);
  }, [riichiKey, active, reconcile]);

  useEffect(() => {
    const visibility = () => {
      if (document.hidden) stop();
      else reconcile(riichiKey ? riichiKey.split(",").map(Number) : [], active);
    };
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", visibility);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", visibility);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [riichiKey, active, reconcile, stop]);

  return {
    enabled: resources.settings.enabled, muted, blocked, playing, failed: resources.failed, loading: resources.loading,
    reconcile, stop,
    toggleMute: () => {
      const next = !muted;
      setMuted(next);
      if (next) stop();
      else if (active && resources.settings.enabled) {
        const track = selectRiichiTrack(riichi, resources.tracks, resources.settings.priority);
        if (track) play(track, true);
      }
    },
    retry: () => reconcile(riichi, active, true),
  };
}
