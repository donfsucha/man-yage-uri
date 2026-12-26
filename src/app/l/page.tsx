"use client";

import { useEffect, useRef, useState } from "react";
import { requestVideoFullscreen } from "@/lib/xcan/fullscreen";
import { useScreenWakeLock } from "@/lib/xcan/use-screen-wake-lock";

// CGN Living Life for 2026-12-27 (KST).
const youtubeVideoId = "pM_Js8B_nNk";
const iframeApiUrl = "https://www.youtube.com/iframe_api";
const iframeReadyTimeoutMs = 12_000;
const iframeRetryDelayMs = 1_000;
const maxIframeAttempts = 2;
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

export default function LivingLifeWebStartPage() {
  const playerRef = useRef<YouTubePlayer | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const retryIframeRef = useRef<(() => void) | null>(null);
  const [canRetryIframe, setCanRetryIframe] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackMessage, setPlaybackMessage] = useState("영상을 준비하고 있습니다.");
  const [isXcanApp, setIsXcanApp] = useState(false);

  useScreenWakeLock(isReady);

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
    let disposed = false;
    let generation = 0;
    let attempts = 0;
    let readyTimer: number | undefined;
    let retryTimer: number | undefined;
    let script: HTMLScriptElement | null = null;
    let ownsScript = false;
    let scriptError: (() => void) | undefined;
    let apiReady: (() => void) | undefined;

    const clearWaits = () => {
      window.clearTimeout(readyTimer);
      window.clearTimeout(retryTimer);
      readyTimer = retryTimer = undefined;
      if (script && scriptError) script.removeEventListener("error", scriptError);
      scriptError = undefined;
    };
    const disposePlayer = () => {
      playerRef.current?.destroy?.();
      playerRef.current = null;
    };
    const fail = (run: number, reason: "load" | "timeout") => {
      if (disposed || run !== generation) return;
      // Cancel callbacks from the failed constructor/script and consume a retry only once.
      generation++;
      clearWaits();
      disposePlayer();
      if (script && !window.YT?.Player) script.remove();
      script = null;
      ownsScript = false;
      setIsReady(false);
      setIsPlaying(false);
      if (attempts < maxIframeAttempts) {
        setPlaybackMessage("영상 연결을 다시 시도하고 있습니다.");
        retryTimer = window.setTimeout(beginAttempt, iframeRetryDelayMs);
      } else {
        setCanRetryIframe(true);
        setPlaybackMessage(reason === "load"
          ? "영상을 불러오지 못했습니다. 다시 연결을 눌러 주세요."
          : "영상 연결 응답이 없습니다. 다시 연결을 눌러 주세요.");
      }
    };

    function beginAttempt() {
      if (disposed) return;
      clearWaits();
      const run = ++generation;
      attempts++;
      let initialized = false;
      let ready = false;
      setCanRetryIframe(false);
      setIsReady(false);
      setPlaybackMessage("영상을 준비하고 있습니다.");
      const current = () => !disposed && run === generation;

      apiReady = () => {
        if (!current() || initialized || !window.YT?.Player) return;
        initialized = true;
        const events = {
          onReady: (event: { target: YouTubePlayer }) => {
            if (!current() || ready) return;
            ready = true;
            clearWaits();
            playerRef.current = event.target;
            setIsReady(true);
            setPlaybackMessage("재생 버튼을 눌러 주세요.");
            applyYoutubePlaybackRate(event.target);
            disableYoutubeCaptions(event.target);
            try {
              event.target.playVideo?.();
            } catch {
              setPlaybackMessage("재생 버튼을 다시 누르거나 영상 안의 재생 버튼을 눌러 주세요.");
            }
          },
          onStateChange: (event: { data: number; target: YouTubePlayer }) => {
            if (!current()) return;
            if (event.data === window.YT?.PlayerState.PLAYING) {
              if (window.AndroidBot) requestVideoFullscreen();
              applyYoutubePlaybackRate(event.target);
              disableYoutubeCaptions(event.target);
              setIsPlaying(true);
              setPlaybackMessage("");
            } else if ([-1, 0, 2, 5].includes(event.data)) {
              setIsPlaying(false);
              setPlaybackMessage("재생 버튼을 눌러 주세요.");
            }
          },
          onAutoplayBlocked: () => {
            if (!current()) return;
            setIsPlaying(false);
            setPlaybackMessage("재생 버튼을 다시 누르거나 영상 안의 재생 버튼을 눌러 주세요.");
          },
          onError: () => {
            if (!current()) return;
            setIsPlaying(false);
            setPlaybackMessage("영상을 재생하지 못했습니다. 새로고침 후 다시 눌러 주세요.");
          },
        };
        try {
          // YT.Player replaces its mount node; destroy() can remove that iframe.
          // Restore the placeholder before retrying a failed player initialization.
          if (!document.getElementById("youtube-player") && playerContainerRef.current) {
            const placeholder = document.createElement("div");
            placeholder.id = "youtube-player";
            placeholder.className = "absolute inset-0 h-full w-full";
            playerContainerRef.current.appendChild(placeholder);
          }
          playerRef.current = new window.YT!.Player("youtube-player", {
            videoId: youtubeVideoId,
            width: "100%",
            height: "100%",
            playerVars: {
              autoplay: 1,
              controls: 1,
              playsinline: 0,
              rel: 0,
              origin: "https://ifwe.cnanfc.com",
              cc_load_policy: 0,
              iv_load_policy: 3,
            },
            events,
          });
        } catch {
          fail(run, "load");
        }
      };

      // A loaded script is not enough: the dependent widget, API callback and player
      // must reach onReady. Bound the entire initialization, including a silent hang.
      window.onYouTubeIframeAPIReady = apiReady;
      readyTimer = window.setTimeout(() => fail(run, "timeout"), iframeReadyTimeoutMs);
      if (window.YT?.Player) {
        apiReady();
        return;
      }

      script = document.querySelector<HTMLScriptElement>(`script[src="${iframeApiUrl}"]`);
      ownsScript = !script;
      if (!script) {
        script = document.createElement("script");
        script.src = iframeApiUrl;
      }
      scriptError = () => fail(run, "load");
      script.addEventListener("error", scriptError);
      if (ownsScript) document.body.appendChild(script);
    }

    retryIframeRef.current = () => {
      if (disposed || attempts < maxIframeAttempts) return;
      attempts = 0;
      beginAttempt();
    };
    beginAttempt();

    return () => {
      disposed = true;
      generation++;
      clearWaits();
      disposePlayer();
      if (ownsScript && script && !window.YT?.Player) script.remove();
      if (window.onYouTubeIframeAPIReady === apiReady) window.onYouTubeIframeAPIReady = undefined;
      retryIframeRef.current = null;
    };
  }, []);

  const startVideo = () => {
    if (canRetryIframe) {
      retryIframeRef.current?.();
      return;
    }
    if (!isReady || !playerRef.current) {
      setPlaybackMessage("영상을 준비하고 있습니다. 잠시 후 다시 눌러 주세요.");
      return;
    }
    try {
      applyYoutubePlaybackRate(playerRef.current);
      playerRef.current.playVideo?.();
      requestVideoFullscreen();
      setPlaybackMessage("재생을 요청했습니다. 시작되지 않으면 영상 안의 재생 버튼을 눌러 주세요.");
    } catch {
      setPlaybackMessage("영상을 재생하지 못했습니다. 새로고침 후 다시 눌러 주세요.");
    }
  };

  return (
    <main className="h-dvh w-screen overflow-hidden bg-black text-white">
      <section
        id="youtube-shell"
        className="relative h-dvh w-screen overflow-hidden bg-black"
      >
        <div ref={playerContainerRef} className="absolute inset-0 h-full w-full [&>iframe]:absolute [&>iframe]:inset-0 [&>iframe]:h-full [&>iframe]:w-full">
          <div id="youtube-player" className="absolute inset-0 h-full w-full" />
        </div>
        {!isPlaying && (
          <div className="pointer-events-none absolute left-3 top-20 z-20 flex max-w-[min(85vw,32rem)] flex-col items-start gap-2">
            <button className="pointer-events-auto min-h-11 rounded-lg bg-emerald-500 px-5 py-3 text-base font-black shadow-lg disabled:opacity-60" type="button" disabled={!isReady && !canRetryIframe} onClick={startVideo}>
              {isReady ? "▶ 생명의 삶 재생" : canRetryIframe ? "영상 다시 연결" : "영상 준비 중…"}
            </button>
            <p role="status" aria-live="polite" className="rounded-md bg-black/60 px-3 py-2 text-sm font-bold text-white">{playbackMessage}</p>
            {!isXcanApp && (
              <a className="pointer-events-auto rounded-lg bg-emerald-600/90 px-3 py-2 text-sm font-black text-white no-underline" href={playStoreUrl}>▼ Android 앱 다운로드</a>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
