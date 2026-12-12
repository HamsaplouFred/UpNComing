import { describe, expect, test } from "bun:test";
import { VersionedTransaction } from "@solana/web3.js";
import { startOfDayUtc } from "./askLimit";
import { canCharge, dueWallets, renewalTx } from "./renew";
import { PERIOD_DAYS, PRICE_RAW, RENEW_PERIODS, paymentTransaction, renewalsLeft } from "./subscription";
import { FEE_WALLET } from "./sweep";

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const B = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const HOUR = 3_600_000;
const now = new Date("2026-12-12T12:00:00Z");
const paidAgo = (ms: number) => new Date(now.getTime() - PERIOD_DAYS * 86_400_000 + ms);

describe("free questions reset at midnight UTC", () => {
  test("any time of day maps to that day's midnight", () =>
    expect(startOfDayUtc(new Date("2026-12-12T23:59:59Z")).toISOString()).toBe("2026-12-12T00:00:00.000Z"));
});

describe("renewals", () => {
  test("due when cover ends within the hour, not before, not a day after", () => {
    const rows = [
      { wallet: A, at: paidAgo(30 * 60_000) }, // ends in 30 min: due
      { wallet: B, at: paidAgo(5 * HOUR) }, // ends in 5 h: not yet
    ];
    expect(dueWallets(rows, now)).toEqual([A]);
    expect(dueWallets([{ wallet: A, at: paidAgo(-25 * HOUR) }], now)).toEqual([]); // lapsed over a day ago
  });

  test("a renewal already made pushes the wallet out of the due window", () =>
    expect(dueWallets([{ wallet: A, at: paidAgo(30 * 60_000) }, { wallet: A, at: now }], now)).toEqual([]));

  test("charges only with an approval to the fee wallet and enough USDC", () => {
    expect(canCharge({ amount: PRICE_RAW, delegate: FEE_WALLET, delegated: PRICE_RAW })).toBe(true);
    expect(canCharge({ amount: PRICE_RAW, delegate: null, delegated: 0n })).toBe(false); // cancelled
    expect(canCharge({ amount: PRICE_RAW, delegate: B, delegated: PRICE_RAW * 10n })).toBe(false); // someone else's approval
    expect(canCharge({ amount: PRICE_RAW - 1n, delegate: FEE_WALLET, delegated: PRICE_RAW })).toBe(false); // too little USDC
    expect(canCharge({ amount: PRICE_RAW, delegate: FEE_WALLET, delegated: PRICE_RAW - 1n })).toBe(false); // approval used up
    expect(canCharge(null)).toBe(false);
  });

  test("renewals left counts whole weeks of approval", () =>
    expect(renewalsLeft({ amount: 0n, delegate: FEE_WALLET, delegated: PRICE_RAW * 3n + 5n })).toBe(3));

  test("the renewal is paid and signed by the fee wallet alone", () => {
    const tx = renewalTx(A, "11111111111111111111111111111111");
    expect(tx.feePayer?.toBase58()).toBe(FEE_WALLET);
    expect(tx.compileMessage().header.numRequiredSignatures).toBe(1);
  });

  test("subscribing approves RENEW_PERIODS weeks to the fee wallet", () => {
    const msg = VersionedTransaction.deserialize(paymentTransaction(A, "11111111111111111111111111111111")).message;
    const approve = msg.compiledInstructions.find((i) => i.data[0] === 13)!;
    expect(Buffer.from(approve.data).readBigUInt64LE(1)).toBe(PRICE_RAW * BigInt(RENEW_PERIODS));
    expect(msg.staticAccountKeys[approve.accountKeyIndexes[2]!]!.toBase58()).toBe(FEE_WALLET);
  });
});
