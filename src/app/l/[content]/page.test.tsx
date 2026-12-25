import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QtVideoPage from "./page";

const { cacheRead } = vi.hoisted(() => ({ cacheRead: vi.fn() }));
vi.mock("next/cache", () => ({
  unstable_cache: (_callback: unknown, key: string[]) =>
    (...args: unknown[]) => cacheRead(key[0], ...args),
}));
vi.mock("../../suwon/suwon-player", () => ({
  default: ({ videoId, title }: { videoId: string; title: string }) =>
    <div data-testid="player" data-video-id={videoId}>{title}</div>,
}));

const legacyKey = "xcan-qt-lookup-v2";
const cbsKey = "xcan-qt-cbs-main-v3";
const replay = { id: "RXC6HhUwXwI", date: "2026-12-23" };
const poisoned = { matched: { id: "0jcYouoYEh4", date: "2026-12-24" }, checkedAt: 1798156800000 };
const page = async (content: string) => render(await QtVideoPage({ params: Promise.resolve({ content }) }));

beforeEach(() => {
  cacheRead.mockReset();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-25T00:15:00Z"));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("CBS main-episode cache isolation", () => {
  it("never reuses a poisoned legacy reply when the new lookup fails", async () => {
    cacheRead.mockImplementation(async (key: string) => {
      if (key === legacyKey) return poisoned;
      throw new Error("No eligible QT source found");
    });
    await page("5");
    expect(cacheRead).toHaveBeenCalledWith(cbsKey);
    expect(cacheRead).not.toHaveBeenCalledWith(legacyKey, "5");
    expect(screen.getByTestId("player").getAttribute("data-video-id")).toBe(replay.id);
    expect(screen.getByTestId("player").textContent).toBe("새롭게하소서 · 2026년 12월 23일 다시보기");
  });

  it("rejects a cached match without the current CBS validation provenance", async () => {
    cacheRead.mockResolvedValue(poisoned);
    await page("5");
    expect(screen.getByTestId("player").getAttribute("data-video-id")).toBe(replay.id);
  });

  it("uses the result of a current-policy lookup when it is newer than the seed", async () => {
    cacheRead.mockResolvedValue({
      matched: { id: "abcdefghijk", date: "2026-12-25" },
      checkedAt: Date.now(),
      policy: "cbs-main-v3",
    });
    await page("5");
    expect(screen.getByTestId("player").getAttribute("data-video-id")).toBe("abcdefghijk");
  });

  it("retains the existing cache namespace and selection for other QT programmes", async () => {
    cacheRead.mockResolvedValue({
      matched: { id: "XIs-jx98W-w", date: "2026-12-25" },
      checkedAt: Date.now(),
    });
    await page("1");
    expect(cacheRead).toHaveBeenCalledWith(legacyKey, "1");
    expect(screen.getByTestId("player").getAttribute("data-video-id")).toBe("XIs-jx98W-w");
  });
});
