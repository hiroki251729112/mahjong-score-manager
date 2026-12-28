"use client";

import { useState } from "react";
import { parseVideoPreview, videoSearchUrl } from "@/lib/music-web";
import type { VideoPreview, VideoService } from "@/lib/music-web";

const action = "flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#41614b] bg-[#222222] px-3 py-2 text-center text-sm font-semibold disabled:opacity-40";

export default function MusicWebSearch({ disabled, onClose, onPreview }: {
  disabled: boolean;
  onClose: () => void;
  onPreview: () => void;
}) {
  const [keyword, setKeyword] = useState("");
  const [url, setUrl] = useState("");
  const [video, setVideo] = useState<VideoPreview | null>(null);
  const [error, setError] = useState("");
  const search = (service: VideoService) => {
    if (disabled) return;
    onPreview();
    setVideo(null);
    window.open(videoSearchUrl(service, keyword), "_blank", "noopener,noreferrer");
  };
  const showVideo = () => {
    if (disabled) return;
    setError("");
    setVideo(null);
    const parsed = parseVideoPreview(url);
    if (!parsed) {
      setError("YouTubeまたはBilibiliの動画ページURLを入力してください。Bilibiliの短縮URLは通常の動画ページを開いてからコピーしてください。");
      return;
    }
    onPreview();
    setVideo(parsed);
  };

  return (
    <section className="space-y-4 rounded-xl border border-[#41614b] bg-[#191f1b] p-3" aria-label="動画を探す">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-[#d4efdb]">動画を探す</h3>
        <button type="button" className="rounded-lg px-3 py-2 text-sm text-[#a7dfb8]" onClick={onClose}>閉じる</button>
      </div>
      <form className="space-y-2" onSubmit={e => { e.preventDefault(); search("youtube"); }}>
        <label className="block space-y-1 text-sm">
          <span className="font-semibold">曲名・アーティスト名</span>
          <input className="w-full rounded-xl border border-[#41614b] px-3 py-3" value={keyword} maxLength={200}
            disabled={disabled} onChange={e => setKeyword(e.target.value)} placeholder="検索ワードを入力" enterKeyHint="search" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button className={action} type="submit" disabled={disabled}><span className="text-[#fb7185]" aria-hidden="true">▶</span> YouTube <span aria-hidden="true">↗</span></button>
          <button className={action} type="button" disabled={disabled} onClick={() => search("bilibili")}><span className="text-[#91d8f5]" aria-hidden="true">▣</span> Bilibili <span aria-hidden="true">↗</span></button>
        </div>
      </form>
      <form className="space-y-2 border-t border-[#365c42] pt-3" onSubmit={e => { e.preventDefault(); showVideo(); }}>
        <label className="block space-y-1 text-sm">
          <span className="font-semibold">動画URLで試聴</span>
          <input className="w-full rounded-xl border border-[#41614b] px-3 py-3" value={url} maxLength={2000}
            inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            disabled={disabled} onChange={e => { setUrl(e.target.value); setError(""); setVideo(null); }} placeholder="動画の共有URLを貼り付け" />
        </label>
        <button type="submit" disabled={disabled || !url.trim()} className={action + " w-full"}>プレビューを表示</button>
      </form>
      {error && <p role="alert" className="text-xs leading-relaxed text-[#fb7185]">{error}</p>}
      {video && (
        <div className="space-y-2">
          <iframe key={video.embedUrl} title={video.service === "youtube" ? "YouTube動画プレビュー" : "Bilibili動画プレビュー"}
            src={video.embedUrl} className="w-full rounded-lg bg-black" style={{ aspectRatio: "16 / 9", minHeight: 200 }}
            allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          <div className="flex items-center justify-between gap-3 text-xs">
            <a href={video.url} target="_blank" rel="noopener noreferrer" className="text-[#a7dfb8] underline">公式ページで開く ↗</a>
            <button type="button" className="rounded-lg px-2 py-2 text-[#a7dfb8]" onClick={() => setVideo(null)}>試聴を閉じる</button>
          </div>
        </div>
      )}
      <p className="text-xs leading-relaxed text-gray-500">検索は公式サイトで開きます。動画の確認はできますが、URLから音声を保存する機能ではありません。</p>
    </section>
  );
}
