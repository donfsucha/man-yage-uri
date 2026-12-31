import {
  isSuwonDawnWindow, isSuwonSunday, isSuwonTransitionWindow, previousSuwonReplay,
  querySuwonDataApi, resolveSuwonPlayback, suwonFeedUrl, suwonKoreaDate, suwonStreamsUrl,
  suwonWorshipTitle, verifiedSuwonReplay, verifySuwonOembed, type SuwonProbe,
} from "@/lib/xcan/suwon-worship";
import { unstable_cache } from "next/cache";
import { isRecentReplay, needsReplayLabel, playbackRevalidationSeconds } from "@/lib/xcan/dated-replay";
import SuwonPlayer from "../../suwon/suwon-player";
import SuwonRefresh from "./suwon-refresh";

export const dynamic = "force-dynamic";

async function readSuwonPlayback(now: Date) {
  const today = suwonKoreaDate(now);
  const events: Parameters<SuwonProbe>[0][] = [];
  const probe: SuwonProbe = event => { events.push(event); };
  async function read(url: string) {
    const source = url === suwonStreamsUrl ? "streams" : url === suwonFeedUrl ? "feed" :
      url.endsWith("/live") ? "live" : "watch";
    const videoId = source === "watch" ? new URL(url).searchParams.get("v") ?? undefined : undefined;
    const started = Date.now();
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(6500) });
      const body = response.ok ? await response.text() : "";
      probe({ source, videoId, outcome: `http-${response.status}`, elapsedMs: Date.now() - started });
      return body;
    } catch (error) {
      probe({ source, videoId, outcome: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unavailable", elapsedMs: Date.now() - started });
      return "";
    }
  }
  const matched = await resolveSuwonPlayback(read(suwonStreamsUrl), read(suwonFeedUrl), now, read, {
    byDataApi: (ids, at) => querySuwonDataApi(ids, at, process.env.YOUTUBE_DATA_API_KEY, probe),
    verifyPublic: (candidate, at) => verifySuwonOembed(candidate, at, probe),
    probe,
  });
  if (isSuwonDawnWindow(now)) {
    console.info("[xcan:suwon] playback lookup", { today, events, selected: matched });
  }
  if (!matched || (!matched.live && (!matched.date || !isRecentReplay(matched.date, today)))) {
    throw new Error("No eligible Suwon dawn source found");
  }
  return { matched, checkedAt: now.getTime() };
}

const lookupSuwonWorship = unstable_cache(
  () => readSuwonPlayback(new Date()),
  ["xcan-suwon-dawn-lookup-v4"], { revalidate: playbackRevalidationSeconds },
);

export default async function SuwonWorshipPage() {
  const now = new Date();
  const today = suwonKoreaDate(now);
  const sunday = isSuwonSunday(now);
  const transition = isSuwonTransitionWindow(now);
  const dawn = isSuwonDawnWindow(now);
  const checked = sunday ? null : await (dawn ? readSuwonPlayback(now) : lookupSuwonWorship()).catch(() => null);
  const source = checked?.matched;
  const current = source?.date === today && (!source.live ||
    (checked && !needsReplayLabel(checked.checkedAt, now.getTime()))) ? source : null;
  // Preserve the already verified manual slot for this day only; prefer genuine live.
  const verifiedTodayReplay: typeof current = today === "2027-01-01"
    ? { videoId: "I0FaV6OolBw", date: "2027-01-01", live: false, provisional: true }
    : null;
  const worship = current ?? verifiedTodayReplay;
  if (worship) return (
    <>
      <SuwonRefresh enabled={transition && (worship.live || worship.provisional || !current)} />
      <script dangerouslySetInnerHTML={{ __html: "if (window.AndroidBot) window.xcanFullscreenClickBound = true;" }} />
      <SuwonPlayer key={worship.videoId} videoId={worship.videoId} title={suwonWorshipTitle(worship, now, !worship.live && !(worship === verifiedTodayReplay && worship.provisional))} suwonAutoStatus={{ provisional: Boolean(worship.provisional), live: worship.live }} />
    </>
  );

  // An earlier archive can be useful but must not be shown as today's successful connection.
  const archive = source && !source.live && source.date && source.date < today && isRecentReplay(source.date, today)
    ? source : [verifiedSuwonReplay, previousSuwonReplay].find(item => item.date && isRecentReplay(item.date, today));
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-zinc-950 p-6 text-center text-white">
      <h1 className="text-2xl font-bold">{sunday ? "일요일은 새벽기도회가 없습니다" : "오늘 새벽기도회 영상을 아직 확인하지 못했습니다"}</h1>
      {!sunday && <p>{transition ? "당일 방송이 확인되면 이 화면에서 자동으로 열립니다." : "영상이 준비되면 다시 확인해 주세요."}</p>}
      {!sunday && <SuwonRefresh enabled={transition} manual />}
      <a className="underline" href="https://www.youtube.com/@SuwonJeilCh/streams">수원제일교회 유튜브 보기</a>
      {archive && <a className="underline" href={`https://www.youtube.com/watch?v=${archive.videoId}`}>{suwonWorshipTitle(archive, now, true)} (이전 영상)</a>}
    </main>
  );
}
