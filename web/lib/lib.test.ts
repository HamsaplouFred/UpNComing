import { describe, expect, test } from "bun:test";
import { bool, json, sqlitePath, toPg, ts } from "./db";
import { ago, date, isFresh, monthYear, raised, shortAddress, usd } from "./format";
import { groupPeople, personKey } from "./people";
import { isSolanaAddress, parseBalances, tokenBalances } from "./solana";

const CARS = "CARSsxWPkpQWvfyRBwfGMGvysJBHdHGfE46X5MNgmeta";
const STAR = "StargWr5r6r8gZSjmEKGZ1dmvKWkj79r2z1xqjFstar";
const acct = (mint: string, amount: string) => ({
  account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: amount } } } } },
});

describe("db helpers", () => {
  test("placeholders become $n for Postgres", () => {
    expect(toPg("SELECT * FROM t WHERE a = ? AND b = ?")).toBe("SELECT * FROM t WHERE a = $1 AND b = $2");
  });
  test("SQLite values are normalised", () => {
    expect(ts("2026-12-02 00:00:00.000000")).toBe("2026-12-02T00:00:00.000Z"); // naive = UTC
    expect(ts(null)).toBeNull();
    expect(ts(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12-01T00:00:00.000Z"); // Postgres date column
    expect(ts("2026-12-01")).toBe("2026-12-01T00:00:00.000Z"); // SQLite date column
    expect(json('{"a":1}', {})).toEqual({ a: 1 });
    expect(json({ a: 1 }, {})).toEqual({ a: 1 }); // Postgres already parsed
    expect(json("not json", [])).toEqual([]);
    expect(bool(1)).toBe(true);
    expect(bool(0)).toBe(false);
    expect(bool(null)).toBeNull(); // Unknown stays Unknown
  });
  test("sqlite URLs resolve like the Python side", () => {
    expect(sqlitePath("sqlite:////abs/receipts.db")).toBe("/abs/receipts.db");
    expect(sqlitePath("sqlite:///../receipts.db").endsWith("/receipts.db")).toBe(true);
  });
});

describe("format", () => {
  test("money, dates and time ago", () => {
    expect(usd(1096878)).toBe("$1,096,878");
    expect(usd(1096878, { compact: true })).toBe("$1.1M");
    expect(usd(null)).toBe("Unknown");
    expect(usd(0.241)).toBe("$0.24"); // small balances never read as $0
    expect(usd(0)).toBe("$0");
    expect(raised(0)).toBe("Nothing raised");
    expect(raised(0.11)).toBe("Under $1");
    expect(raised(250000)).toBe("$250K");
    expect(raised(null)).toBe("Unknown");
    expect(date("2026-07-22")).toBe("22 Jul 2026");
    const now = new Date("2026-12-02T18:00:00Z");
    expect(ago("2026-12-02T15:00:00Z", now)).toBe("3 hours ago");
    expect(ago(null, now)).toBe("never");
    expect(shortAddress(CARS)).toBe("CARS…meta");
  });
  test("monthYear is the same on server and client", () => {
    expect(monthYear("2026-09-15")).toBe("Sep 2026");
    expect(monthYear("2025-01-01T00:00:00Z")).toBe("Jan 2025");
    expect(monthYear(null)).toBeNull();
    expect(monthYear("not a date")).toBeNull();
  });
});

describe("wallet check", () => {
  test("address validation", () => {
    expect(isSolanaAddress(CARS)).toBe(true);
    expect(isSolanaAddress("0xabc")).toBe(false);
    expect(isSolanaAddress("hello world")).toBe(false);
  });

  test("balances: zero accounts dropped, same mint summed across programs", () => {
    const out = parseBalances([
      { value: [acct(CARS, "10.5"), acct(STAR, "0")] },
      { value: [acct(CARS, "1.5"), acct(STAR, "120.4")] },
    ]);
    expect(out).toEqual([
      { mint: CARS, amount: 12 },
      { mint: STAR, amount: 120.4 },
    ]);
  });

  test("a wallet holding two tracked tokens (mocked RPC)", async () => {
    const calls: string[] = [];
    const fake = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      calls.push(body.params[1].programId);
      const value = calls.length === 1 ? [acct(CARS, "250"), acct(STAR, "75")] : [];
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value } }));
    }) as typeof fetch;
    const balances = await tokenBalances("3jvjfHrmPD7pNkxJib84utDwqoP7TxDduoKgQHwTsmuT", fake);
    expect(balances.map((b) => b.mint).sort()).toEqual([CARS, STAR].sort());
    expect(calls).toHaveLength(2); // both token programs
  });

  test("RPC errors surface", async () => {
    const fake = (async () => new Response(JSON.stringify({ error: { message: "rate limited" } }))) as unknown as typeof fetch;
    await expect(tokenBalances(CARS, fake)).rejects.toThrow("rate limited");
  });
});

describe("groupChanges", () => {
  test("one layer per day, one group per project, rows kept in order", async () => {
    const { groupChanges } = await import("./changes");
    const row = (id: number, slug: string, at: string | null, changed = false) => ({
      id, slug, name: slug.toUpperCase(), ticker: null, key: "k", category: "code", kind: "check", sourceUrl: "https://x", at, changed,
    });
    const days = groupChanges([
      row(3, "a", "2026-12-03T10:00:00Z", true),
      row(2, "b", "2026-12-03T09:00:00Z"),
      row(1, "a", "2026-12-03T08:00:00Z"),
      row(0, "c", null),
    ]);
    expect(days.map((d) => d.day)).toEqual(["2026-12-03", "unknown"]);
    expect(days[0]?.count).toBe(3);
    expect(days[0]?.groups.map((g) => g.slug)).toEqual(["a", "b"]);
    expect(days[0]?.groups[0]?.rows.map((r) => r.id)).toEqual([3, 1]);
  });
});

describe("people across projects", () => {
  const row = (id: number, slug: string, links: { github?: string; xHandle?: string; linkedin?: string }) => ({
    id, name: `P${id}`, github: links.github ?? null, xHandle: links.xHandle ?? null, linkedin: links.linkedin ?? null, anonymous: null, deployers: [] as string[],
    role: "Founder", sourceUrl: "https://src", projectId: id * 10, slug, projectName: slug, status: "active", launchDate: null,
  });
  test("rows sharing any published link join into one person", () => {
    const groups = groupPeople([
      row(1, "a", { github: "Ada" }),
      row(2, "b", { github: "ada", xHandle: "ada_x" }),
      row(3, "c", { xHandle: "ADA_X" }),
      row(4, "d", { xHandle: "someone_else" }),
    ]);
    expect(groups.length).toBe(2);
    const ada = groups.find((g) => g.key === "gh-ada")!;
    expect(ada.projects.map((p) => p.slug).sort()).toEqual(["a", "b", "c"]);
    expect(ada.ids).toEqual([1, 2, 3]);
  });
  test("same name joins only across listings from the same deployer wallet", () => {
    const pull = (id: number, slug: string, deployers: string[]) => ({ ...row(id, slug, {}), name: "PullFun", deployers });
    const groups = groupPeople([pull(7, "p1", ["W1"]), pull(8, "p2", ["W1"]), pull(9, "p3", ["W2"])]);
    expect(groups.map((g) => g.projects.length).sort()).toEqual([1, 2]);
    expect(groups.find((g) => g.projects.length === 2)!.sharedDeployers).toEqual(["W1"]);
  });
  test("a person with no links is never joined to anyone", () => {
    expect(groupPeople([row(5, "e", {}), row(6, "f", {})]).length).toBe(2);
    expect(personKey({ id: 5, github: null, xHandle: null, linkedin: "https://linkedin.com/in/ada/" })).toBe("li-ada");
  });
});

test("isFresh: within the window, never for missing or future dates", () => {
  const now = "2026-12-06T00:00:00Z";
  expect(isFresh("2026-11-20", now, 30)).toBe(true);
  expect(isFresh("2026-10-01", now, 30)).toBe(false);
  expect(isFresh("2026-12-10", now, 30)).toBe(false);
  expect(isFresh(null, now, 30)).toBe(false);
});
