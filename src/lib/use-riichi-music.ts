"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DEFAULT_MUSIC, downloadMusic, loadMusicSettings, loadMusicTracks, loadMemberMusicSettings, selectRiichiTrack } from "@/lib/riichi-music";
import type { MusicSettings, MusicTrack } from "@/lib/riichi-music";
import { DEFAULT_MEMBER_MUSIC, musicPlaybackPool, RiichiMusicSelection } from "@/lib/music-selection";
import { MusicVolume } from "@/lib/music-volume";

type LoadedTrack = MusicTrack & { url: string };
type MusicResources = { settings: MusicSettings; failed: boolean; loading: boolean };
type MusicSession = {
  alive: boolean;
  picks: RiichiMusicSelection<MusicTrack>;
  loaded: Map<string, LoadedTrack>;
  pending: Map<string, Promise<LoadedTrack | null>>;
};

export function useRiichiMusic(memberIds: number[], riichi: number[], active: boolean) {
  const key = [...memberIds].sort((a, b) => a - b).join(",");
  const riichiKey = riichi.join(",");
  const [resources, setResources] = useState<MusicResources>({ settings: DEFAULT_MUSIC, failed: false, loading: false });
  const session = useRef<MusicSession | null>(null);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [blocked, setBlocked] = useState(false);
  const blockedRef = useRef(false);
  const updateBlocked = useCallback((value: boolean) => { blockedRef.current = value; setBlocked(value); }, []);
  const [playing, setPlaying] = useState<MusicTrack | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const audioVolume = useRef<MusicVolume | null>(null);
  const current = useRef<LoadedTrack | null>(null);
  const token = useRef(0);
  const waiting = useRef<string | null>(null);
  const endHandler = useRef<(track: LoadedTrack) => boolean>(() => false);

  const stop = useCallback(() => {
    token.current++;
    waiting.current = null;
    current.current = null;
    const player = audio.current;
    if (player) {
      player.onended = null;
      player.onerror = null;
      player.ontimeupdate = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    setPlaying(null);
    updateBlocked(false);
  }, [updateBlocked]);

  // Keep only each seated member's assigned song and next song in memory.
  // Do not download every checked song at the start of every half-game.
  const warm = useCallback((s: MusicSession, track: MusicTrack): Promise<LoadedTrack | null> => {
    if (!s.alive) return Promise.resolve(null);
    const path = track.object_path;
    const loaded = s.loaded.get(path);
    if (loaded) return Promise.resolve(loaded);
    const pending = s.pending.get(path);
    if (pending) return pending;
    const promise = (async () => {
      try {
        const blob = await downloadMusic(track);
        if (!s.alive || !s.picks.retained().some(t => t.object_path === path)) return null;
        const item = { ...track, url: URL.createObjectURL(blob) };
        s.loaded.set(path, item);
        return item;
      } catch {
        if (s.alive) setResources(prev => ({ ...prev, failed: true }));
        return null;
      } finally { s.pending.delete(path); }
    })();
    s.pending.set(path, promise);
    return promise;
  }, []);

  const prefetch = useCallback((s: MusicSession) => {
    const keep = new Set(s.picks.retained().map(t => t.object_path));
    // Keep the currently playing URL until the player has switched or stopped.
    if (current.current) keep.add(current.current.object_path);
    for (const [path, item] of s.loaded) {
      if (!keep.has(path)) {
        URL.revokeObjectURL(item.url);
        s.loaded.delete(path);
      }
    }
    for (const track of s.picks.retained()) void warm(s, track);
  }, [warm]);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    let installed: MusicSession | null = null;
    session.current = null;
    stop();
    setResources({ settings: DEFAULT_MUSIC, failed: false, loading: true });
    void (async () => {
      try {
        const { data: { user }, error } = await supabase.auth.getUser();
        if (!user || error) throw error ?? new Error("ログインが必要です。");
        const settings = await loadMusicSettings(user.id);
        const pools = new Map<number, MusicTrack[]>();
        if (settings.enabled) {
          const ids = key.split(",").map(Number);
          const [metadata, prefs] = await Promise.all([
            loadMusicTracks(user.id, ids), loadMemberMusicSettings(user.id, ids),
          ]);
          for (const id of ids) pools.set(id, musicPlaybackPool(
            metadata.filter(t => t.member_id === id), prefs.find(p => p.member_id === id) ?? DEFAULT_MEMBER_MUSIC,
          ));
        }
        if (!alive) return;
        const s: MusicSession = { alive: true, picks: new RiichiMusicSelection(pools), loaded: new Map(), pending: new Map() };
        installed = s;
        session.current = s;
        setResources({ settings, failed: false, loading: false });
        prefetch(s);
      } catch {
        if (alive) setResources({ settings: DEFAULT_MUSIC, failed: true, loading: false });
      }
    })();
    return () => {
      alive = false;
      if (installed) {
        installed.alive = false;
        installed.loaded.forEach(item => URL.revokeObjectURL(item.url));
        installed.loaded.clear();
      }
      session.current = null;
      stop();
      audioVolume.current?.dispose();
      audioVolume.current = null;
      audio.current = null;
    };
  }, [key, prefetch, stop]);

  const play = useCallback((track: LoadedTrack, retry = false) => {
    let player = audio.current;
    if (!player) {
      player = new Audio();
      player.preload = "auto";
      audio.current = player;
      audioVolume.current = new MusicVolume(player);
    }
    const volume = audioVolume.current!;
    volume.setVolume(resources.settings.volume);
    const unchanged = current.current?.object_path === track.object_path;
    if (unchanged && (!retry || (!player.paused && !blockedRef.current))) return;
    waiting.current = null;
    const generation = ++token.current;
    current.current = track;
    updateBlocked(false);
    const failed = () => {
      if (token.current !== generation) return;
      player.pause();
      setPlaying(null);
      updateBlocked(true);
    };
    const start = () => {
      if (token.current !== generation) return;
      try {
        player.currentTime = track.start_seconds;
        const ready = volume.activate();
        const playback = player.play();
        void Promise.all([ready, playback]).then(() => {
          if (token.current !== generation) return;
          setPlaying(track);
          updateBlocked(false);
        }).catch(failed);
      } catch { failed(); }
    };
    const finish = () => {
      if (token.current !== generation) return;
      if (!endHandler.current(track)) start();
    };
    player.onended = finish;
    player.onerror = failed;
    player.ontimeupdate = () => {
      if (token.current !== generation || player.paused || track.end_seconds == null
        || player.currentTime < track.end_seconds) return;
      finish();
    };
    if (!unchanged) {
      player.pause();
      player.src = track.url;
    }
    start();
  }, [resources.settings.volume, updateBlocked]);

  const playTrack = useCallback((s: MusicSession, track: MusicTrack, retry = false) => {
    if (!s.alive) return;
    const ready = s.loaded.get(track.object_path);
    if (ready) {
      play(ready, retry);
      return;
    }
    // A late download must not start after the hand ends, a more recent
    // declaration takes priority, or the user mutes the app.
    if (waiting.current === track.object_path) return;
    stop();
    waiting.current = track.object_path;
    const generation = token.current;
    void warm(s, track).then(item => {
      if (!s.alive || token.current !== generation || waiting.current !== track.object_path) return;
      waiting.current = null;
      if (item && !mutedRef.current && !document.hidden) play(item, true);
      else if (!mutedRef.current && !document.hidden) updateBlocked(true);
    });
  }, [play, stop, updateBlocked, warm]);

  const reconcile = useCallback((ids: number[], canPlay = true, retry = false) => {
    const s = session.current;
    if (!s?.alive) return;
    const assigned = s.picks.sync(ids);
    const track = canPlay && !mutedRef.current && resources.settings.enabled && !document.hidden
      ? selectRiichiTrack(ids, assigned, resources.settings.priority) : undefined;
    if (track) playTrack(s, track, retry);
    else if (current.current || waiting.current || blockedRef.current) stop();
    prefetch(s);
  }, [resources.settings, playTrack, stop, prefetch]);

  // On the end of a full track OR selected playback range, advance only
  // the player whose song is currently audible. Fixed/one-song pools loop.
  useEffect(() => {
    endHandler.current = track => {
      const s = session.current;
      if (!s?.alive || mutedRef.current || document.hidden) { stop(); return true; }
      const currentPick = s.picks.declared.get(track.member_id);
      if (currentPick?.object_path !== track.object_path) return false;
      const next = s.picks.advance(track.member_id);
      if (!next || next.object_path === track.object_path) return false;
      // Stop the old track before allowing any asynchronous switch, even
      // if the next download is still running.
      stop();
      playTrack(s, next, true);
      prefetch(s);
      return true;
    };
    return () => { endHandler.current = () => false; };
  }, [playTrack, stop, prefetch]);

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
      const next = !mutedRef.current;
      mutedRef.current = next;
      setMuted(next);
      if (next) stop();
      else reconcile(riichi, active, true);
    },
    retry: () => reconcile(riichi, active, true),
  };
}
