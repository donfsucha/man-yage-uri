import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LivingLifeWebStartPage from "./page";
import { requestVideoFullscreen } from "@/lib/xcan/fullscreen";
vi.mock("@/lib/xcan/fullscreen", () => ({ requestVideoFullscreen: vi.fn() }));
vi.mock("@/lib/xcan/use-screen-wake-lock", () => ({ useScreenWakeLock: vi.fn() }));
const player = { playVideo: vi.fn(), loadVideoById: vi.fn(), getCurrentTime: () => 0, getPlayerState: () => -1, setPlaybackRate: vi.fn(), setOption: vi.fn(), unloadModule: vi.fn(), destroy: vi.fn() };
type Events = { onReady: (event: { target: typeof player }) => void; onStateChange: (event: { data: number; target: typeof player }) => void; onAutoplayBlocked: () => void; onError: () => void };
let events: Events;
const playerCreated = vi.fn();
function installFakePlayer() {
  function FakePlayer(id: string, options: { events: Events }) {
    playerCreated(id);
    events = options.events;
    return player;
  }
  Object.defineProperty(window, "YT", { configurable: true, value: { Player: FakePlayer, PlayerState: { ENDED: 0, PLAYING: 1 } } });
}
beforeEach(installFakePlayer);
afterEach(() => {
  cleanup();
  document.querySelectorAll('script[src="https://www.youtube.com/iframe_api"]').forEach(tag => tag.remove());
  Reflect.deleteProperty(window, "YT");
  Reflect.deleteProperty(window, "AndroidBot");
  vi.useRealTimers();
  vi.clearAllMocks();
});
const ready = () => act(() => events.onReady({ target: player }));

describe("Living Life mobile playback", () => {
  it("waits for the player and keeps video controls free of a site button overlay", () => {
    const { container } = render(<LivingLifeWebStartPage />);
    const loadingButton = screen.getByRole("button", { name: "영상 준비 중…" });
    expect(loadingButton.hasAttribute("disabled")).toBe(true);
    fireEvent.click(loadingButton);
    expect(requestVideoFullscreen).not.toHaveBeenCalled();
    expect(container.querySelector("#youtube-player button")).toBeNull();
    expect(screen.queryByRole("link", { name: "시간표 설정" })).toBeNull();
    expect(screen.queryByRole("link", { name: "YouTube에서 보기" })).toBeNull();
  });
  it("keeps retry available until actual PLAYING, and restores it on pause", () => {
    render(<LivingLifeWebStartPage />);
    ready();
    fireEvent.click(screen.getByRole("button", { name: "▶ 생명의 삶 재생" }));
    expect(requestVideoFullscreen).toHaveBeenCalledTimes(1);
    expect(player.playVideo.mock.invocationCallOrder.at(-1)).toBeLessThan(vi.mocked(requestVideoFullscreen).mock.invocationCallOrder[0]);
    expect(screen.getByRole("button", { name: "▶ 생명의 삶 재생" })).toBeTruthy();
    act(() => events.onStateChange({ data: 1, target: player }));
    expect(screen.queryByRole("button", { name: "▶ 생명의 삶 재생" })).toBeNull();
    act(() => events.onStateChange({ data: 2, target: player }));
    expect(screen.getByRole("button", { name: "▶ 생명의 삶 재생" })).toBeTruthy();
  });
  it("keeps retry available after autoplay is blocked or errors", () => {
    render(<LivingLifeWebStartPage />);
    ready();
    act(() => events.onAutoplayBlocked());
    expect(screen.getByRole("button", { name: "▶ 생명의 삶 재생" }).hasAttribute("disabled")).toBe(false);
    act(() => events.onError());
    expect(screen.getByRole("status").textContent).toContain("재생하지 못했습니다");
    expect(screen.queryByRole("link", { name: "YouTube에서 보기" })).toBeNull();
  });
});

describe("Living Life iframe API initialization recovery (mocked, no media)", () => {
  const scripts = () => document.querySelectorAll<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]');
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const absent = () => {
    Reflect.deleteProperty(window, "YT");
    vi.useFakeTimers();
  };

  it("retries once after script error, then exposes an enabled manual reconnect", () => {
    absent();
    render(<LivingLifeWebStartPage />);
    const first = scripts()[0];
    expect(first).toBeTruthy();
    fireEvent.error(first);
    expect(scripts()).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toContain("다시 시도");
    advance(1000);
    const second = scripts()[0];
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    fireEvent.error(second);
    expect(scripts()).toHaveLength(0);
    const retry = screen.getByRole("button", { name: "영상 다시 연결" });
    expect(retry.hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("불러오지 못했습니다");
    advance(30000);
    expect(scripts()).toHaveLength(0);
    fireEvent.click(retry);
    expect(scripts()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "영상 준비 중…" }).hasAttribute("disabled")).toBe(true);
  });

  it("bounds a silent loader or widget hang and allows manual reconnect", () => {
    absent();
    render(<LivingLifeWebStartPage />);
    const first = scripts()[0];
    advance(12000);
    expect(scripts()).toHaveLength(0);
    advance(1000);
    expect(scripts()[0]).not.toBe(first);
    advance(12000);
    expect(scripts()).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toContain("연결 응답이 없습니다");
    expect(screen.getByRole("button", { name: "영상 다시 연결" }).hasAttribute("disabled")).toBe(false);
  });

  it("recovers on the second script and ignores late callbacks or duplicate initialization", () => {
    absent();
    render(<LivingLifeWebStartPage />);
    const obsolete = window.onYouTubeIframeAPIReady!;
    fireEvent.error(scripts()[0]);
    advance(1000);
    const active = window.onYouTubeIframeAPIReady!;
    installFakePlayer();
    act(() => { obsolete(); active(); active(); });
    expect(playerCreated).toHaveBeenCalledTimes(1);
    ready();
    expect(screen.getByRole("button", { name: "▶ 생명의 삶 재생" }).hasAttribute("disabled")).toBe(false);
    advance(30000);
    expect(playerCreated).toHaveBeenCalledTimes(1);
  });

  it("recreates a destroyed placeholder if the player never reports ready", () => {
    vi.useFakeTimers();
    render(<LivingLifeWebStartPage />);
    expect(playerCreated).toHaveBeenCalledTimes(1);
    const obsolete = events.onReady;
    // Simulate the iframe player removing its replaced mount when destroyed.
    player.destroy.mockImplementationOnce(() => document.getElementById("youtube-player")?.remove());
    advance(12000);
    advance(1000);
    expect(document.getElementById("youtube-player")).toBeTruthy();
    expect(playerCreated).toHaveBeenCalledTimes(2);
    act(() => obsolete({target: player}));
    expect(screen.getByRole("button", { name: "영상 준비 중…" }).hasAttribute("disabled")).toBe(true);
    ready();
    expect(screen.getByRole("button", { name: "▶ 생명의 삶 재생" }).hasAttribute("disabled")).toBe(false);
  });

  it("on unmount cancels a pending retry and ignores saved callback", () => {
    absent();
    const { unmount } = render(<LivingLifeWebStartPage />);
    const obsolete = window.onYouTubeIframeAPIReady!;
    fireEvent.error(scripts()[0]);
    unmount();
    installFakePlayer();
    act(() => obsolete());
    advance(30000);
    expect(playerCreated).not.toHaveBeenCalled();
    expect(scripts()).toHaveLength(0);
    expect(window.onYouTubeIframeAPIReady).toBeUndefined();
  });
});
