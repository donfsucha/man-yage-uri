import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SuwonPlayer from "./suwon-player";
import { requestVideoFullscreen } from "@/lib/xcan/fullscreen";

vi.mock("@/lib/xcan/fullscreen", () => ({ requestVideoFullscreen: vi.fn() }));
vi.mock("@/lib/xcan/use-screen-wake-lock", () => ({ useScreenWakeLock: vi.fn() }));

afterEach(() => {
  cleanup();
  delete window.YT;
  delete window.AndroidBot;
  vi.clearAllMocks();
});

describe("SuwonPlayer", () => {
  it("loads the selected video and requests fullscreen when playback starts", () => {
    const playVideo = vi.fn();
    const player = vi.fn(function () { return { playVideo, destroy: vi.fn() }; });
    window.YT = { Player: player, PlayerState: { PLAYING: 1, ENDED: 0 } } as unknown as typeof window.YT;
    render(<SuwonPlayer videoId="KNJ2booGUGU" />);

    expect(screen.getByText("XC-400 성경통독 거치대")).toBeTruthy();

    expect(player).toHaveBeenCalledWith("youtube-player", expect.objectContaining({ videoId: "KNJ2booGUGU" }));
    fireEvent.click(screen.getByRole("button", { name: /새벽기도회 재생/ }));
    expect(requestVideoFullscreen).toHaveBeenCalled();
    expect(playVideo).toHaveBeenCalled();
  });

  it("keeps XCAN orientation unchanged during playback", () => {
    const landscape = vi.fn();
    window.AndroidBot = { requestLandscapeFullscreen: landscape };
    const player = vi.fn(function () { return { playVideo: vi.fn(), destroy: vi.fn() }; });
    window.YT = { Player: player, PlayerState: { PLAYING: 1, ENDED: 0 } } as unknown as typeof window.YT;
    render(<SuwonPlayer videoId="KNJ2booGUGU" />);

    expect(player).toHaveBeenCalledWith("youtube-player", expect.objectContaining({ playerVars: expect.objectContaining({ playsinline: 1 }) }));
    fireEvent.click(screen.getByRole("button", { name: /새벽기도회 재생/ }));
    const calls = player.mock.calls as unknown as Array<[string, { events: { onStateChange: (event: { data: number; target: object }) => void } }]>;
    const options = calls[0][1];
    options.events.onStateChange({ data: 1, target: {} });
    expect(landscape).not.toHaveBeenCalled();
    expect(requestVideoFullscreen).not.toHaveBeenCalled();
  });
});

describe("Suwon-only provisional playback state", () => {
  it("does not mark playback until PLAYING and shows the official option on a player error", () => {
    const handle = { playVideo: vi.fn(), destroy: vi.fn() };
    const player = vi.fn(function () { return handle; });
    window.YT = { Player: player, PlayerState: { PLAYING: 1, ENDED: 0 } } as unknown as typeof window.YT;
    render(<SuwonPlayer videoId="3h-iy5pQ1d4" title="수원제일교회 새벽기도회 · 실시간" suwonAutoStatus={{ provisional: true, live: true }} />);
    fireEvent.click(screen.getByRole("button", {name:/새벽기도회 · 실시간 재생/}));
    expect(screen.getByText(/실시간 연결 확인 중/)).toBeTruthy();
    const events = (player.mock.calls as unknown as Array<[string, {events: {
      onStateChange: (event: {data: number; target: typeof handle}) => void; onError: () => void;
    }}]>)[0][1].events;
    act(() => events.onStateChange({data:1,target:handle}));
    expect(screen.queryByText(/실시간 연결 확인 중/)).toBeNull();
    act(() => events.onError());
    expect(screen.getByRole("link", {name:"공식 유튜브에서 보기"}).getAttribute("href")).toBe("https://www.youtube.com/watch?v=3h-iy5pQ1d4");
  });
});
