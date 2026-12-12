import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BibleWebStartPage from "./page";

vi.mock("@/lib/xcan/fullscreen", () => ({ requestVideoFullscreen: vi.fn() }));
vi.mock("@/lib/xcan/use-screen-wake-lock", () => ({ useScreenWakeLock: vi.fn() }));

const player = {
  playVideo: vi.fn(),
  loadVideoById: vi.fn(),
  getCurrentTime: () => 0,
  getPlayerState: () => 1,
  setPlaybackRate: vi.fn(),
  setOption: vi.fn(),
  unloadModule: vi.fn(),
  destroy: vi.fn(),
};

type Events = {
  onReady: (event: { target: typeof player }) => void;
  onStateChange: (event: { data: number; target: typeof player }) => void;
  onError: (event: { data: number; target: typeof player }) => void;
};

let events: Events;

beforeEach(() => {
  window.localStorage.clear();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  function FakePlayer(_id: string, options: { events: Events }) {
    events = options.events;
    return player;
  }
  Object.defineProperty(window, "YT", {
    configurable: true,
    value: { Player: FakePlayer, PlayerState: { ENDED: 0, PLAYING: 1 } },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "YT");
  Reflect.deleteProperty(window, "AndroidBot");
  Reflect.deleteProperty(window, "xcanAutoPlayAttempts");
  vi.useRealTimers();
  vi.clearAllMocks();
});

const ready = () => act(() => events.onReady({ target: player }));
const fail = (code: number) => act(() => events.onError({ data: code, target: player }));

describe("Korean Bible playback error recovery", () => {
  it("retries twice with backoff, then offers recovery buttons with the error code", () => {
    vi.useFakeTimers();
    render(<BibleWebStartPage />);
    ready();
    // 준비 직후 첫 영상을 한 번 불러온 것이 기준선이다.
    const baseline = player.loadVideoById.mock.calls.length;

    fail(150);
    expect(screen.getByText(/오류 150/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "다시 불러오기" })).toBeTruthy();
    expect(player.loadVideoById).toHaveBeenCalledTimes(baseline);

    act(() => vi.advanceTimersByTime(1000));
    expect(player.loadVideoById).toHaveBeenCalledTimes(baseline + 1);

    fail(150);
    act(() => vi.advanceTimersByTime(3000));
    expect(player.loadVideoById).toHaveBeenCalledTimes(baseline + 2);

    fail(150);
    act(() => vi.advanceTimersByTime(10000));
    // 두 번의 자동 재시도 뒤에는 더 밀어붙이지 않고 사용자에게 맡긴다.
    expect(player.loadVideoById).toHaveBeenCalledTimes(baseline + 2);
    expect(screen.getByRole("button", { name: "다시 불러오기" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "YouTube 앱으로 열기" })).toBeTruthy();
  });

  it("recovers automatically when playback starts again", () => {
    vi.useFakeTimers();
    render(<BibleWebStartPage />);
    ready();

    fail(5);
    act(() => vi.advanceTimersByTime(1000));
    act(() => events.onStateChange({ data: 1, target: player }));

    expect(screen.queryByText(/재생하지 못했습니다/)).toBeNull();
  });

  it("does not retry videos that cannot be played (removed or invalid)", () => {
    vi.useFakeTimers();
    render(<BibleWebStartPage />);
    ready();

    const baseline = player.loadVideoById.mock.calls.length;
    fail(100);
    act(() => vi.advanceTimersByTime(5000));

    expect(player.loadVideoById).toHaveBeenCalledTimes(baseline);
    expect(screen.getByText(/삭제되었거나 비공개/)).toBeTruthy();
  });
});
