/** Local-only audio import. Video frames are never uploaded. */
export const MAX_MUSIC_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const MAX_PREVIEW_AUDIO_BYTES = 64 * 1024 * 1024;
const MAX_IMPORT_SECONDS = 30 * 60;
const TYPES = {
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", aac: "audio/aac",
} as const;
export type MusicExtension = keyof typeof TYPES;
export const MUSIC_FILENAME_PATTERN = /^[0-9a-f-]{36}\.(mp3|m4a|wav|aac)$/i;

export function musicFileFormat(name: string): { extension: MusicExtension; mime: string } | null {
  const extension = name.split(".").pop()?.toLowerCase() as MusicExtension | undefined;
  return extension && Object.hasOwn(TYPES, extension) ? { extension, mime: TYPES[extension] } : null;
}
export function validateMusicFile(file: File) {
  if (!musicFileFormat(file.name)) throw new Error("MP3・M4A・WAV・AACの音声ファイルを選んでください。");
  if (!file.size || file.size > MAX_MUSIC_BYTES) throw new Error("保存できる音声は1曲10MBまでです。再生範囲を短くしてください。");
}

// Full duration is represented as a null end in the database, preserving legacy MP3 behavior.
export function musicEnd(track: { duration_seconds: number; end_seconds?: number | null }) {
  return track.end_seconds ?? track.duration_seconds;
}
export function validateMusicRange(start: number, end: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(start) || !Number.isFinite(end)
    || start < 0 || start >= end || end > duration) {
    throw new Error("再生開始・終了位置を曲の長さの範囲内で指定してください。");
  }
}

type Progress = (percent: number) => void;
type Range = { start: number; end: number };
export type LocalMusic = { file: File; sourceName: string; extracted: boolean };

function fileWithMime(file: File, format: NonNullable<ReturnType<typeof musicFileFormat>>) {
  return new File([file], file.name, { type: format.mime, lastModified: file.lastModified });
}

/** Lazy-load the converter only when it is needed. AAC in a MOV/MP4 can
 * normally be copied without decoding video or re-encoding the audio. */
async function convertAudio(file: File, extension: MusicExtension, progress: Progress, range?: Range): Promise<File> {
  const mb = await import("mediabunny");
  const input = new mb.Input({
    source: new mb.BlobSource(file),
    formats: [mb.MP4, mb.QTFF, mb.WEBM, mb.MATROSKA, mb.MP3, mb.WAVE, mb.ADTS],
  });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("このファイルには音声が含まれていません。");
    const length = await track.computeDuration();
    if (!Number.isFinite(length) || length <= 0) throw new Error("音声の長さを取得できませんでした。");
    if (length > MAX_IMPORT_SECONDS) throw new Error("30分以内の動画・音声を選択してください。");
    const target = new mb.BufferTarget();
    const format = extension === "mp3" ? new mb.Mp3OutputFormat()
      : extension === "wav" ? new mb.WavOutputFormat()
      : extension === "aac" ? new mb.AdtsOutputFormat()
      : new mb.Mp4OutputFormat();
    const output = new mb.Output({ format, target });
    const conversion = await mb.Conversion.init({
      input, output, tracks: "primary",
      video: { discard: true }, // Always discard video, including cover art.
      audio: extension === "m4a" ? { codec: "aac" } : {},
      tags: {},
      trim: range ? { start: range.start, end: Math.min(length, range.end) } : undefined,
      // Audio-only clipping can align to compressed packet boundaries. This
      // allows common AAC/MP3 cuts without relying on a browser audio encoder.
      copy: { mode: "preferred", shiftTolerance: 0.15, boundaryTolerance: 0.15, boundaryPolicy: "shrink" },
      showWarnings: false,
    });
    if (!conversion.isValid || !conversion.utilizedTracks.some(t => t.type === "audio")) {
      throw new Error("この端末では音声を変換できません。MP4・MOV（AAC音声）またはMP3・M4Aをお試しください。");
    }
    conversion.onProgress = fraction => progress(Math.max(0, Math.min(100, Math.round(fraction * 100))));
    await conversion.execute();
    const buffer = target.buffer;
    if (!buffer?.byteLength) throw new Error("音声を取り出せませんでした。");
    const name = file.name.replace(/\.[^.]+$/, "") || "立直音楽";
    return new File([buffer], name + "." + extension, { type: TYPES[extension] });
  } finally { input.dispose(); }
}

/** Direct audio files keep their format. MOV, MP4 and other supported videos
 * are converted to an audio-only AAC/M4A file in the browser. */
export async function prepareMusicImport(file: File, progress: Progress): Promise<LocalMusic> {
  if (!file.size) throw new Error("ファイルが空です。");
  if (file.size > MAX_VIDEO_BYTES) throw new Error("500MB以下の動画・音声を選んでください。");
  const format = musicFileFormat(file.name);
  let audio: File;
  let extracted = false;
  if (format && format.extension !== "m4a") {
    audio = fileWithMime(file, format);
  } else {
    // Also inspect M4A containers so that a mislabeled MP4 cannot upload video.
    // AAC is copied; other codecs may require a supported browser encoder.
    extracted = !format;
    audio = await convertAudio(file, "m4a", progress);
  }
  if (audio.size > MAX_PREVIEW_AUDIO_BYTES) throw new Error("音声が大きすぎます。短い動画・音声を選択してください。");
  return { file: audio, sourceName: file.name, extracted };
}

/** For large imports only, trim the chosen section locally to fit storage.
 * Keep the whole file when it already fits, so later edits can widen the range. */
export async function trimLargeMusic(file: File, start: number, end: number, duration: number, progress: Progress) {
  validateMusicRange(start, end, duration);
  if (file.size <= MAX_MUSIC_BYTES) return file;
  if (start === 0 && end === duration) throw new Error("音声が10MBを超えています。再生範囲を短くしてください。");
  const format = musicFileFormat(file.name);
  if (!format) throw new Error("対応していない音声形式です。");
  const result = await convertAudio(file, format.extension, progress, { start, end });
  validateMusicFile(result);
  return result;
}
