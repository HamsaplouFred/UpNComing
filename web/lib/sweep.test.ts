import { describe, expect, test } from "bun:test";
import { SystemProgram } from "@solana/web3.js";
import { FEE_WALLET, FUND, PERSONAL_WALLET, sweepSplit, sweepTx, wsolAccount } from "@/lib/sweep";

describe("fee sweep", () => {
  test("splits 60/40 with nothing lost", () => {
    expect(sweepSplit(2_500_000)).toEqual({ personal: 1_500_000, fund: 1_000_000 });
    const odd = sweepSplit(1_000_001);
    expect(odd.personal + odd.fund).toBe(1_000_001);
  });

  test("the fee wallet's wSOL account is the one Jupiter pays into", () => {
    expect(wsolAccount(FEE_WALLET).toBase58()).toBe("8g3Lvdj8jeAewxk7oijRn6xLoK4jFbGLrzpY4Xa4Ab1a");
  });

  test("the transaction only pays our two fixed wallets", () => {
    const tx = sweepTx(10_000_000, "11111111111111111111111111111111");
    const transfers = tx.instructions.filter((ix) => ix.programId.equals(SystemProgram.programId));
    expect(transfers.map((ix) => ix.keys[1]?.pubkey.toBase58())).toEqual([PERSONAL_WALLET, FUND]);
    expect(tx.feePayer?.toBase58()).toBe(FEE_WALLET);
  });
});

describe("fee wallet key", () => {
  test("refuses a key that isn't the fee wallet's", async () => {
    const { Keypair } = await import("@solana/web3.js");
    const { feeWalletKey } = await import("@/lib/sweep");
    expect(() => feeWalletKey(JSON.stringify(Array.from(Keypair.generate().secretKey)))).toThrow("not the fee wallet");
    expect(() => feeWalletKey("[1,2]")).toThrow("64-byte");
  });
});
