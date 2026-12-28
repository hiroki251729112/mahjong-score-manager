import { supabase } from "@/lib/supabase";
import { MAX_MUSIC_BYTES, MUSIC_FILENAME_PATTERN, musicFileFormat, validateMusicFile, validateMusicRange } from "@/lib/music-media";
export { MAX_MUSIC_BYTES } from "@/lib/music-media";
import { MAX_TRACKS_PER_MEMBER } from "@/lib/music-selection";
import type { MemberMusicPreference } from "@/lib/music-selection";

export const MUSIC_BUCKET = "riichi-music";
export type MusicSettings = { enabled: boolean; volume: number; priority: "first" | "latest" };
export type MusicTrack = {
  member_id: number; slot: number; random_enabled: boolean; user_id: string; object_path: string; title: string;
  size_bytes: number; duration_seconds: number; start_seconds: number; end_seconds: number | null;
};
export const DEFAULT_MUSIC: MusicSettings = { enabled: false, volume: 50, priority: "latest" };
const tracksTable = "riichi_music_tracks";
const memberSettingsTable = "riichi_music_member_settings";
export type MemberMusicSettings = MemberMusicPreference & { member_id: number; user_id: string };

export async function loadMusicSettings(userId: string): Promise<MusicSettings> {
  const { data, error } = await supabase.from("riichi_music_settings")
    .select("enabled,volume,priority").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data ? data as MusicSettings : { ...DEFAULT_MUSIC };
}

export async function saveMusicSettings(userId: string, settings: MusicSettings) {
  const { error } = await supabase.from("riichi_music_settings").upsert({ ...settings, user_id: userId });
  if (error) throw error;
}

export async function loadMusicTracks(userId: string, memberIds?: number[]): Promise<MusicTrack[]> {
  if (memberIds && !memberIds.length) return [];
  let query = supabase.from(tracksTable).select("*").eq("user_id", userId);
  if (memberIds) query = query.in("member_id", memberIds);
  const { data, error } = await query.order("slot");
  if (error) throw error;
  return (data ?? []) as MusicTrack[];
}

export async function loadMemberMusicSettings(userId: string, memberIds?: number[]): Promise<MemberMusicSettings[]> {
  if (memberIds && !memberIds.length) return [];
  let query = supabase.from(memberSettingsTable).select("*").eq("user_id", userId);
  if (memberIds) query = query.in("member_id", memberIds);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as MemberMusicSettings[];
}

export async function saveMemberMusicSettings(userId: string, memberId: number, preference: MemberMusicPreference) {
  const row: MemberMusicSettings = { member_id: memberId, user_id: userId, ...preference };
  const { data, error } = await supabase.from(memberSettingsTable).upsert(row, { onConflict: "member_id" }).select("*").single();
  if (error || !data) throw error ?? new Error("再生設定を保存できませんでした。");
  return data as MemberMusicSettings;
}

export async function setRandomTrackEnabled(track: MusicTrack, enabled: boolean) {
  const { data, error } = await supabase.from(tracksTable).update({ random_enabled: enabled })
    .eq("user_id", track.user_id).eq("member_id", track.member_id).eq("slot", track.slot)
    .eq("object_path", track.object_path).select("*").maybeSingle();
  if (error || !data) throw new Error("ランダム対象を更新できませんでした。画面を再読み込みしてください。");
  return data as MusicTrack;
}

const blobs = new Map<string, Blob>();
const downloads = new Map<string, Promise<Blob>>();
let cachedBytes = 0;
const CACHE_LIMIT = 40 * 1024 * 1024;
function forget(path: string) {
  const old = blobs.get(path);
  if (old) cachedBytes -= old.size;
  blobs.delete(path);
}
function remember(path: string, blob: Blob) {
  forget(path);
  while (cachedBytes + blob.size > CACHE_LIMIT && blobs.size) {
    forget(blobs.keys().next().value!);
  }
  if (blob.size <= CACHE_LIMIT) { blobs.set(path, blob); cachedBytes += blob.size; }
}
export async function downloadMusic(track: MusicTrack): Promise<Blob> {
  const path = track.object_path;
  const cached = blobs.get(path);
  if (cached) { remember(path, cached); return cached; }
  const existing = downloads.get(path);
  if (existing) return existing;
  const request = (async () => {
    const { data, error } = await supabase.storage.from(MUSIC_BUCKET).download(path);
    if (error || !data) throw error ?? new Error("曲を読み込めませんでした。");
    if (data.size > MAX_MUSIC_BYTES) throw new Error("音楽ファイルが大きすぎます。");
    remember(path, data);
    return data;
  })();
  downloads.set(path, request);
  try { return await request; } finally { downloads.delete(path); }
}

export function audioDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const finish = (value?: number) => {
      window.clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute("src"); audio.load();
      URL.revokeObjectURL(url);
      if (value && Number.isFinite(value) && value <= 86400) resolve(value);
      else reject(new Error("音声の再生時間を取得できません。別のファイルを選んでください。"));
    };
    const timer = window.setTimeout(() => finish(), 15000);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish();
    audio.src = url;
  });
}

async function removeObject(path: string) {
  forget(path);
  const { error } = await supabase.storage.from(MUSIC_BUCKET).remove([path]);
  return error ? "不要になった音楽ファイルの削除に失敗しました。" : "";
}
async function currentTrack(userId: string, memberId: number, slot: number) {
  const { data, error } = await supabase.from(tracksTable).select("*")
    .eq("user_id", userId).eq("member_id", memberId).eq("slot", slot).maybeSingle();
  if (error) throw error;
  return data as MusicTrack | null;
}

export async function replaceMusic(userId: string, memberId: number, slot: number, previous: MusicTrack | null,
  file: File, title: string, duration: number, start: number, end: number): Promise<{ track: MusicTrack; warning: string }> {
  validateMusicFile(file); validateMusicRange(start, end, duration);
  if (!Number.isInteger(slot) || slot < 1 || slot > MAX_TRACKS_PER_MEMBER) throw new Error("1人につき10曲まで登録できます。");
  const format = musicFileFormat(file.name)!;
  const path = `${userId}/${memberId}/${crypto.randomUUID()}.${format.extension}`;
  const track: MusicTrack = { member_id: memberId, slot, random_enabled: previous?.random_enabled ?? true, user_id: userId, object_path: path,
    title: title.trim().slice(0, 200) || "立直音楽", size_bytes: file.size, duration_seconds: duration, start_seconds: start, end_seconds: end >= duration ? null : end };
  const upload = await supabase.storage.from(MUSIC_BUCKET).upload(path, file, { contentType: format.mime, upsert: false });
  if (upload.error) {
    await removeObject(path).catch(() => "");
    throw upload.error;
  }
  // Unique paths keep the old track intact until its replacement is committed.
  const replacement = { ...track } as Partial<MusicTrack>;
  delete replacement.random_enabled;
  const result = previous
    ? await supabase.from(tracksTable).update(replacement).eq("member_id", memberId).eq("user_id", userId).eq("slot", slot).eq("object_path", previous.object_path).select("*").maybeSingle()
    : await supabase.from(tracksTable).insert(track).select("*").maybeSingle();
  let committed = result.data as MusicTrack | null;
  if (result.error || !result.data) {
    let confirmed: MusicTrack | null;
    try { confirmed = await currentTrack(userId, memberId, slot); }
    catch { throw new Error("曲の保存結果を確認できません。画面を再読み込みしてください。"); }
    if (confirmed?.object_path !== path) {
      await removeObject(path).catch(() => "");
      throw new Error("曲を保存できませんでした。別の端末で変更していないか確認してください。");
    }
    committed = confirmed;
  }
  remember(path, file);
  const warning = previous ? await removeObject(previous.object_path).catch(() => "旧ファイルの削除に失敗しました。") : "";
  return { track: committed ?? track, warning };
}

export async function updateMusicTrack(track: MusicTrack, title: string, start: number, end: number) {
  validateMusicRange(start, end, track.duration_seconds);
  const updated = { title: title.trim().slice(0, 200) || track.title, start_seconds: start, end_seconds: end >= track.duration_seconds ? null : end };
  const { data, error } = await supabase.from(tracksTable).update(updated)
    .eq("user_id", track.user_id).eq("member_id", track.member_id).eq("slot", track.slot).eq("object_path", track.object_path).select("*").maybeSingle();
  if (error || !data) throw new Error("曲の設定を更新できませんでした。画面を再読み込みしてください。");
  return data as MusicTrack;
}

export async function deleteMusicTrack(track: MusicTrack) {
  const result = await supabase.from(tracksTable).delete().eq("user_id", track.user_id)
    .eq("member_id", track.member_id).eq("slot", track.slot).eq("object_path", track.object_path).select("object_path").maybeSingle();
  if (result.error || !result.data) throw new Error("曲を削除できませんでした。画面を再読み込みしてください。");
  return await removeObject(track.object_path).catch(() => "音楽ファイルの削除に失敗しました。");
}

export async function cleanupDeletedMemberMusic(userId: string, memberId: number) {
  const folder = `${userId}/${memberId}`;
  const { data, error } = await supabase.storage.from(MUSIC_BUCKET).list(folder, { limit: 100 });
  if (error) return;
  const paths = (data ?? []).filter(item => MUSIC_FILENAME_PATTERN.test(item.name)).map(item => folder + "/" + item.name);
  if (paths.length) {
    const result = await supabase.storage.from(MUSIC_BUCKET).remove(paths);
    if (result.error) throw result.error;
    paths.forEach(forget);
  }
}

export function selectRiichiTrack<T>(riichi: number[], tracks: Map<number, T>, priority: MusicSettings["priority"]): T | undefined {
  const order = priority === "latest" ? [...riichi].reverse() : riichi;
  for (const id of order) if (tracks.has(id)) return tracks.get(id);
}
export function musicTime(seconds: number) {
  const n = Math.max(0, Math.floor(seconds));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
