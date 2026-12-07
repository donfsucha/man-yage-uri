import { getYouTubeText, readYouTubeJson } from "./youtube-json";

export const suwonFeedUrl = "https://www.youtube.com/feeds/videos.xml?channel_id=UCpT3ZKDtCRX67Knkzl7Uc6w";
export const suwonStreamsUrl = "https://www.youtube.com/@SuwonJeilCh/streams";
const suwonLiveUrl = "https://www.youtube.com/@SuwonJeilCh/live";
const dawnTitle = /새벽\s*(기도회|예배)/;

export const suwonChannelId = "UCpT3ZKDtCRX67Knkzl7Uc6w";
const youtubeVideoId = /^[A-Za-z0-9_-]{11}$/;
export type SuwonProbe = (event: { source: string; outcome: string; videoId?: string; date?: string | null; elapsedMs?: number }) => void;

export function isSuwonSunday(now: Date): boolean {
  return new Intl.DateTimeFormat("en", { timeZone: "Asia/Seoul", weekday: "short" }).format(now) === "Sun";
}

/** Refresh a page that was opened before air time or that is still showing a live event. */
export function isSuwonTransitionWindow(now: Date): boolean {
  const [hour, minute] = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now).split(":").map(Number);
  const time = hour * 60 + minute;
  return !isSuwonSunday(now) && time >= 4 * 60 + 45 && time < 6 * 60 + 45;
}

type DataVideo = {
  id?: string;
  snippet?: { channelId?: string; title?: string; description?: string; liveBroadcastContent?: string };
  status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string };
  contentDetails?: { duration?: string; contentRating?: { ytRating?: string } };
  liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string };
};

function positiveDuration(duration: string | undefined): boolean {
  return /^P(?=\d|T)(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+S)?)?$/.test(duration ?? "") &&
    /[1-9]\d*[DHMS]/.test(duration ?? "");
}

function broadcastDate(value: string | undefined): string | null {
  const millis = value ? Date.parse(value) : NaN;
  return Number.isFinite(millis) ? suwonKoreaDate(new Date(millis)) : null;
}

/** The official Data API verifies metadata; the official player still enforces playback access. */
export function parseSuwonDataVideo(item: DataVideo, allowed: ReadonlySet<string>, now: Date): SuwonWorship | null {
  const { id, snippet, status, contentDetails, liveStreamingDetails: broadcast } = item;
  if (!id || !allowed.has(id) || snippet?.channelId !== suwonChannelId ||
      !dawnTitle.test(snippet.title ?? "") || status?.embeddable !== true ||
      !["public", "unlisted"].includes(status.privacyStatus ?? "") ||
      ["failed", "rejected", "deleted"].includes(status.uploadStatus ?? "") ||
      contentDetails?.contentRating?.ytRating === "ytAgeRestricted" ||
      snippet.liveBroadcastContent === "upcoming") return null;
  const startDate = broadcastDate(broadcast?.actualStartTime);
  const today = suwonKoreaDate(now);
  if (snippet.liveBroadcastContent === "live") {
    return !isSuwonSunday(now) && startDate === today && !broadcast?.actualEndTime
      ? { videoId: id, date: today, live: true } : null;
  }
  if (snippet.liveBroadcastContent !== "none" || (broadcast?.actualStartTime && !broadcast?.actualEndTime) ||
      !positiveDuration(contentDetails?.duration)) return null;
  const date = startDate ?? worshipDate(snippet.title ?? "") ?? worshipDate(snippet.description ?? "");
  return date && date <= today ? { videoId: id, date, live: false } : null;
}

export async function querySuwonDataApi(
  ids: string[], now: Date, key: string | undefined, probe?: SuwonProbe, request = fetch,
): Promise<SuwonWorship[]> {
  const allowed = new Set(ids.filter(id => youtubeVideoId.test(id)).slice(0, 12));
  if (!allowed.size) return [];
  if (!key) { probe?.({ source: "data-api", outcome: "not-configured" }); return []; }
  const url = new URL("https://www.googleapis.com/youtube/v3/videos");
  url.searchParams.set("id", [...allowed].join(","));
  url.searchParams.set("part", "snippet,status,contentDetails,liveStreamingDetails");
  url.searchParams.set("fields", "items(id,snippet(channelId,title,description,liveBroadcastContent),status(embeddable,privacyStatus,uploadStatus),contentDetails(duration,contentRating(ytRating)),liveStreamingDetails(actualStartTime,actualEndTime))");
  const started = Date.now();
  try {
    const response = await request(url, { cache: "no-store", headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(5000) });
    probe?.({ source: "data-api", outcome: `http-${response.status}`, elapsedMs: Date.now() - started });
    if (!response.ok) return [];
    const payload = await response.json() as {items?: DataVideo[]};
    return (Array.isArray(payload.items) ? payload.items : []).flatMap(item => {
      const value = parseSuwonDataVideo(item, allowed, now);
      probe?.({ source: "data-api", outcome: value ? (value.live ? "live" : "replay") : "ineligible", videoId: item.id, date: value?.date });
      return value ? [value] : [];
    });
  } catch (error) {
    probe?.({ source: "data-api", outcome: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unavailable", elapsedMs: Date.now() - started });
    return [];
  }
}

export function findSuwonStreamIds(html: string): string[] {
  const data = readYouTubeJson(html, "ytInitialData");
  if (!data) return [];
  try {
    const ids = new Set<string>();
    const visit = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.lockupViewModel && typeof record.lockupViewModel === "object") {
        const video = record.lockupViewModel as { contentId?: unknown; metadata?: { lockupMetadataViewModel?: { title?: { content?: unknown }; metadata?: unknown } } };
        const title = video.metadata?.lockupMetadataViewModel?.title?.content;
        const details = JSON.stringify(video.metadata?.lockupMetadataViewModel?.metadata ?? "");
        const scheduled = /(?:upcoming|scheduled|예정)/i.test(details) &&
          !/BADGE_STYLE_TYPE_LIVE_NOW|LIVE_NOW/i.test(JSON.stringify(video));
        if (!scheduled && typeof title === "string" && dawnTitle.test(title) &&
            typeof video.contentId === "string" && /^[A-Za-z0-9_-]{11}$/.test(video.contentId)) {
          ids.add(video.contentId);
        }
      }
      const legacy = (record.videoRenderer ?? record.gridVideoRenderer) as
        { videoId?: unknown; title?: { simpleText?: string; runs?: { text?: string }[] } } | undefined;
      const legacyTitle = legacy?.title?.simpleText ?? legacy?.title?.runs?.map(({ text }) => text ?? "").join("") ?? "";
      if (typeof legacy?.videoId === "string" && /^[A-Za-z0-9_-]{11}$/.test(legacy.videoId) && dawnTitle.test(legacyTitle)) {
        ids.add(legacy.videoId);
      }
      Object.values(record).forEach(visit);
    };
    visit(data);
    return [...ids];
  } catch {
    return [];
  }
}

export function findLatestSuwonStream(html: string): string | null {
  const [id] = findSuwonStreamIds(html);
  return id ? `https://www.youtube.com/watch?v=${id}` : null;
}

export function findTodaySuwonWorship(xml: string, now = new Date()): string | null {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", year: "2-digit", month: "numeric", day: "numeric",
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const today = 20000000 + part("year") * 10000 + part("month") * 100 + part("day");
  let latest: { date: number; url: string } | null = null;

  for (const [entry] of xml.matchAll(/<entry\b[\s\S]*?<\/entry>/g)) {
    const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
    const description = entry.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1] ?? "";
    const date = description.match(/(\d{2,4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    if (!/새벽\s*(기도회|예배)/.test(title) || !id) continue;
    const url = `https://www.youtube.com/watch?v=${id}`;
    if (!date) continue;
    const year = Number(date[1]);
    const worshipDate = (year < 100 ? 2000 + year : year) * 10000 + Number(date[2]) * 100 + Number(date[3]);
    if (worshipDate <= today && (!latest || worshipDate > latest.date)) latest = { date: worshipDate, url };
  }
  return latest?.url ?? null;
}

export type SuwonWorship = { videoId: string; date: string | null; live: boolean; provisional?: true };

export const verifiedSuwonReplay: SuwonWorship = { videoId: "fiQpNKbegYw", date: "2026-11-24", live: false };
export const previousSuwonReplay: SuwonWorship = { videoId: "RPCDnFNlM7Q", date: "2026-11-23", live: false };

export function suwonKoreaDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function worshipDate(text: string): string | null {
  const date = text.match(/(\d{2,4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (!date) return null;
  const year = Number(date[1]);
  const iso = `${year < 100 ? 2000 + year : year}-${date[2].padStart(2, "0")}-${date[3].padStart(2, "0")}`;
  const timestamp = Date.parse(iso);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === iso ? iso : null;
}

export function findDatedSuwonFeedCandidates(xml: string, now = new Date()): SuwonWorship[] {
  const today = suwonKoreaDate(now);
  const candidates: SuwonWorship[] = [];
  for (const [entry] of xml.matchAll(/<entry\b[\s\S]*?<\/entry>/g)) {
    const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
    const description = entry.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1] ?? "";
    const videoId = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    const date = worshipDate(title) ?? worshipDate(description);
    if (!/새벽\s*(기도회|예배)/.test(title) || !videoId || !date || date > today) continue;
    candidates.push({ videoId, date, live: false });
  }
  return candidates.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

export function findDatedSuwonFeedWorship(xml: string, now = new Date()): SuwonWorship | null {
  return findDatedSuwonFeedCandidates(xml, now)[0] ?? null;
}

/** A public no-key candidate needs an explicit channel status, the same current-day
 * official RSS ID, and independently matching oEmbed channel/title/embed identity.
 * The official iframe still controls actual access and playback. */
export function findSuwonPublicCandidates(streams: string, feed: string, now: Date): SuwonWorship[] {
  const today = suwonKoreaDate(now);
  if (isSuwonSunday(now)) return [];
  const dated = new Set(findDatedSuwonFeedCandidates(feed, now).filter(item => item.date === today).map(item => item.videoId));
  if (!dated.size) return [];
  const data = readYouTubeJson(streams, "ytInitialData");
  const matches = new Map<string, SuwonWorship>();
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    const r = node as Record<string, unknown>;
    const model = r.lockupViewModel as {
      contentId?: string;
      metadata?: {lockupMetadataViewModel?: {title?: {content?: string}; metadata?: unknown}};
      contentImage?: unknown;
    } | undefined;
    const legacy = (r.videoRenderer ?? r.gridVideoRenderer) as {
      videoId?: string; title?: {simpleText?: string; runs?: {text: string}[]};
      lengthText?: {simpleText?: string}; publishedTimeText?: {simpleText?: string};
      badges?: unknown; thumbnailOverlays?: unknown; upcomingEventData?: unknown;
    } | undefined;
    const id = model?.contentId ?? legacy?.videoId;
    const title = model?.metadata?.lockupMetadataViewModel?.title?.content ??
      legacy?.title?.simpleText ?? legacy?.title?.runs?.map(item => item.text).join("") ?? "";
    if (id && dated.has(id) && dawnTitle.test(title) && (!worshipDate(title) || worshipDate(title) === today)) {
      const markers = JSON.stringify([model?.contentImage, legacy?.badges, legacy?.thumbnailOverlays]);
      const meta = JSON.stringify([model?.metadata?.lockupMetadataViewModel?.metadata, legacy?.publishedTimeText]);
      const isLive = /"(?:LIVE_NOW|BADGE_STYLE_TYPE_LIVE_NOW|LIVE|THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE)"/.test(markers);
      const scheduled = Boolean(legacy?.upcomingEventData) ||
        /"(?:UPCOMING|BADGE_STYLE_TYPE_UPCOMING|THUMBNAIL_OVERLAY_BADGE_STYLE_UPCOMING)"/.test(markers) ||
        /scheduled|upcoming|예정/i.test(meta);
      const streamed = /\bstreamed\b|스트리밍 시간|실시간 스트리밍:/i.test(meta);
      const duration = [legacy?.lengthText?.simpleText ?? "", markers].some(value =>
        [...value.matchAll(/(?:^|[^0-9:])((?:[0-9]+:)?[0-9]{1,2}:[0-9]{2})(?=$|[^0-9:])/g)]
          .some(([, time]) => /[1-9]/.test(time)));
      if (isLive && !scheduled) matches.set(id, { videoId: id, date: today, live: true, provisional: true });
      else if (!matches.has(id) && !scheduled && streamed && duration) {
        matches.set(id, { videoId: id, date: today, live: false, provisional: true });
      }
    }
    Object.values(r).forEach(visit);
  };
  visit(data);
  return [...matches.values()].sort((a, b) => Number(b.live) - Number(a.live));
}

const suwonAuthors = new Set(["/@suwonjeilch", "/channel/" + suwonChannelId.toLowerCase()]);

export async function verifySuwonOembed(candidate: SuwonWorship, now: Date, probe?: SuwonProbe, request = fetch): Promise<boolean> {
  const videoId = candidate.videoId;
  if (!youtubeVideoId.test(videoId)) return false;
  const endpoint = new URL("https://www.youtube.com/oembed");
  endpoint.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
  endpoint.searchParams.set("format", "json");
  const started = Date.now();
  try {
    const response = await request(endpoint, { cache: "no-store", signal: AbortSignal.timeout(3500) });
    probe?.({ source: "oembed", outcome: `http-${response.status}`, videoId, elapsedMs: Date.now() - started });
    if (!response.ok) return false;
    const data = await response.json() as {type?: string; provider_url?: string; title?: string; author_url?: string; html?: string};
    const author = new URL(data.author_url ?? "");
    const provider = new URL(data.provider_url ?? "");
    const iframeSrc = data.html?.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
    const src = iframeSrc ? new URL(iframeSrc) : null;
    const youtube = (u: URL | null) => u?.protocol === "https:" && (u.hostname === "www.youtube.com" || u.hostname === "youtube.com");
    const date = worshipDate(data.title ?? "");
    return data.type === "video" && youtube(provider) && youtube(author) &&
      suwonAuthors.has(author.pathname.replace(/\/$/, "").toLowerCase()) &&
      dawnTitle.test(data.title ?? "") && (!date || date === suwonKoreaDate(now)) &&
      youtube(src) && src?.pathname === `/embed/${videoId}`;
  } catch (error) {
    probe?.({ source: "oembed", outcome: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unverified", videoId, elapsedMs: Date.now() - started });
    return false;
  }
}

export function parseSuwonWatchWorship(html: string, candidateId: string): SuwonWorship | null {
  const payload = readYouTubeJson(html, "ytInitialPlayerResponse");
  if (!payload) return null;
  try {
    const data = payload as {
      playabilityStatus?: { status?: string; playableInEmbed?: boolean };
      videoDetails?: { videoId?: string; channelId?: string; title?: string; shortDescription?: string; lengthSeconds?: string; isLive?: boolean; isUpcoming?: boolean };
      microformat?: { playerMicroformatRenderer?: { liveBroadcastDetails?: { isLiveNow?: boolean; startTimestamp?: string; endTimestamp?: string } } };
    };
    const details = data.videoDetails;
    const broadcast = data.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
    if (data.playabilityStatus?.status !== "OK" || data.playabilityStatus.playableInEmbed !== true ||
        details?.videoId !== candidateId || details.channelId !== suwonChannelId ||
        !/새벽\s*(기도회|예배)/.test(details.title ?? "") || details.isUpcoming) return null;
    const live = !broadcast?.endTimestamp && (broadcast?.isLiveNow === true || (broadcast?.isLiveNow !== false && details.isLive === true));
    if (!live && ((broadcast?.startTimestamp && !broadcast.endTimestamp) ||
        !/^\d+$/.test(details.lengthSeconds ?? "") || Number(details.lengthSeconds) <= 0)) return null;
    const start = broadcast?.startTimestamp ? Date.parse(broadcast.startTimestamp) : NaN;
    const broadcastDate = Number.isFinite(start) ? suwonKoreaDate(new Date(start)) : null;
    const date = (live ? broadcastDate : null) ??
      worshipDate(details.title ?? "") ?? broadcastDate ?? worshipDate(details.shortDescription ?? "");
    return live || date ? { videoId: candidateId, date, live } : null;
  } catch {
    return null;
  }
}

export function chooseSuwonWorship(candidates: (SuwonWorship | null)[], now = new Date()): SuwonWorship | null {
  const today = suwonKoreaDate(now);
  const valid = candidates.filter((item): item is SuwonWorship =>
    item !== null && (item.date ? item.date <= today : item.live));
  return valid.find((item) => item.live && (!item.date || item.date === today)) ??
    valid.reduce<SuwonWorship | null>((latest, item) =>
      item.date && (!latest?.date || item.date > latest.date) ? item : latest, null);
}

export function isSuwonDawnWindow(now: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", hour: "2-digit", hourCycle: "h23",
  }).format(now));
  return hour >= 4 && hour < 9;
}

/** Watch HTML and the official Data API are independent verifiers; listings only discover IDs. */
export async function resolveSuwonPlayback(
  streams: string | Promise<string>, feed: string | Promise<string>, now: Date, fetchWatch = getYouTubeText,
  options: { byDataApi?: (ids: string[], now: Date) => Promise<SuwonWorship[]>; verifyPublic?: (candidate: SuwonWorship, now: Date) => Promise<boolean>; probe?: SuwonProbe } = {},
): Promise<SuwonWorship | null> {
  const today = suwonKoreaDate(now);
  const sunday = isSuwonSunday(now);
  const usable = (w: SuwonWorship | null) => w?.live && (sunday || w.date !== today) ? null : w;
  function inspect(html: string, id: string | undefined, source: string) {
    const payload = readYouTubeJson(html, "ytInitialPlayerResponse");
    const metadata = payload?.videoDetails as { videoId?: unknown } | undefined;
    const rawId = id ?? metadata?.videoId;
    const videoId = typeof rawId === "string" && youtubeVideoId.test(rawId) ? rawId : undefined;
    const playability = payload?.playabilityStatus as { status?: unknown; playableInEmbed?: boolean; reason?: string; messages?: string[] } | undefined;
    const status = playability?.status;
    // A generic website bot-check is not positive evidence; an explicit restriction is a veto.
    const genericBotPrompt = status === "LOGIN_REQUIRED" && !metadata?.videoId &&
      /(?:confirm|verify).{0,40}(?:not a bot|human)|봇이 아님|로봇이 아님/i.test([playability?.reason, ...(Array.isArray(playability?.messages) ? playability.messages : [])].join(" "));
    const denied = playability?.playableInEmbed === false ||
      (typeof status === "string" && status !== "OK" && !genericBotPrompt);
    const value = videoId ? usable(parseSuwonWatchWorship(html, videoId)) : null;
    const outcome = value ? (value.live ? "live" : "replay") : !html ? "empty" :
      typeof status === "string" && /^[A-Z_]{1,40}$/.test(status) && status !== "OK" ? status : "unverified";
    options.probe?.({ source, outcome, videoId, date: value?.date });
    return { value, videoId, denied };
  }
  const active = isSuwonDawnWindow(now) && !sunday ? (async () => {
    const html = await fetchWatch(suwonLiveUrl).catch(() => "");
    const direct = inspect(html, undefined, "live");
    return { ...direct, value: direct.value?.date === today ? direct.value : null };
  })() : Promise.resolve({ value: null, videoId: undefined, denied: false });
  const listed = (async () => {
    const [streamText, feedText] = await Promise.all([
      Promise.resolve(streams).catch(() => ""), Promise.resolve(feed).catch(() => ""),
    ]);
    const fromStreams = findSuwonStreamIds(streamText).slice(0, 5);
    const fromFeed = findDatedSuwonFeedCandidates(feedText, now).slice(0, 4).map(({ videoId }) => videoId);
    options.probe?.({ source: "streams", outcome: `candidates-${fromStreams.length}` });
    options.probe?.({ source: "feed", outcome: `candidates-${fromFeed.length}` });
    return { ids: [...new Set([...fromStreams, ...fromFeed])], streamText, feedText };
  })();
  const direct = await active;
  if (direct.value?.live) return direct.value;
  const sources = await listed;
  const ids = [...new Set([...(direct.videoId ? [direct.videoId] : []), ...sources.ids])];
  if (!ids.length) return direct.value;
  const fromApi = options.byDataApi
    ? options.byDataApi(ids, now).catch(() => [])
    : Promise.resolve([]);
  const fromWatch = Promise.all(ids.map(async id =>
    inspect(await fetchWatch(`https://www.youtube.com/watch?v=${id}`).catch(() => ""), id, "watch")));
  const candidate = findSuwonPublicCandidates(sources.streamText, sources.feedText, now)[0];
  const publicResult = candidate && options.verifyPublic
    ? options.verifyPublic(candidate, now).catch(() => false) : Promise.resolve(false);
  const [api, watch, independentlyPublic] = await Promise.all([fromApi, fromWatch, publicResult]);
  const blocked = new Set([direct, ...watch].filter(item => item.denied).map(item => item.videoId));
  const verified = chooseSuwonWorship([direct.value, ...watch.map(item => item.value),
    ...api.filter(item => !blocked.has(item.videoId)).map(usable)], now);
  if (verified?.date === today) return verified;
  if (candidate && independentlyPublic && !blocked.has(candidate.videoId)) {
    options.probe?.({ source: "official-public", outcome: candidate.live ? "provisional-live" : "provisional-replay", videoId: candidate.videoId, date: candidate.date });
    return candidate;
  }
  return verified;
}

export function suwonWorshipTitle(worship: SuwonWorship, now = new Date(), fallback = false): string {
  const name = "수원제일교회 새벽기도회";
  if (worship.live && (!worship.date || worship.date === suwonKoreaDate(now))) return `${name} · 실시간`;
  if (!worship.date) return name;
  const [year, month, day] = worship.date.split("-");
  return `${name} · ${year}년 ${Number(month)}월 ${Number(day)}일${!fallback && worship.date === suwonKoreaDate(now) ? "" : " 다시보기"}`;
}
