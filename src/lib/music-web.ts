/** Official site search and iframe preview only. Never resolve media download URLs. */
export type VideoService = "youtube" | "bilibili";
export type VideoPreview = { service: VideoService; url: string; embedUrl: string };

export function videoSearchUrl(service: VideoService, keyword: string): string {
  const query = keyword.trim();
  if (service === "youtube") {
    return query ? "https://www.youtube.com/results?search_query=" + encodeURIComponent(query) : "https://www.youtube.com/";
  }
  return query ? "https://search.bilibili.com/all?keyword=" + encodeURIComponent(query) : "https://www.bilibili.com/";
}

export function parseVideoPreview(value: string): VideoPreview | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) return null;

  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(host)) {
    const id = host === "youtu.be" ? parts[0]
      : url.pathname === "/watch" ? url.searchParams.get("v")
      : ["shorts", "live", "embed"].includes(parts[0]) ? parts[1] : null;
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    return {
      service: "youtube",
      url: "https://www.youtube.com/watch?v=" + id,
      embedUrl: "https://www.youtube.com/embed/" + id + "?playsinline=1&autoplay=0",
    };
  }

  if (["bilibili.com", "www.bilibili.com", "m.bilibili.com"].includes(host) && parts[0] === "video") {
    const id = parts[1] ?? "";
    const validBv = /^BV[A-Za-z0-9]{10}$/.test(id);
    const validAv = /^av[0-9]{1,18}$/i.test(id);
    if (!validBv && !validAv) return null;
    const requestedPage = url.searchParams.get("p");
    const page = requestedPage && /^[1-9][0-9]{0,5}$/.test(requestedPage) ? requestedPage : "1";
    const query = new URLSearchParams({ [validBv ? "bvid" : "aid"]: validBv ? id : id.slice(2), p: page, autoplay: "0" });
    return {
      service: "bilibili",
      url: "https://www.bilibili.com/video/" + id + "?p=" + page,
      embedUrl: "https://player.bilibili.com/player.html?" + query.toString(),
    };
  }
  return null;
}
