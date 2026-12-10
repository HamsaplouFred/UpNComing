import { expect, test } from "bun:test";
import { shareOnXUrl } from "./share";

test("share link carries the flag counts and the project link", () => {
  const u = new URL(shareOnXUrl({ name: "Acme & Co", ticker: "$ACME", slug: "acme" }, 1, 3, 2, "https://upncoming.xyz"));
  expect(u.origin + u.pathname).toBe("https://x.com/intent/post");
  expect(u.searchParams.get("text")).toBe("Acme & Co $ACME on UpNComing: 1 red flag, 3 green, 2 unknown. Every fact with its source.");
  expect(u.searchParams.get("url")).toBe("https://upncoming.xyz/p/acme?utm_source=x&utm_medium=social&utm_campaign=project_share");
});
