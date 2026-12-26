"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChapterReadingPlan, type ChapterProgressHandle } from "@/components/xcan/chapter-reading-plan";
import { chapterRangesForVideo, type BibleChapter } from "@/lib/xcan/chapter-progress";
import { requestVideoFullscreen } from "@/lib/xcan/fullscreen";
import { useScreenWakeLock } from "@/lib/xcan/use-screen-wake-lock";
import {
  findKoreanBibleIndexByBook,
  findKoreanBibleIndexByDay,
  findKoreanBibleIndexByVideoId,
  groupKoreanBibleVideosByBook,
  koreanBiblePlaylistId,
  koreanBibleProgressKey,
  koreanBibleVideos,
  legacyKoreanBibleProgressKey,
  type KoreanBibleBookGroup,
  type KoreanBibleVideo,
} from "@/lib/xcan/bible-reading";

type SavedProgress = {
  index: number;
  seconds: number;
  completedDays: number[];
  updatedAt: string;
};

const emptyProgress: SavedProgress = {
  index: 0,
  seconds: 0,
  completedDays: [],
  updatedAt: "",
};

type YouTubePlayer = {
  playVideo?: () => void;
  loadVideoById: (options: {
    videoId: string;
    startSeconds?: number;
  }) => void;
  loadPlaylist?: (options: {
    list: string;
    listType: "playlist";
    index: number;
    startSeconds?: number;
  }) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  setPlaybackRate?: (rate: number) => void;
  setOption?: (module: string, option: string, value: unknown) => void;
  unloadModule?: (module: string) => void;
  destroy?: () => void;
};

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementId: string,
        options: {
          videoId?: string;
          width: string;
          height: string;
          playerVars: Record<string, string | number>;
          events: {
            onReady: (event: { target: YouTubePlayer }) => void;
            onStateChange: (event: { data: number; target: YouTubePlayer }) => void;
          };
        },
      ) => YouTubePlayer;
      PlayerState: {
        ENDED: number;
        PLAYING: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
    androidSpeed?: number;
    xcanSetPlaybackRate?: (rate: number) => void;
    xcanOpenReadingPlan?: () => void;
  }
}

function readSavedProgress() {
  const saved =
    window.localStorage.getItem(koreanBibleProgressKey) ??
    window.localStorage.getItem(legacyKoreanBibleProgressKey);

  if (saved && !window.localStorage.getItem(koreanBibleProgressKey)) {
    window.localStorage.setItem(koreanBibleProgressKey, saved);
  }

  return saved;
}

function normalizeCompletedDays(value: unknown) {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(
      value
        .map((item) => Number(item))
        .filter((item) => Number.isFinite(item) && item > 0),
    ),
  ).sort((a, b) => a - b);
}

type StoredKoreanBibleProgress = Partial<
  SavedProgress & {
    currentIndex: number;
    positionSeconds: number;
    dayNumber: number;
    videoId: string | null;
    book: string;
    title: string;
  }
>;

function resolveSavedProgressIndex(parsed: StoredKoreanBibleProgress) {
  const savedVideoId = typeof parsed.videoId === "string" ? parsed.videoId : "";

  if (savedVideoId) {
    const indexByVideo = findKoreanBibleIndexByVideoId(savedVideoId);
    if (indexByVideo >= 0) return indexByVideo;
  }

  const savedBook = typeof parsed.book === "string" ? parsed.book : "";
  const savedTitle = typeof parsed.title === "string" ? parsed.title : "";
  const looksLikeBookStart = !savedVideoId || savedTitle.includes("\uC2DC\uC791");

  if (looksLikeBookStart && savedBook) {
    const indexByBook = findKoreanBibleIndexByBook(savedBook);
    if (indexByBook >= 0) return indexByBook;
  }

  const savedDay = Number(parsed.dayNumber);
  if (Number.isFinite(savedDay)) {
    const indexByDay = findKoreanBibleIndexByDay(savedDay);
    if (indexByDay >= 0) return indexByDay;
  }

  const parsedIndex = Number(parsed.index ?? parsed.currentIndex);
  if (!Number.isFinite(parsedIndex)) return 0;

  return Math.min(koreanBibleVideos.length - 1, Math.max(0, parsedIndex));
}

function loadSavedProgress(): SavedProgress {
  if (typeof window === "undefined") {
    return emptyProgress;
  }

  try {
    const saved = readSavedProgress();
    if (!saved) return emptyProgress;

    const parsed = JSON.parse(saved) as StoredKoreanBibleProgress;

    return {
      index: resolveSavedProgressIndex(parsed),
      seconds: Math.max(0, Number(parsed.seconds ?? parsed.positionSeconds) || 0),
      completedDays: normalizeCompletedDays(parsed.completedDays),
      updatedAt: String(parsed.updatedAt || ""),
    };
  } catch {
    return emptyProgress;
  }
}

function playBibleVideo(player: YouTubePlayer, video: KoreanBibleVideo, seconds: number) {
  if (video.videoId) {
    if (!player.loadVideoById) return;
    player.loadVideoById({
      videoId: video.videoId,
      startSeconds: seconds,
    });
    return;
  }

  player.loadPlaylist?.({
    list: koreanBiblePlaylistId,
    listType: "playlist",
    index: video.playlistIndex,
    startSeconds: seconds,
  });
}

function disableYoutubeCaptions(player: YouTubePlayer | null) {
  player?.setOption?.("captions", "track", {});
  player?.unloadModule?.("captions");
}

function playCurrentVideo(player: YouTubePlayer | null) {
  requestVideoFullscreen("xcan-player-shell");
  if (typeof player?.playVideo === "function") {
    applyYoutubePlaybackRate(player);
    disableYoutubeCaptions(player);
    player.playVideo();
  }
}

function applyYoutubePlaybackRate(player: YouTubePlayer | null, requestedRate?: number) {
  const rate = Number(
    requestedRate ?? (typeof window !== "undefined" ? window.androidSpeed : undefined) ?? 1,
  );

  if (!Number.isFinite(rate) || rate <= 0) return;
  player?.setPlaybackRate?.(rate);
}

function saveProgressSnapshot(progress: SavedProgress) {
  const currentVideo = koreanBibleVideos[progress.index] ?? koreanBibleVideos[0];

  window.localStorage.setItem(
    koreanBibleProgressKey,
    JSON.stringify({
      contentKey: "korean_bible_reading",
      sourceType: "youtube_sequence",
      playlistId: koreanBiblePlaylistId,
      index: progress.index,
      currentIndex: progress.index,
      dayNumber: currentVideo.day,
      book: currentVideo.book,
      title: currentVideo.title,
      videoId: currentVideo.videoId ?? null,
      playlistIndex: currentVideo.playlistIndex,
      seconds: progress.seconds,
      positionSeconds: progress.seconds,
      completedDays: progress.completedDays,
      updatedAt: progress.updatedAt,
    }),
  );
  window.localStorage.removeItem(legacyKoreanBibleProgressKey);
}

function saveProgress(player: YouTubePlayer, index: number, completedDays: number[]) {
  const seconds = Math.max(0, Math.floor(player.getCurrentTime?.() ?? 0));
  saveProgressSnapshot({
    index,
    seconds,
    completedDays,
    updatedAt: new Date().toISOString(),
  });
}

type TrialSample = { index: number; now: number; seconds: number; state: number; usable: boolean };

function createBibleRecoveryTrial() {
  let index = -1;
  let last = 0;
  let position = 0;
  let moved = false;
  let stoppedSince: number | null = null;
  let retried = false;
  let offered = false;

  return (sample: TrialSample): { type: "retry" | "offer"; position: number } | undefined => {
    if (!Number.isFinite(sample.seconds) || !Number.isFinite(sample.now) || sample.seconds < 0) return;
    if (index !== sample.index) {
      index = sample.index;
      position = sample.seconds;
      moved = false;
      retried = false;
      offered = false;
      stoppedSince = null;
    }
    const gap = sample.now - last;
    last = sample.now;
    // Only documented playing, buffering, and unstarted states qualify. A
    // deliberate pause, completed video, hidden tab, or lost connection never auto-resumes.
    if (!sample.usable || gap < 0 || gap > 4500 || ![1, 3, -1].includes(sample.state)) {
      stoppedSince = null;
      return;
    }
    if (sample.state === 1 && sample.seconds > position + 0.25) {
      moved = true;
      position = sample.seconds;
      stoppedSince = null;
      return;
    }
    if (!retried && sample.state === 1 && sample.seconds + 2 < position) {
      position = sample.seconds;
      moved = false;
      stoppedSince = null;
      return;
    }
    if (!moved) return;
    if (stoppedSince === null) stoppedSince = sample.now;
    if (!retried && sample.now - stoppedSince >= 15000) {
      retried = true;
      stoppedSince = sample.now;
      return { type: "retry", position: Math.floor(position) };
    }
    if (retried && !offered && sample.now - stoppedSince >= 20000) {
      offered = true;
      return { type: "offer", position: Math.floor(position) };
    }
  };
}

function toggleDay(completedDays: number[], day: number) {
  const next = new Set(completedDays);
  if (next.has(day)) {
    next.delete(day);
  } else {
    next.add(day);
  }

  return Array.from(next).sort((a, b) => a - b);
}

const videoIndexByChapter = new Map<string, number>();
koreanBibleVideos.forEach((video, index) => {
  chapterRangesForVideo(video).forEach(({ key }) => videoIndexByChapter.set(key, index));
});

function getGroupKey(group: KoreanBibleBookGroup) {
  return `${group.book}-${group.startDay}`;
}

export default function BibleWebStartPage() {
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [confirmedVideoChapters, setConfirmedVideoChapters] = useState<string[]>([]);
  const watchedDays = useMemo(() => {
    const keys = new Set(confirmedVideoChapters);
    return new Set(koreanBibleVideos.filter(video => chapterRangesForVideo(video).every(chapter => keys.has(chapter.key))).map(video => video.day));
  }, [confirmedVideoChapters]);
  const chapterProgressRef = useRef<ChapterProgressHandle | null>(null);
  const readingPanelRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const activeIndexRef = useRef(0);
  const completedDaysRef = useRef<number[]>([]);
  const planOpenRef = useRef(false);
  const openedInitialAppPlanRef = useRef(false);
  const [savedProgress, setSavedProgress] = useState<SavedProgress>(emptyProgress);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [trialFallback, setTrialFallback] = useState<{ videoId: string; position: number } | null>(null);
  const [isPlanOpen, setIsPlanOpen] = useState(false);
  const [openGroupKey, setOpenGroupKey] = useState<string | null>(null);
  const [showChrome, setShowChrome] = useState(true);
  const [isXcanApp, setIsXcanApp] = useState(false);
  const chromeTimerRef = useRef<number | null>(null);

  useScreenWakeLock(isReady);

  useEffect(() => {
    if (isPlanOpen) readingPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [isPlanOpen]);

  const revealChrome = useCallback(() => {
    setShowChrome(true);
    if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    if (isPlaying) {
      chromeTimerRef.current = window.setTimeout(() => setShowChrome(false), 3200);
    }
  }, [isPlaying]);

  useEffect(() => {
    window.xcanSetPlaybackRate = (rate: number) => {
      applyYoutubePlaybackRate(playerRef.current, rate);
    };

    return () => {
      window.xcanSetPlaybackRate = undefined;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setIsXcanApp(Boolean(window.AndroidBot));
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(revealChrome, 0);
    return () => {
      window.clearTimeout(timer);
      if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    };
  }, [isPlaying, revealChrome]);

  const bookGroups = useMemo(() => groupKoreanBibleVideosByBook(koreanBibleVideos), []);

  const currentVideo = koreanBibleVideos[savedProgress.index] ?? koreanBibleVideos[0];
  const shouldHideChrome = isPlaying && !showChrome && !isPlanOpen;

  const findGroupKeyForIndex = useCallback(
    (index: number) => {
      const video = koreanBibleVideos[index] ?? koreanBibleVideos[0];
      const group = bookGroups.find((item) =>
        item.items.some((entry) => entry.day === video.day),
      );
      return group ? getGroupKey(group) : null;
    },
    [bookGroups],
  );

  useEffect(() => {
    window.xcanOpenReadingPlan = () => {
      setOpenGroupKey((value) => value ?? findGroupKeyForIndex(savedProgress.index));
      planOpenRef.current = true;
      setIsPlanOpen(true);
      setShowChrome(true);
    };

    if (new URLSearchParams(window.location.search).get("openPlan") === "1") {
      if (!window.AndroidBot || !openedInitialAppPlanRef.current) {
        if (window.AndroidBot) openedInitialAppPlanRef.current = true;
        window.xcanOpenReadingPlan();
      }
    }

    return () => {
      window.xcanOpenReadingPlan = undefined;
    };
  }, [findGroupKeyForIndex, savedProgress.index]);

  const setProgress = (progress: SavedProgress) => {
    activeIndexRef.current = progress.index;
    completedDaysRef.current = progress.completedDays;
    setSavedProgress(progress);
    saveProgressSnapshot(progress);
  };

  const startAtIndex = (index: number, seconds = 0) => {
    chapterProgressRef.current?.resetSample();
    setTrialFallback(null);
    const safeIndex = Math.min(koreanBibleVideos.length - 1, Math.max(0, index));
    const video = koreanBibleVideos[safeIndex] ?? koreanBibleVideos[0];
    const nextProgress = {
      index: safeIndex,
      seconds,
      completedDays: completedDaysRef.current,
      updatedAt: new Date().toISOString(),
    };

    setProgress(nextProgress);
    planOpenRef.current = false;
    requestVideoFullscreen("xcan-player-shell");
    setIsPlaying(true);
    setIsPlanOpen(false);
    setOpenGroupKey(findGroupKeyForIndex(safeIndex));

    if (playerRef.current) {
      playBibleVideo(playerRef.current, video, seconds);
      applyYoutubePlaybackRate(playerRef.current);
    }
  };

  const openChapterVideo = ({ key }: BibleChapter) => {
    const index = videoIndexByChapter.get(key);
    if (isReady && index !== undefined) startAtIndex(index, 0);
  };

  useEffect(() => {
    const progress = loadSavedProgress();
    const params = new URLSearchParams(window.location.search);
    const planRequested = params.get("openPlan") === "1";
    const recoveryTrial = params.get("recoveryTrial") === "1" && /Android 10(?:[;.)\s]|$)/i.test(navigator.userAgent);
    const checkRecovery = createBibleRecoveryTrial();
    let retryAt: { index: number; position: number } | null = null;
    planOpenRef.current = planRequested;
    activeIndexRef.current = progress.index;
    completedDaysRef.current = progress.completedDays;
    window.setTimeout(() => {
      setSavedProgress(progress);
      setOpenGroupKey(findGroupKeyForIndex(progress.index));
    }, 0);

    window.onYouTubeIframeAPIReady = () => {
      const initialVideo = koreanBibleVideos[activeIndexRef.current] ?? koreanBibleVideos[0];

      playerRef.current = new window.YT!.Player("youtube-player", {
        videoId: initialVideo.videoId,
        width: "100%",
        height: "100%",
        playerVars: {
          autoplay: planRequested ? 0 : 1,
          controls: 1,
          playsinline: recoveryTrial ? 1 : 0,
          rel: 0,
          origin: "https://ifwe.cnanfc.com",
          cc_load_policy: 0,
          iv_load_policy: 3,
          start: Math.floor(progress.seconds),
        },
        events: {
          onReady: (event) => {
            playerRef.current = event.target;
            if (!planRequested) {
              playBibleVideo(event.target, initialVideo, progress.seconds);
            }
            applyYoutubePlaybackRate(event.target);
            disableYoutubeCaptions(event.target);
            setIsReady(true);
          },
          onStateChange: (event) => {
            if (event.data !== window.YT?.PlayerState.PLAYING && event.data !== window.YT?.PlayerState.ENDED) chapterProgressRef.current?.resetSample();
            if (event.data === window.YT?.PlayerState.PLAYING) {
              if (planOpenRef.current) return;
              requestVideoFullscreen("xcan-player-shell");
              applyYoutubePlaybackRate(event.target);
              disableYoutubeCaptions(event.target);
              setIsPlaying(true);
              if (retryAt?.index !== activeIndexRef.current) {
                saveProgress(event.target, activeIndexRef.current, completedDaysRef.current);
              }
            }

            if (event.data === window.YT?.PlayerState.ENDED) {
              const currentIndex = activeIndexRef.current;
              const completedVideo = koreanBibleVideos[currentIndex] ?? koreanBibleVideos[0];
              const qualified = chapterProgressRef.current?.finish(completedVideo, (event.target as YouTubePlayer & { getDuration?: () => number }).getDuration?.() ?? 0) ?? false;
              const nextCompletedDays = qualified ? Array.from(
                new Set([...completedDaysRef.current, completedVideo.day]),
              ).sort((a, b) => a - b) : completedDaysRef.current;
              const nextIndex = Math.min(currentIndex + 1, koreanBibleVideos.length - 1);
              const nextProgress = {
                index: nextIndex,
                seconds: 0,
                completedDays: nextCompletedDays,
                updatedAt: new Date().toISOString(),
              };

              setProgress(nextProgress);
              setOpenGroupKey(findGroupKeyForIndex(nextIndex));
              if (currentIndex < koreanBibleVideos.length - 1) {
                playBibleVideo(event.target, koreanBibleVideos[nextIndex], 0);
              } else {
                setIsPlaying(false);
                setIsPlanOpen(true);
                planOpenRef.current = true;
              }
            }
          },
        },
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );

    if (window.YT?.Player) {
      window.onYouTubeIframeAPIReady();
    } else if (!existingScript) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.body.appendChild(tag);
    }

    const coverageTimer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      if (recoveryTrial) {
        try {
          const index = activeIndexRef.current;
          if (retryAt && retryAt.index !== index) retryAt = null;
          const video = koreanBibleVideos[index];
          const currentUrl = (player as YouTubePlayer & { getVideoUrl?: () => string }).getVideoUrl?.();
          const currentId = currentUrl ? new URL(currentUrl).searchParams.get("v") : null;
          const seconds = player.getCurrentTime();
          const state = player.getPlayerState();
          const usable = !planOpenRef.current && document.visibilityState === "visible" && navigator.onLine &&
            Boolean(video?.videoId && video.videoId === currentId);
          if (usable && state === 1 && retryAt?.index === index && seconds > retryAt.position + 1) {
            retryAt = null;
            setTrialFallback(null);
          }
          const finding = checkRecovery({ index, now: performance.now(), seconds, state, usable });
          if (finding && video?.videoId) {
            if (finding.type === "retry") {
              retryAt = { index, position: finding.position };
              saveProgressSnapshot({ index, seconds: finding.position, completedDays: completedDaysRef.current, updatedAt: new Date().toISOString() });
              console.info("[XCAN trial] restoring", { videoId: video.videoId, ...finding });
              playBibleVideo(player, video, finding.position);
            } else {
              console.info("[XCAN trial] recovery not confirmed", { videoId: video.videoId, ...finding });
              setTrialFallback({ videoId: video.videoId, position: finding.position });
            }
          }
        } catch {
          // Passive sampling must never interrupt normal playback.
        }
      }
      chapterProgressRef.current?.sample(koreanBibleVideos[activeIndexRef.current], player.getCurrentTime(), (player as YouTubePlayer & { getDuration?: () => number }).getDuration?.() ?? 0, (player as YouTubePlayer & { getPlaybackRate?: () => number }).getPlaybackRate?.() ?? 1, player.getPlayerState() === window.YT?.PlayerState.PLAYING);
    }, 1000);

    saveTimerRef.current = window.setInterval(() => {
      if (!playerRef.current || retryAt?.index === activeIndexRef.current) return;
      if (playerRef.current.getPlayerState?.() === window.YT?.PlayerState.PLAYING) {
        saveProgress(playerRef.current, activeIndexRef.current, completedDaysRef.current);
      }
    }, 5000);

    return () => {
      window.clearInterval(coverageTimer);
      if (saveTimerRef.current) window.clearInterval(saveTimerRef.current);
      playerRef.current?.destroy?.();
      window.onYouTubeIframeAPIReady = undefined;
    };
  }, [findGroupKeyForIndex]);

  const startLabel =
    savedProgress.seconds > 0
      ? `${currentVideo.title} ${Math.floor(savedProgress.seconds / 60)}분부터 이어보기`
      : `${currentVideo.title} 시작`;

  return (
    <main className="min-h-screen bg-black text-white">
      <section id="xcan-player-shell" className="relative mx-auto flex min-h-screen w-full max-w-none flex-col overflow-hidden">

        <div className="flex min-h-screen w-full items-start justify-center bg-black">
          <div className="w-full bg-black">
            <div id="youtube-shell" className="relative aspect-video w-full">
              <div id="youtube-player" className="absolute inset-0 h-full w-full" />
              {(!isReady || !isPlaying) && (
                <button
                  className="absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-3 bg-black/45 px-6 text-center"
                  type="button"
                  onClick={() => {
                    playCurrentVideo(playerRef.current);
                    setIsPlaying(true);
                  }}
                >
                  <span className="max-w-[88vw] rounded-full bg-emerald-500 px-6 py-4 text-lg font-black shadow-xl shadow-black/40 sm:text-xl">
                    {startLabel}
                  </span>
                  <span className="text-sm font-bold text-white/80">
                    자동재생이 막히면 한 번 눌러 주세요.
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {trialFallback && (
          <a
            className="absolute bottom-4 left-4 z-30 rounded-xl bg-black/90 px-5 py-3 text-white"
            href={`https://www.youtube.com/watch?v=${trialFallback.videoId}&t=${trialFallback.position}s`}
          >
            멈춘 위치를 유튜브에서 열기
          </a>
        )}

        {!isXcanApp && shouldHideChrome && (
          <button
            aria-label="재생 화면 메뉴 표시"
            className="absolute inset-x-0 top-0 z-10 aspect-video cursor-default bg-transparent"
            type="button"
            onClick={revealChrome}
          />
        )}

        {!isXcanApp && (
          <button
            aria-label="성경 읽기표 열기"
            className="m-3 self-start rounded-md bg-sky-500/95 px-4 py-3 text-sm font-black text-white"
            type="button"
            onClick={() => {
              setOpenGroupKey((value) => value ?? findGroupKeyForIndex(savedProgress.index));
              planOpenRef.current = true;
              setIsPlanOpen(true);
            }}
          >
            읽기표
          </button>
        )}

        {(
          <div ref={readingPanelRef} style={{ display: isPlanOpen ? undefined : "none" }} className="relative mx-auto w-full max-w-3xl border-t border-white/15 bg-zinc-950 px-3 pb-4 pt-3 text-white">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-emerald-300">성경 읽기표</p>
                <h2 className="text-lg font-black">성경 읽기표 · 책별 시작 위치</h2>
                <p className="mt-1 text-xs font-bold text-white/65">
                  책을 먼저 열고, 안에서 원하는 일차를 선택하세요.
                </p>
              </div>
              <button
                className="min-w-16 shrink-0 whitespace-nowrap rounded-md bg-white/10 px-3 py-2 text-xs font-black text-white"
                type="button"
                onClick={() => {
                  planOpenRef.current = false;
                  setIsPlanOpen(false);
                }}
              >
                닫기
              </button>
            </div>

            <div className="mb-3 rounded-md bg-white/8 px-3 py-2 text-xs font-bold text-white/80">
              현재 위치: {currentVideo.title} · 일차 완료 {savedProgress.completedDays.length}/
              {koreanBibleVideos.length}
            </div>

            <div className="pr-1">
              <ChapterReadingPlan onVideoProgressChange={setConfirmedVideoChapters} ref={chapterProgressRef} visible={isPlanOpen} currentBook={currentVideo.book} legacyCount={savedProgress.completedDays.length} onOpenChapter={isXcanApp ? openChapterVideo : undefined} canOpenChapter={isReady} />
              {bookGroups.map((group) => {
                const key = getGroupKey(group);
                const isOpen = openGroupKey === key;
                const completedInGroup = group.items.filter((video) =>
                  savedProgress.completedDays.includes(video.day),
                ).length;
                const dayLabel =
                  group.startDay === group.endDay
                    ? `${group.startDay}일차부터`
                    : `${group.startDay}-${group.endDay}일차`;

                return (
                  <section className="mb-2 rounded-lg border border-white/10 bg-white/5" key={key}>
                    <button
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                      type="button"
                      onClick={() => setOpenGroupKey(isOpen ? null : key)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-base font-black">{group.book}</span>
                        <span className="block truncate text-xs font-bold text-white/60">
                          {dayLabel} · {completedInGroup}/{group.items.length} 완료
                        </span>
                      </span>
                      <span className="shrink-0 rounded-md bg-white/10 px-3 py-2 text-xs font-black text-white">
                        {isOpen ? "접기" : "열기"}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="border-t border-white/10 px-2 py-2">
                        {group.items.map((video) => {
                          const index = koreanBibleVideos.findIndex((item) => item.day === video.day);
                          const isCurrent = index === savedProgress.index;
                          const isCompleted = savedProgress.completedDays.includes(video.day);

                          return (
                            <div
                              className={`mb-2 grid ${isXcanApp ? "grid-cols-[34px_1fr_70px]" : "grid-cols-[34px_minmax(0,1fr)] sm:grid-cols-[34px_minmax(0,1fr)_auto]"} items-center gap-2 rounded-md border px-2 py-2 last:mb-0 ${
                                isCurrent
                                  ? "border-emerald-400 bg-emerald-500/15"
                                  : "border-white/10 bg-black/25"
                              }`}
                              key={`${video.day}-${video.title}`}
                            >
                              <button
                                aria-pressed={isCompleted}
                                className={`h-8 w-8 rounded-full text-xs font-black ${
                                  isCompleted ? "bg-emerald-500 text-white" : "bg-white/10 text-white/70"
                                }`}
                                type="button"
                                onClick={() => {
                                  const nextCompletedDays = toggleDay(
                                    savedProgress.completedDays,
                                    video.day,
                                  );
                                  setProgress({
                                    ...savedProgress,
                                    completedDays: nextCompletedDays,
                                    updatedAt: new Date().toISOString(),
                                  });
                                }}
                              >
                                {isCompleted ? "완" : video.day}
                              </button>
                              <button
                                className="min-w-0 text-left"
                                type="button"
                                onClick={() => startAtIndex(index, 0)}
                              >
                                <span className="block truncate text-sm font-black">{video.title}</span>
                                <span className="block truncate text-xs font-bold text-white/60">
                                  {video.chapters} · {video.day}일차
                                </span>
                              </button>
                              {isXcanApp ? (
                                <button className="whitespace-nowrap rounded-md bg-white/12 px-2 py-2 text-xs font-black text-white" type="button" onClick={() => startAtIndex(index, 0)}>시작</button>
                              ) : (
                              <div className="col-start-2 flex min-w-0 items-center justify-end gap-2 sm:col-start-auto" data-watch-status={watchedDays.has(video.day) ? "complete" : "incomplete"}>
                              <span className={`whitespace-nowrap text-xs font-bold ${watchedDays.has(video.day) ? "text-sky-300" : "text-white/60"}`}>
                                {watchedDays.has(video.day) ? "시청 완료" : "시청 미완료"}
                              </span>
                              <button
                                className="min-h-10 min-w-14 whitespace-nowrap rounded-md bg-white/12 px-2 py-2 text-xs font-black text-white"
                                type="button"
                                onClick={() => startAtIndex(index, 0)}
                              >
                                시작
                              </button>
                              </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
