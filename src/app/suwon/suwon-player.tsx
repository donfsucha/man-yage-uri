"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { requestVideoFullscreen } from "@/lib/xcan/fullscreen";
import { useScreenWakeLock } from "@/lib/xcan/use-screen-wake-lock";

const playStoreUrl =
  "https://play.google.com/store/apps/details?id=com.cnanfc.xcanplayer&pcampaignid=web_share";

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
            onError?: (event: { data: number; target: YouTubePlayer }) => void;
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
  }
}

function disableYoutubeCaptions(player: YouTubePlayer | null) {
  player?.setOption?.("captions", "track", {});
  player?.unloadModule?.("captions");
}

function applyYoutubePlaybackRate(player: YouTubePlayer | null, requestedRate?: number) {
  const rate = Number(
    requestedRate ?? (typeof window !== "undefined" ? window.androidSpeed : undefined) ?? 1,
  );

  if (!Number.isFinite(rate) || rate <= 0) return;
  player?.setPlaybackRate?.(rate);
}

function openWorshipFullscreen() {
  // XCAN PLAYER controls orientation itself; playback must not override the user's choice.
  if (window.AndroidBot) return;
  requestVideoFullscreen();
}

export default function SuwonPlayer({ videoId: youtubeVideoId, title = "수원제일교회 새벽기도회", suwonAutoStatus }: {
  videoId: string; title?: string; suwonAutoStatus?: { provisional: boolean; live: boolean };
}) {
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [blockedVideoId, setBlockedVideoId] = useState<string>();
  const statusEnabled = Boolean(suwonAutoStatus);
  const blocked = statusEnabled && blockedVideoId === youtubeVideoId;
  const displayTitle = suwonAutoStatus?.provisional && !isPlaying
    ? `수원제일교회 새벽기도회 · ${suwonAutoStatus.live ? "실시간 연결 확인 중" : "다시보기 연결 확인 중"}` : title;
  const [showChrome, setShowChrome] = useState(true);
  const [isXcanApp, setIsXcanApp] = useState(false);
  const chromeTimerRef = useRef<number | null>(null);

  useScreenWakeLock(isReady);

  const revealChrome = useCallback(() => {
    setShowChrome(true);
    if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    if (isPlaying && isXcanApp) {
      chromeTimerRef.current = window.setTimeout(() => setShowChrome(false), 3200);
    }
  }, [isPlaying, isXcanApp]);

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
    if (!isXcanApp) return undefined;

    const timer = window.setTimeout(revealChrome, 0);
    return () => {
      window.clearTimeout(timer);
      if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    };
  }, [isPlaying, isXcanApp, revealChrome]);

  useEffect(() => {
    window.onYouTubeIframeAPIReady = () => {
      playerRef.current = new window.YT!.Player("youtube-player", {
        videoId: youtubeVideoId,
        width: "100%",
        height: "100%",
        playerVars: {
          autoplay: 1,
          controls: 1,
          playsinline: 1,
          rel: 0,
          origin: "https://ifwe.cnanfc.com",
          cc_load_policy: 0,
          iv_load_policy: 3,
        },
        events: {
          onReady: (event) => {
            playerRef.current = event.target;
            applyYoutubePlaybackRate(event.target);
            disableYoutubeCaptions(event.target);
            event.target.playVideo?.();
            setIsReady(true);
          },
          onStateChange: (event) => {
            if (event.data === window.YT?.PlayerState.PLAYING) {
              openWorshipFullscreen();
              applyYoutubePlaybackRate(event.target);
              disableYoutubeCaptions(event.target);
              setBlockedVideoId(undefined);
              setIsPlaying(true);
            }
          },
          ...(statusEnabled ? {
            onError: () => { setBlockedVideoId(youtubeVideoId); setIsPlaying(false); },
            onAutoplayBlocked: () => setIsPlaying(false),
          } : {}),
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

    return () => {
      playerRef.current?.destroy?.();
      window.onYouTubeIframeAPIReady = undefined;
    };
  }, [youtubeVideoId, statusEnabled]);

  const shouldHideChrome = isXcanApp && isPlaying && !showChrome;

  const startVideo = () => {
    openWorshipFullscreen();
    applyYoutubePlaybackRate(playerRef.current);
    playerRef.current?.playVideo?.();
    if (!statusEnabled) setIsPlaying(true);
  };

  return (
    <main className="min-h-screen bg-black text-white">
      <section
        className="relative mx-auto flex min-h-screen w-full max-w-none flex-col overflow-hidden"
        onClick={revealChrome}
      >
        <div
          className={`pointer-events-none absolute left-3 top-3 z-10 rounded-md bg-black/55 px-3 py-2 backdrop-blur transition-opacity duration-300 ${
            shouldHideChrome ? "opacity-0" : "opacity-100"
          }`}
        >
          <p className="text-[11px] font-extrabold text-emerald-300 sm:text-xs">
            {"XC-400 \uC131\uACBD\uD1B5\uB3C5 \uAC70\uCE58\uB300"}
          </p>
          <h1 className="mt-0.5 text-base font-black leading-tight tracking-normal sm:text-lg">
            {displayTitle}
          </h1>
        </div>

        <div className="flex min-h-screen w-full items-start justify-center bg-black">
          <div className="w-full bg-black">
            <div id="youtube-shell" className={`relative w-full ${isXcanApp ? "h-dvh" : "aspect-video"}`}>
              <div id="youtube-player" className="absolute inset-0 h-full w-full" />
              {blocked ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/75 p-6 text-center">
                  <p>유튜브에서 이 영상의 재생을 허용하지 않았거나 연결에 실패했습니다.</p>
                  <a className="underline" href={`https://www.youtube.com/watch?v=${youtubeVideoId}`}>공식 유튜브에서 보기</a>
                </div>
              ) : (!isReady || !isPlaying) && (
                <button
                  className="absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-3 bg-black/55 px-6 text-center"
                  type="button"
                  onClick={startVideo}
                >
                  <span className="rounded-full bg-emerald-500 px-6 py-4 text-xl font-black shadow-xl shadow-black/40">
                    {`▶ ${title === "수원제일교회 새벽기도회" ? "새벽기도회" : title} 재생`}
                  </span>
                  <span className="text-sm font-bold text-white/80">
                    {"\uB204\uB974\uBA74 \uC804\uCCB4\uD654\uBA74\uC73C\uB85C \uC2E4\uD589\uB429\uB2C8\uB2E4."}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div
          className={`fixed right-3 top-1/2 z-20 w-[126px] -translate-y-1/2 transition-opacity duration-300 sm:right-5 sm:w-[150px] ${
            shouldHideChrome || isXcanApp ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
        >
          <a
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-3 text-center text-sm font-black text-white shadow-xl shadow-black/50 no-underline"
            href={playStoreUrl}
          >
            <span aria-hidden="true">{"\u25BC"}</span>
            {"\uC571 \uB2E4\uC6B4\uB85C\uB4DC"}
          </a>
        </div>
      </section>
    </main>
  );
}
