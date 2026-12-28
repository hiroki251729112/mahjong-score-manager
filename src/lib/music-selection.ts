export const MAX_TRACKS_PER_MEMBER = 10;

export type MemberMusicPreference = { mode: "fixed" | "random"; fixed_slot: number };
export const DEFAULT_MEMBER_MUSIC: MemberMusicPreference = { mode: "fixed", fixed_slot: 1 };
type SlotTrack = { member_id: number; slot: number; object_path: string; random_enabled: boolean };

export function nextMusicSlot(tracks: readonly { slot: number }[]): number | null {
  const occupied = new Set(tracks.map(track => track.slot));
  for (let slot = 1; slot <= MAX_TRACKS_PER_MEMBER; slot++) if (!occupied.has(slot)) return slot;
  return null;
}

export function fixedMusicTrack<T extends SlotTrack>(tracks: readonly T[], pref: MemberMusicPreference): T | undefined {
  return tracks.find(t => t.slot === pref.fixed_slot) ?? [...tracks].sort((a,b) => a.slot-b.slot)[0];
}

export function musicPlaybackPool<T extends SlotTrack>(tracks: readonly T[], pref: MemberMusicPreference): T[] {
  if (pref.mode === "random") return tracks.filter(t => t.random_enabled).sort((a,b) => a.slot-b.slot);
  const fixed = fixedMusicTrack(tracks, pref);
  return fixed ? [fixed] : [];
}

/** A choice is made once for each declaration, not on renders, retries or
 * mute/unmute. One future choice per seat is ready for prefetch. */
export class RiichiMusicSelection<T extends SlotTrack> {
  readonly queued = new Map<number, T>();
  readonly declared = new Map<number, T>();
  private readonly last = new Map<number, string>();

  constructor(private readonly pools: Map<number, T[]>, private readonly random = Math.random) {
    for (const id of pools.keys()) this.prepare(id);
  }

  private prepare(id: number) {
    const pool = this.pools.get(id) ?? [];
    if (!pool.length) return;
    const previous = this.last.get(id);
    const alternatives = pool.filter(t => t.object_path !== previous);
    const candidates = alternatives.length ? alternatives : pool;
    const index = Math.max(0, Math.min(candidates.length - 1, Math.floor(this.random() * candidates.length)));
    this.queued.set(id, candidates[index]);
  }

  sync(ids: readonly number[]) {
    const active = new Set(ids);
    for (const id of this.declared.keys()) {
      if (!active.has(id)) {
        this.declared.delete(id);
        if (!this.queued.has(id)) this.prepare(id);
      }
    }
    for (const id of ids) {
      if (this.declared.has(id)) continue;
      const track = this.queued.get(id);
      if (!track) continue;
      this.queued.delete(id);
      this.declared.set(id, track);
      this.last.set(id, track.object_path);
      this.prepare(id);
    }
    return this.declared;
  }

  advance(id: number): T | undefined {
    if (!this.declared.has(id)) return undefined;
    const next = this.queued.get(id);
    if (!next) return this.declared.get(id);
    this.queued.delete(id);
    this.declared.set(id, next);
    this.last.set(id, next.object_path);
    this.prepare(id);
    return next;
  }

  retained() { return [...this.queued.values(), ...this.declared.values()]; }
}
