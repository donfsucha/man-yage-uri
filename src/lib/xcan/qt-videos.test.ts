import { describe, expect, it } from "vitest";
import { chooseDatedQtVideo, findLatestQtVideo, parseQtWatchDate, qtChannels, resolveQtPlayback, qtVideoTitle, verifiedQtReplay } from "./qt-videos";

const now = new Date("2026-11-14T02:00:00Z");
function page(items: { id: string; title: string; detail?: string }[]) {
  const data = { items: items.map(({ id, title, detail = "1시간 전" }) => ({ lockupViewModel: {
    contentId: id, metadata: { lockupMetadataViewModel: { title: { content: title }, metadata: { text: detail } } },
  } })) };
  return `<script>var ytInitialData = ${JSON.stringify(data)};</script>`;
}
const v = (id: string, title: string, detail?: string) => ({ id, title, detail });

describe("findLatestQtVideo", () => {
  it("selects the most recent eligible date instead of tomorrow's pre-published QT", () => {
    const html = page([v("aaaaaaaaaaa", "「2026년 11월 15일 | 매일성경」"), v("bbbbbbbbbbb", "「2026년 11월 14일 | 매일성경」"), v("ccccccccccc", "「2026년 11월 13일 | 매일성경」")]);
    expect(findLatestQtVideo(html, qtChannels["1"], now)?.id).toBe("bbbbbbbbbbb");
    expect(findLatestQtVideo(page([v("aaaaaaaaaaa", "2026년 11월 13일 오늘의양식"), v("bbbbbbbbbbb", "2026년 11월 14일 오늘의양식")]), qtChannels["2"], now)?.id).toBe("bbbbbbbbbbb");
  });

  it("handles decomposed Korean titles and excludes shorts and unrelated videos", () => {
    const html = page([v("aaaaaaaaaaa", "날마다 기막힌 새벽 shorts #1"), v("bbbbbbbbbbb", "다른 강의"), v("ccccccccccc", "[날마다 기막힌 새벽 #2320] 묵상".normalize("NFD"))]);
    expect(findLatestQtVideo(html, qtChannels["3"], now)?.id).toBe("ccccccccccc");
  });

  it("matches month and day in the church series and excludes future dates", () => {
    const html = page([v("aaaaaaaaaaa", "[11월 15일] 매일의 묵상"), v("bbbbbbbbbbb", "[11월 14일] 매일의 묵상")]);
    expect(findLatestQtVideo(html, qtChannels["4"], now)?.id).toBe("bbbbbbbbbbb");
    expect(findLatestQtVideo(page([v("aaaaaaaaaaa", "[12월 31일] 매일의 묵상")]), qtChannels["4"], new Date("2027-01-01T02:00:00Z"))?.id).toBe("aaaaaaaaaaa");
  });

  it("skips members-only, scheduled, and unrelated items", () => {
    const html = page([v("aaaaaaaaaaa", "새롭게 하소서", "회원 전용"), v("bbbbbbbbbbb", "새롭게하소서", "예정"), v("ccccccccccc", "다른 영상"), v("ddddddddddd", "간증 이야기 | 새롭게하소서")]);
    expect(findLatestQtVideo(html, qtChannels["5"], now)?.id).toBe("ddddddddddd");
    expect(findLatestQtVideo("not a youtube page", qtChannels["5"], now)).toBeNull();
  });
});

describe("dated QT fallback", () => {
  const date = new Date("2026-11-22T00:00:00Z");
  it("keeps isolated verified replay for each series on source failure", () => {
    const ids = ["dN9P84jUjUo", "5woXUBKA3Po", "VpxYCqI8Ji0", "CJLl-kCTXIY", "UXTLRJDwPjs"];
    for (const [index, id] of ids.entries()) {
      const key = String(index + 1);
      expect(chooseDatedQtVideo(key, null, null, date)?.id).toBe(id);
    }
    expect(chooseDatedQtVideo("suwon", null, null, date)).toBeNull();
    expect(chooseDatedQtVideo("1", null, null, now)).toBeNull();
    expect(qtVideoTitle("1", verifiedQtReplay("1", date)!, date, true)).toContain("다시보기");
    expect(qtVideoTitle("3", verifiedQtReplay("3", date)!, date)).toContain("2026년 11월 21일 다시보기");
  });
  it("does not let an old result displace a known more recent episode", () => {
    const old = { id: "aaaaaaaaaaa", title: "2026년 11월 20일 매일성경", details: "2 days ago" };
    expect(chooseDatedQtVideo("1", old, null, date)?.id).toBe("dN9P84jUjUo");
  });
  it("prefers newer valid candidates but never tomorrow's dated publication", () => {
    const date = new Date("2026-11-23T00:00:00Z");
    const video = { id: "aaaaaaaaaaa", title: "2026년 11월 23일 매일성경", details: "1 day ago" };
    const future = { ...video, title: "2026년 11월 24일 매일성경" };
    expect(chooseDatedQtVideo("1", video, null, date)?.id).toBe(video.id);
    expect(chooseDatedQtVideo("1", future, null, date)?.id).toBe("RsYafE7AelU");
    expect(chooseDatedQtVideo("5", video, "2026-11-23", date)?.id).toBe(video.id);
  });
  it("does not accept an unrelated or non-embeddable watch page", () => {
    const page = (channelId: string, playableInEmbed = true) => `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: {status: "OK", playableInEmbed}, videoDetails: {videoId: "UXTLRJDwPjs", channelId, title: "새롭게 하소서", lengthSeconds: "704"},
      microformat: {playerMicroformatRenderer: {publishDate: "2026-11-19T23:49:40-07:00"}},
    })};</script>`;
    expect(parseQtWatchDate(page("UCqCqf21juyyL_8peGs2CWGg"), "5", "UXTLRJDwPjs")).toBe("2026-11-20");
    expect(parseQtWatchDate(page("UCqCqf21juyyL_8peGs2CWGg", false), "5", "UXTLRJDwPjs")).toBeNull();
    expect(parseQtWatchDate(page("wrong"), "5", "UXTLRJDwPjs")).toBeNull();
  });
});

describe("QT listing and RSS candidates require verified watch content", () => {
  const time = new Date("2026-11-22T22:01:00Z");
  const ytWatch = (id: string, channelId: string, title: string, published: string, lengthSeconds = "673") => `<script>window['ytInitialPlayerResponse'] = ${JSON.stringify({
    playabilityStatus: { status: "OK", playableInEmbed: true },
    videoDetails: { videoId: id, channelId, title, lengthSeconds, shortDescription: '{말씀} "인용"' },
    microformat: { playerMicroformatRenderer: { publishDate: published } },
  })}; var following = true;</script>`;
  const rss = (id: string, title: string) => `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title></entry>`;

  it("verifies RSS when listing is unavailable and preserves a prepublished editorial date", async () => {
    const id = "RsYafE7AelU";
    const title = "2026년 11월 23일 매일성경";
    const found = await resolveQtPlayback("1", "", rss(id, title), time, async () =>
      ytWatch(id, "UCroCQn7T3UZsE8N5oyaIP1w", title, "2026-11-21T15:00:28Z"));
    expect(found).toEqual({ id, date: "2026-11-23" });
  });
  it("does not stop at an invalid highest-ranked result; rejects future, wrong channel and no duration", async () => {
    const list = page([v("aaaaaaaaaaa", "2026년 11월 24일 매일성경"), v("bbbbbbbbbbb", "2026년 11월 23일 매일성경"),
      v("ccccccccccc", "2026년 11월 23일 매일성경"), v("RsYafE7AelU", "2026년 11월 23일 매일성경")]).replace(";</script>", "; var following = true;</script>");
    const calls: string[] = [];
    const found = await resolveQtPlayback("1", list, rss("RsYafE7AelU", "2026년 11월 23일 매일성경"), time, async (url) => {
      const id = url.slice(-11);
      calls.push(id);
      return ytWatch(id, id === "bbbbbbbbbbb" ? "wrong" : "UCroCQn7T3UZsE8N5oyaIP1w", "2026년 11월 23일 매일성경", "2026-11-21T15:00:28Z", id === "ccccccccccc" ? "0" : "673");
    });
    expect(found?.id).toBe("RsYafE7AelU");
    expect(calls).toEqual(["bbbbbbbbbbb", "ccccccccccc", "RsYafE7AelU"]);
  });
  it("uses latest verified Korean publish date on undated series and does not leak IDs across series", async () => {
    const id = "VEuB3QNUjuM";
    const title = "[날마다 기막힌 새벽 #2327]".normalize("NFD");
    const found = await resolveQtPlayback("3", "", rss(id, title), time, async () => ytWatch(id, "UCARPvkMDoPEECp3hMU1eXwQ", title, "2026-11-22T21:00:19Z", "1118"));
    expect(found).toEqual({ id, date: "2026-11-23" });
    expect(await resolveQtPlayback("4", "", rss(id, title), time, async () => "")).toBeNull();
  });
});

describe("새롭게하소서 · episodes and Shorts without a title label", () => {
  const now = new Date("2026-12-24T23:10:00Z");
  const short = "K0KyMgO2YCQ";
  const episode = "RXC6HhUwXwI";
  const title = "간증 | 새롭게하소서";
  const entry = (id: string, path: string) =>
    `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/${path}"/></entry>`;
  const watch = (id: string, fields: { canonicalUrl?: string; isShortsEligible?: boolean } = {}) => {
    const publishDate = id === short ? "2026-12-23T15:00:03-08:00" : "2026-12-22T15:00:35-08:00";
    return `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: "OK", playableInEmbed: true },
      videoDetails: { videoId: id, channelId: "UCqCqf21juyyL_8peGs2CWGg", title, lengthSeconds: id === short ? "67" : "7082" },
      microformat: { playerMicroformatRenderer: { publishDate, ...fields } },
    })};</script>`;
  };

  it("prefers the listed episode when a newer unlabelled Short appears in RSS", async () => {
    const feed = entry(short, "shorts/" + short) + entry(episode, "watch?v=" + episode);
    const found = await resolveQtPlayback("5", page([v(episode, title)]), feed, now, async url => {
      const id = url.slice(-11);
      return watch(id, { canonicalUrl: "https://www.youtube.com/" + (id === short ? "shorts/" : "watch?v=") + id, isShortsEligible: id === short });
    });
    expect(found).toEqual({ id: episode, date: "2026-12-23" });
  });

  it("filters feed Shorts before the three-candidate limit without fetching them", async () => {
    const feed = [short, "0jcYouoYEh4", "1gv7noyZhFI"].map(id => entry(id, "shorts/" + id)).join("") + entry(episode, "watch?v=" + episode);
    const calls: string[] = [];
    const found = await resolveQtPlayback("5", "", feed, now, async url => {
      calls.push(url.slice(-11));
      return watch(url.slice(-11));
    });
    expect(calls).toEqual([episode]);
    expect(found?.id).toBe(episode);
  });

  it("rejects a Shorts canonical URL even without an eligibility flag", () => {
    expect(parseQtWatchDate(watch(short, { canonicalUrl: "https://www.youtube.com/shorts/" + short }), "5", short)).toBeNull();
  });

  it("rejects a Shorts flag if the canonical URL is missing", () => {
    expect(parseQtWatchDate(watch(short, { isShortsEligible: true }), "5", short)).toBeNull();
  });

  it("rejects short CBS main-series candidates even if watch metadata resembles a regular upload", () => {
    const id = "0jcYouoYEh4";
    const candidate = watch(short).replaceAll(short, id).replace('"lengthSeconds":"67"', '"lengthSeconds":"81"');
    expect(parseQtWatchDate(candidate, "5", id)).toBeNull();
    expect(parseQtWatchDate(watch(short, {
      isShortsEligible: false, canonicalUrl: "https://www.youtube.com/watch?v=" + short
    }), "5", short)).toBeNull();
    expect(parseQtWatchDate(watch(short, {
      isShortsEligible: true, canonicalUrl: "https://www.youtube.com/watch?v=" + short
    }), "5", short)).toBeNull();
    // A normal-format teaser may exceed the platform Shorts limit but still not be a full episode.
    expect(parseQtWatchDate(watch(short).replace('"lengthSeconds":"67"', '"lengthSeconds":"359"'), "5", short)).toBeNull();
    expect(parseQtWatchDate(watch(episode), "5", episode)).toBe("2026-12-23");
  });

  it("never reintroduces official feed Shorts via the independent listing candidate path", async () => {
    const shorts = ["0jcYouoYEh4", "1gv7noyZhFI", short];
    const feed = shorts.map(id => entry(id, "shorts/" + id)).join("") + entry(episode, "watch?v=" + episode);
    const list = page([...shorts.map(id => v(id, title)), v(episode, title)]);
    const calls: string[] = [];
    const found = await resolveQtPlayback("5", list, feed, now, async url => {
      const id = url.slice(-11);
      calls.push(id);
      if (id === episode) return watch(id);
      // Degraded metadata: a known Short now resembles a full watch upload.
      return watch(short).replaceAll(short, id).replace('"lengthSeconds":"67"', '"lengthSeconds":"7082"');
    });
    expect(calls).toEqual([episode]);
    expect(found).toEqual({ id: episode, date: "2026-12-23" });
  });

  it("does not apply the CBS-specific minimum to a different daily series", () => {
    const id = "XIs-jx98W-w";
    const daily = watch(short).replaceAll(short, id).replace("UCqCqf21juyyL_8peGs2CWGg", "UCroCQn7T3UZsE8N5oyaIP1w")
      .replace(title, "2026년 12월 25일 매일성경").replace('"lengthSeconds":"67"', '"lengthSeconds":"81"');
    expect(parseQtWatchDate(daily, "1", id)).toBe("2026-12-24");
  });

  it("excludes CBS follow-up and sign-language editions before ranking", async () => {
    const after = "T8gSOWmp0e8";
    const signed = "wWYxLFhPo64";
    const followUp = "[새롭게 그 후] 성경 바람잡이 | 새롭게하소서";
    const sign = "안미향 사모 | 김현숙 수어통역사 | 새롭게하소서";
    const html = page([v(after, followUp), v(signed, sign), v(episode, title)]);
    const feed = entry(after, "watch?v=" + after).replace(title, followUp) +
      entry(signed, "watch?v=" + signed).replace(title, sign) + entry(episode, "watch?v=" + episode);
    const calls: string[] = [];
    const chosen = await resolveQtPlayback("5", html, feed, now, async url => {
      calls.push(url.slice(-11));
      return watch(url.slice(-11));
    });
    expect(calls).toEqual([episode]);
    expect(chosen?.id).toBe(episode);
    expect(parseQtWatchDate(watch(after).replace(title, followUp), "5", after)).toBeNull();
    expect(parseQtWatchDate(watch(signed).replace(title, sign), "5", signed)).toBeNull();
  });

  it("uses the verified full episode if both sources are unavailable", () => {
    expect(verifiedQtReplay("5", now)).toEqual({ id: episode, date: "2026-12-23" });
    expect(verifiedQtReplay("5", new Date("2026-12-21T23:10:00Z"))?.id).toBe("cF-7AJXcZ7s");
  });
});
