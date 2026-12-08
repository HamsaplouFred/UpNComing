import { expect, test } from "bun:test";
import { bagSeries } from "./profit";

test("values today's amounts at each day's last price, starting once every priced token has one", () => {
  const amounts = new Map([["A", 10], ["B", 2], ["C", 5]]); // C never has a price
  const rows = [
    { mint: "A", at: "2026-12-04T09:00:00.000Z", price: 1 },
    { mint: "A", at: "2026-12-05T09:00:00.000Z", price: 2 },
    { mint: "A", at: "2026-12-05T20:00:00.000Z", price: 3 }, // last of the day wins
    { mint: "B", at: "2026-12-05T10:00:00.000Z", price: 5 },
    { mint: "B", at: "2026-12-06T10:00:00.000Z", price: 0 }, // no price is skipped, not zero
    { mint: "A", at: "2026-12-06T11:00:00.000Z", price: 4 },
    { mint: "Z", at: "2026-12-06T10:00:00.000Z", price: 9 }, // not held
  ];
  const s = bagSeries(rows, amounts);
  expect(s.points).toEqual([
    { date: "2026-12-05", usd: 40 },
    { date: "2026-12-06", usd: 50 },
  ]);
  expect([s.priced, s.total]).toEqual([2, 3]);
});

test("no prices gives no points", () => {
  expect(bagSeries([], new Map([["A", 1]])).points).toEqual([]);
});
