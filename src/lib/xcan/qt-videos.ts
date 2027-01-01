import { isRecentReplay } from "./dated-replay";
import { getYouTubeText, readYouTubeJson } from "./youtube-json";

export type QtChannel = { name: string; url: string; pattern: RegExp; dated: boolean; };

export const qtChannels: Record<string, QtChannel> = {
  "1": { name: "매일성경", url: "https://www.youtube.com/@scriptureunionkr/videos?hl=ko&gl=KR", pattern: /매일\s*성경/u, dated: true },
  "2": { name: "오늘의 양식", url: "https://www.youtube.com/@odbkorea/videos?hl=ko&gl=KR", pattern: /오늘의\s*양식/u, dated: true },
  "3": { name: "날마다 기막힌 새벽", url: "https://www.youtube.com/channel/UCARPvkMDoPEECp3hMU1eXwQ/videos?hl=ko&gl=KR", pattern: /날마다\s*기막힌\s*새벽\s*#\s*\d+/u, dated: false },
  "4": { name: "매일의 묵상", url: "https://www.youtube.com/channel/UCjHPrYoxZnPlYohdMQYEL7A/videos?hl=ko&gl=KR", pattern: /매일의\s*묵상/u, dated: true },
  "5": { name: "새롭게하소서", url: "https://www.youtube.com/channel/UCqCqf21juyyL_8peGs2CWGg/videos?hl=ko&gl=KR", pattern: /새롭게\s*하소서/u, dated: false },
};

type Candidate = { id: string; title: string; details: string };

// The CBS main series excludes the separately scheduled follow-up and sign-language editions.
function isMainQtTitle(channel: QtChannel, title: string): boolean {
  return channel.pattern.test(title) &&
    (channel.name !== qtChannels["5"].name || !/새롭게\s*그\s*후|수어\s*(?:통역|방송|판)|후속편/u.test(title));
}

function extractCandidates(data: unknown): Candidate[] {
  const found: Candidate[] = [];
  function visit(node: unknown) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    const record = node as Record<string, unknown>;
    if (record.lockupViewModel && typeof record.lockupViewModel === "object") {
      const video = record.lockupViewModel as { contentId?: unknown; metadata?: { lockupMetadataViewModel?: { title?: { content?: unknown }; metadata?: unknown } } };
      const title = video.metadata?.lockupMetadataViewModel?.title?.content;
      if (typeof video.contentId === "string" && typeof title === "string") {
        found.push({ id: video.contentId, title, details: JSON.stringify(video.metadata?.lockupMetadataViewModel?.metadata ?? "") });
      }
      return;
    }
    if (record.videoRenderer && typeof record.videoRenderer === "object") {
      const video = record.videoRenderer as { videoId?: unknown; title?: { simpleText?: string; runs?: { text?: string }[] }; publishedTimeText?: { simpleText?: string }; badges?: unknown };
      const title = video.title?.simpleText ?? video.title?.runs?.map((part) => part.text ?? "").join("");
      if (typeof video.videoId === "string" && title) found.push({ id: video.videoId, title, details: (video.publishedTimeText?.simpleText ?? "") + JSON.stringify(video.badges ?? "") });
      return;
    }
    Object.values(record).forEach(visit);
  }
  visit(data);
  return found;
}

function koreaDate(now: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  const number = (key: string) => Number(parts.find((part) => part.type === key)?.value);
  return { year: number("year"), month: number("month"), day: number("day") };
}

function datedScore(title: string, now: Date): number | null {
  const today = koreaDate(now);
  const match = title.match(/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/u);
  if (!match) return null;
  let year = match[1] ? Number(match[1]) : today.year;
  const month = Number(match[2]), day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const current = Date.UTC(today.year, today.month - 1, today.day);
  if (!match[1] && date.getTime() > current + 180 * 86400000) year -= 1;
  const score = Date.UTC(year, month - 1, day);
  return score <= current ? score : null;
}

export function findQtVideoCandidates(html: string, channel: QtChannel, now = new Date()): Candidate[] {
  const data = readYouTubeJson(html, "ytInitialData");
  if (!data) return [];
  try {
    const candidates = extractCandidates(data).filter((video) => {
      const title = video.title.normalize("NFC");
      return /^[\w-]{11}$/.test(video.id) && isMainQtTitle(channel, title) &&
        !/(shorts|쇼츠)/i.test(title) && !/(members.only|members_only|회원\s*전용|upcoming|scheduled|예정)/i.test(video.details) &&
        /(?:ago|전|streamed|실시간)/i.test(video.details);
    });
    if (!channel.dated) return candidates;
    const ranked = candidates.map((video) => ({ video, score: datedScore(video.title.normalize("NFC"), now) }))
      .filter((item): item is { video: Candidate; score: number } => item.score !== null)
      .sort((a, b) => b.score - a.score);
    return ranked.map(({ video }) => video);
  } catch { return []; }
}

export function findLatestQtVideo(html: string, channel: QtChannel, now = new Date()): Candidate | null {
  return findQtVideoCandidates(html, channel, now)[0] ?? null;
}

type QtReplay = { id: string; date: string };

const verifiedQtReplays: Record<string, QtReplay[]> = {
  "1": [{ id: "69PFckHcbVk", date: "2026-12-29" }, { id: "6GcKira19FI", date: "2026-12-28" }, { id: "lBvxI1iW7N8", date: "2026-12-21" }, { id: "RsYafE7AelU", date: "2026-11-23" }, { id: "dN9P84jUjUo", date: "2026-11-22" }],
  "2": [{ id: "RfDRH3gr5Cs", date: "2026-12-29" }, { id: "iXrdpOtflnI", date: "2026-12-28" }, { id: "wuptQAiiVfI", date: "2026-12-21" }, { id: "Sfgr45B0wMM", date: "2026-11-23" }, { id: "5woXUBKA3Po", date: "2026-11-22" }],
  "3": [{ id: "bv_ifY0mfJc", date: "2026-12-29" }, { id: "Sl2XAPTAPno", date: "2026-12-28" }, { id: "ZmkNtRlq7LQ", date: "2026-12-26" }, { id: "MYeH1FFBaSw", date: "2026-12-21" }, { id: "mMwIvVM1K44", date: "2026-12-19" }, { id: "VEuB3QNUjuM", date: "2026-11-23" }, { id: "VpxYCqI8Ji0", date: "2026-11-21" }],
  "4": [{ id: "dj6-LtLtvIc", date: "2026-12-29" }, { id: "BDnSKVqdt_Q", date: "2026-12-28" }, { id: "4yR3JOxSjlM", date: "2026-12-21" }, { id: "xgCMSUkrT6Q", date: "2026-11-23" }, { id: "CJLl-kCTXIY", date: "2026-11-22" }],
  "5": [{ id: "RXC6HhUwXwI", date: "2026-12-23" }, { id: "cF-7AJXcZ7s", date: "2026-11-23" }, { id: "UXTLRJDwPjs", date: "2026-11-20" }],
};

// Same-day emergency fallback; do not advertise it as tomorrow's selection.
const manualQtToday: Record<string, QtReplay> = {
  "1": { id: "FFcX4_pA_mc", date: "2027-01-02" },
  "2": { id: "Or-TDAITnIQ", date: "2027-01-02" },
  "3": { id: "8bnR4POHMrw", date: "2027-01-02" },
  "4": { id: "WcCAgFms-gc", date: "2027-01-02" },
  "5": { id: "sYaV-2JV1ec", date: "2026-12-30" },
};

const qtChannelIds: Record<string, string> = {
  "1": "UCroCQn7T3UZsE8N5oyaIP1w",
  "2": "UCrW6Fzvzy-XKuWbc5qgi-VA",
  "3": "UCARPvkMDoPEECp3hMU1eXwQ",
  "4": "UCjHPrYoxZnPlYohdMQYEL7A",
  "5": "UCqCqf21juyyL_8peGs2CWGg",
};

export function qtKoreaDate(now: Date): string {
  const { year, month, day } = koreaDate(now);
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

export function verifiedQtReplay(content: string, now = new Date()): QtReplay | null {
  if (!Object.prototype.hasOwnProperty.call(verifiedQtReplays, content)) return null;
  const today = qtKoreaDate(now);
  const manual = manualQtToday[content];
  const archived = verifiedQtReplays[content].find(({ date }) => date <= today) ?? null;
  if (manual && isRecentReplay(manual.date, today) && (!archived || manual.date >= archived.date)) return manual;
  return archived;
}

function parseVerifiedQtWatch(html: string, content: string, id: string): { title: string; published: string | null } | null {
  const payload = readYouTubeJson(html, "ytInitialPlayerResponse");
  if (!payload || !Object.prototype.hasOwnProperty.call(qtChannelIds, content)) return null;
  try {
    const data = payload as {
      playabilityStatus?: { status?: string; playableInEmbed?: boolean };
      videoDetails?: { videoId?: string; channelId?: string; title?: string; lengthSeconds?: string; isUpcoming?: boolean; isLive?: boolean };
      microformat?: { playerMicroformatRenderer?: {
        publishDate?: string; uploadDate?: string; canonicalUrl?: string; isShortsEligible?: boolean;
      } };
    };
    const metadata = data.microformat?.playerMicroformatRenderer;
    // Titles can omit "Shorts". A short runtime alone does not identify the format.
    if (metadata?.canonicalUrl?.includes("/shorts/") ||
        (!metadata?.canonicalUrl && metadata?.isShortsEligible === true)) return null;
    const details = data.videoDetails;
    // CBS main episodes are long-form; even a regular watch URL can be a teaser.
    // Keep this conservative ten-minute gate isolated to /l/5. When metadata
    // is incomplete, the verified full-episode replay remains the fallback.
    if (content === "5" && (metadata?.isShortsEligible === true ||
        !/^\d+$/.test(details?.lengthSeconds ?? "") || Number(details?.lengthSeconds) < 600)) return null;
    const title = details?.title?.normalize("NFC");
    if (data.playabilityStatus?.status !== "OK" || data.playabilityStatus.playableInEmbed !== true ||
        details?.videoId !== id || details.channelId !== qtChannelIds[content] ||
        !title || !isMainQtTitle(qtChannels[content], title) || /shorts|쇼츠/i.test(title) ||
        details.isUpcoming || details.isLive || !/^\d+$/.test(details.lengthSeconds ?? "") || Number(details.lengthSeconds) <= 0) return null;
    const published = metadata?.publishDate;
    if (!published) return { title, published: null };
    const at = Date.parse(published);
    if (!Number.isFinite(at)) return { title, published: null };
    if (/^\d{4}-\d\d-\d\d$/.test(published)) {
      return { title, published: new Date(at).toISOString().slice(0, 10) === published ? published : null };
    }
    return { title, published: /(?:Z|[+-]\d\d:\d\d)$/u.test(published) ? qtKoreaDate(new Date(at)) : null };
  } catch { return null; }
}

export function parseQtWatchDate(html: string, content: string, id: string): string | null {
  return parseVerifiedQtWatch(html, content, id)?.published ?? null;
}

export function qtFeedUrl(content: string): string {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${qtChannelIds[content]}`;
}

function findQtFeedShortIds(xml: string): Set<string> {
  const ids = new Set<string>();
  for (const [entry] of xml.matchAll(/<entry\b[\s\S]*?<\/entry>/g)) {
    if (!/<link\b[^>]*\bhref\s*=\s*["'][^"']*\/shorts\//i.test(entry)) continue;
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    if (id) ids.add(id);
  }
  return ids;
}

function findQtFeedCandidates(xml: string, channel: QtChannel): Candidate[] {
  const results: Candidate[] = [];
  for (const [entry] of xml.matchAll(/<entry\b[\s\S]*?<\/entry>/g)) {
    // Remove Shorts before they consume the three RSS verification slots.
    if (/<link\b[^>]*\bhref\s*=\s*["'][^"']*\/shorts\//i.test(entry)) continue;
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1].normalize("NFC") ?? "";
    if (id && isMainQtTitle(channel, title) && !/shorts|쇼츠/i.test(title)) results.push({ id, title, details: "" });
  }
  return results;
}

/** Discover via both official endpoints, then independently verify playable watch metadata. */
export async function resolveQtPlayback(content: string, list: string, feed: string, now: Date, fetchWatch = getYouTubeText): Promise<QtReplay | null> {
  if (!Object.prototype.hasOwnProperty.call(qtChannelIds, content)) return null;
  const channel = qtChannels[content];
  // The same official-feed Short can appear in the independent channel list.
  // Reject known Short IDs across both paths before consuming watch slots.
  const knownShortIds = content === "5" ? findQtFeedShortIds(feed) : new Set<string>();
  const listed = findQtVideoCandidates(list, channel, now)
    .filter(({ id }) => !knownShortIds.has(id)).slice(0, 3);
  const fed = findQtFeedCandidates(feed, channel)
    .filter(({ id, title }) => !knownShortIds.has(id) && (!channel.dated || datedScore(title, now) !== null)).slice(0, 3);
  const ids = [...new Set([...listed, ...fed].map(({ id }) => id))];
  const results = await Promise.all(ids.map(async (id): Promise<QtReplay | null> => {
    try {
      const watch = parseVerifiedQtWatch(await fetchWatch(`https://www.youtube.com/watch?v=${id}`), content, id);
      if (!watch) return null;
      const score = channel.dated ? datedScore(watch.title, now) : null;
      const date = channel.dated ? (score === null ? null : new Date(score).toISOString().slice(0, 10)) : watch.published;
      return date && date <= qtKoreaDate(now) ? { id, date } : null;
    } catch { return null; }
  }));
  return results.reduce<QtReplay | null>((latest, item) => item && (!latest || item.date > latest.date) ? item : latest, null);
}

export function resolveDatedQtCandidate(content: string, candidate: Candidate | null, watchDate: string | null, now = new Date()): QtReplay | null {
  if (!candidate || !Object.prototype.hasOwnProperty.call(qtChannels, content)) return null;
  const legacyScore = qtChannels[content].dated ? datedScore(candidate.title.normalize("NFC"), now) : null;
  const date = legacyScore === null ? watchDate : new Date(legacyScore).toISOString().slice(0, 10);
  return date && date <= qtKoreaDate(now) ? { id: candidate.id, date } : null;
}

export function chooseDatedQtVideo(content: string, candidate: Candidate | null, watchDate: string | null, now = new Date()): QtReplay | null {
  const seed = verifiedQtReplay(content, now);
  const today = qtKoreaDate(now);
  const current = resolveDatedQtCandidate(content, candidate, watchDate, now);
  if (current && (!seed || current.date >= seed.date)) return current;
  return seed && seed.date <= today ? seed : null;
}

export function qtVideoTitle(content: string, video: QtReplay, now = new Date(), fallback = false): string {
  const [year, month, day] = video.date.split("-");
  return `${qtChannels[content].name} · ${year}년 ${Number(month)}월 ${Number(day)}일${!fallback && video.date === qtKoreaDate(now) ? "" : " 다시보기"}`;
}
