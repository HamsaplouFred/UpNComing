import { describe, expect, test } from "bun:test";
import { VersionedTransaction } from "@solana/web3.js";
import { PERIOD_DAYS, USDC_MINT, coveredUntil, isPayment, paymentTransaction, type ParsedTx } from "./subscription";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const TO = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const DAY = 86_400_000;

const tx = (o: { payer?: string; signer?: boolean; before?: string; after?: string; err?: unknown; mint?: string }): ParsedTx => ({
  blockTime: 1_800_000_000,
  meta: {
    err: o.err ?? null,
    preTokenBalances: [{ owner: TO, mint: o.mint ?? USDC_MINT, uiTokenAmount: { amount: o.before ?? "5000000" } }],
    postTokenBalances: [{ owner: TO, mint: o.mint ?? USDC_MINT, uiTokenAmount: { amount: o.after ?? "6990000" } }],
  },
  transaction: { message: { accountKeys: [{ pubkey: o.payer ?? WALLET, signer: o.signer ?? true }] } },
});

describe("subscription payments are checked on-chain", () => {
  test("a full payment from the signed-in wallet counts", () => expect(isPayment(tx({}), WALLET, TO)).toBe(true));
  test("someone else's payment doesn't", () => expect(isPayment(tx({ payer: TO }), WALLET, TO)).toBe(false));
  test("an unsigned payer doesn't", () => expect(isPayment(tx({ signer: false }), WALLET, TO)).toBe(false));
  test("short payments don't", () => expect(isPayment(tx({ after: "6989999" }), WALLET, TO)).toBe(false));
  test("failed transactions don't", () => expect(isPayment(tx({ err: { x: 1 } }), WALLET, TO)).toBe(false));
  test("other tokens don't", () => expect(isPayment(tx({ mint: "So11111111111111111111111111111111111111112" }), WALLET, TO)).toBe(false));
  test("a missing transaction doesn't", () => expect(isPayment(null, WALLET, TO)).toBe(false));

  test("the built transfer is signed by the wallet alone", () => {
    const t = VersionedTransaction.deserialize(paymentTransaction(WALLET, "11111111111111111111111111111111", TO));
    expect(t.message.header.numRequiredSignatures).toBe(1);
    expect(t.message.staticAccountKeys[0]!.toBase58()).toBe(WALLET);
  });
});

describe("cover stacks payment by payment", () => {
  const t0 = new Date("2026-12-01T00:00:00Z");
  test("no payments, no cover", () => expect(coveredUntil([])).toBeNull());
  test("one payment covers PERIOD_DAYS", () => expect(coveredUntil([t0])!.getTime()).toBe(t0.getTime() + PERIOD_DAYS * DAY));
  test("paying early adds on top", () =>
    expect(coveredUntil([new Date(t0.getTime() + DAY), t0])!.getTime()).toBe(t0.getTime() + 2 * PERIOD_DAYS * DAY));
  test("paying after a lapse starts fresh", () => {
    const late = new Date(t0.getTime() + 30 * DAY);
    expect(coveredUntil([t0, late])!.getTime()).toBe(late.getTime() + PERIOD_DAYS * DAY);
  });
});
