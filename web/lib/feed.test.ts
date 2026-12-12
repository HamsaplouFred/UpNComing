import { describe, expect, test } from "bun:test";
import { atom, buildEntries, feedUrl, walletForFeedKey } from "./feed";

const SITE = "https://upncoming.xyz";
const change = (id: number, prior: number, at: string) => ({
  id, slug: "seal", name: "Seal <&>", key: "market.dexscreener", category: "market", kind: "check", source_url: "https://dexscreener.com/x", fetched_at: at, prior,
});

describe("watchlist alerts feed", () => {
  test("lists changed values and new briefs, newest first; first sightings are not changes", () => {
    const e = buildEntries([change(1, 0, "2026-12-01 10:00:00"), change(2, 3, "2026-12-03 10:00:00")], [{ slug: "seal", name: "Seal", at: "2026-12-02 09:00:00" }], SITE);
    expect(e.map((x) => x.id)).toEqual(["tag:upncoming.xyz,2026:ev-2", "tag:upncoming.xyz,2026:brief-seal-2026-12-02T09:00:00.000Z"]);
    expect(e[0]!.link).toBe("https://upncoming.xyz/p/seal#ev-2");
  });

  test("the XML escapes project names", () => {
    const xml = atom(buildEntries([change(2, 1, "2026-12-03 10:00:00")], [], SITE), `${SITE}/api/watchlist/feed?key=k`, SITE);
    expect(xml).toContain("Seal &lt;&amp;&gt;");
    expect(xml).not.toContain("Seal <&>");
    expect(xml).toContain("<id>https://upncoming.xyz/api/watchlist/feed</id>");
  });

  test("a feed key opens only that wallet's feed, and a session token is not a feed key", async () => {
    const url = await feedUrl("Wallet111", new Request("https://upncoming.xyz/api/watchlist"));
    const key = new URL(url).searchParams.get("key");
    expect(await walletForFeedKey(key)).toBe("Wallet111");
    expect(await walletForFeedKey(`${key}x`)).toBeNull();
    const { seal } = await import("./auth");
    expect(await walletForFeedKey(await seal({ wallet: "Wallet111" }, 60))).toBeNull();
  });
});
