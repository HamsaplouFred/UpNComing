import { describe, expect, test } from "bun:test";
import { seal, siwsMessage, unseal, verifySignature } from "./auth";
import { base58Decode, fromB64Url, fromBase64, toB64Url, toBase64 } from "./bytes";
import { parsePairs } from "./holdings";
import { VersionedTransaction } from "@solana/web3.js";
import { FEE_WALLET, FUND_WALLET, feeSplit } from "./fees";
import { assemble, execute, order, paysOurFees } from "./jupiter";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = "";
  for (; n > 0n; n /= 58n) s = B58[Number(n % 58n)] + s;
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
}

describe("bytes", () => {
  test("base58 decodes Solana addresses to 32 bytes", () => {
    expect(base58Decode("11111111111111111111111111111111")).toEqual(new Uint8Array(32));
    expect(base58Decode("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v").length).toBe(32);
    expect(() => base58Decode("0OIl")).toThrow();
  });
  test("base64 round trips", () => {
    const b = Uint8Array.from([0, 250, 251, 255, 1]);
    expect(fromBase64(toBase64(b))).toEqual(b);
    expect(fromB64Url(toB64Url(b))).toEqual(b);
  });
});

describe("sessions", () => {
  test("sealed tokens open, and refuse tampering or expiry", async () => {
    const t = await seal({ wallet: "abc" }, 60);
    expect((await unseal<{ wallet: string }>(t))?.wallet).toBe("abc");
    const [body = "", mac = ""] = t.split(".");
    const forged = toB64Url(new TextEncoder().encode(JSON.stringify({ wallet: "evil", exp: 9e9 })));
    expect(await unseal(`${forged}.${mac}`)).toBeNull();
    expect(await unseal(`${body}.${mac.slice(1)}`)).toBeNull();
    expect(await unseal(t, Date.now() + 61_000)).toBeNull();
    expect(await unseal(undefined)).toBeNull();
  });

  test("a wallet's signature over the SIWS message verifies; others don't", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const address = base58Encode(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
    const message = siwsMessage({ domain: "upncoming.xyz", uri: "https://upncoming.xyz", address, nonce: "n1", issuedAt: new Date() });
    expect(message).toContain(`${address}\n`);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, new TextEncoder().encode(message)));
    expect(await verifySignature(address, message, sig)).toBe(true);
    expect(await verifySignature(address, message.replace("n1", "n2"), sig)).toBe(false);
    expect(await verifySignature("11111111111111111111111111111111", message, sig)).toBe(false);
    expect(await verifySignature(address, message, sig.slice(1))).toBe(false);
  });
});

describe("swap", () => {
  const TAKER = "7R8gFcAKVz4Bh6Q2KsJjuPNfH7cG6m3ZKDDfSiaJYqEk";
  const swapIx = { programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", accounts: [{ pubkey: TAKER, isSigner: true, isWritable: true }], data: "AQID" };

  test("the fee is 5% of what the buyer pays, 40% of it to the fund, and nothing is lost", () => {
    expect(feeSplit(100_000_000)).toEqual({ swap: 95_000_000, ours: 3_000_000, fund: 2_000_000 });
    const odd = feeSplit(1_234_567);
    expect(odd.swap + odd.ours + odd.fund).toBe(1_234_567);
  });

  test("the transaction pays both fee wallets from the buyer, and execute only relays such swaps", () => {
    const tx = assemble({ parts: { swapInstruction: swapIx }, taker: TAKER, fee: { ours: 3, fund: 2 }, blockhash: "11111111111111111111111111111111", tables: [] });
    const msg = VersionedTransaction.deserialize(tx).message;
    const keys = msg.staticAccountKeys.map((k) => k.toBase58());
    expect(keys[0]).toBe(TAKER); // the buyer pays the network fee and signs
    const transfers = msg.compiledInstructions.filter((i) => keys[i.programIdIndex] === "11111111111111111111111111111111");
    const paid = transfers.map((i) => [keys[i.accountKeyIndexes[1]!], Number(Buffer.from(i.data).readBigUInt64LE(4))]);
    expect(paid).toEqual([[FEE_WALLET, 3], [FUND_WALLET, 2]]);
    expect(paysOurFees(tx)).toBe(true);
    const bare = assemble({ parts: { swapInstruction: swapIx }, taker: TAKER, fee: { ours: 0, fund: 0 }, blockhash: "11111111111111111111111111111111", tables: [] });
    expect(paysOurFees(bare)).toBe(false);
  });

  test("execute waits for confirmation and reports on-chain failure", async () => {
    const rpcFake = (status: unknown) =>
      (async (_u: string, init: RequestInit) => {
        const m = JSON.parse(String(init.body)).method;
        return Response.json({ result: m === "sendTransaction" ? "SIG" : { value: [status] } });
      }) as unknown as typeof fetch;
    expect(await execute("AQID", rpcFake({ confirmationStatus: "confirmed", err: null }), 0)).toEqual({ ok: true, signature: "SIG", error: null });
    expect((await execute("AQID", rpcFake({ confirmationStatus: "confirmed", err: { x: 1 } }), 0)).ok).toBe(false);
  });

  test("Jupiter errors surface as messages", async () => {
    const noRoute = (async () => Response.json({ errorMessage: "No route" }, { status: 400 })) as unknown as typeof fetch;
    expect(order({ mint: "M", lamports: 1_000_000, taker: TAKER }, noRoute)).rejects.toThrow("No route");
  });
});

describe("prices", () => {
  test("each token takes the price of its deepest pool; no price means absent, not 0", () => {
    const m = parsePairs([
      { baseToken: { address: "A", symbol: "AAA" }, priceUsd: "1", liquidity: { usd: 10 } },
      { baseToken: { address: "A", symbol: "AAA" }, priceUsd: "2", liquidity: { usd: 1000 } },
      { baseToken: { address: "B", symbol: "BBB" }, priceUsd: "0" },
    ]);
    expect(m.get("A")).toEqual({ usd: 2, symbol: "AAA" });
    expect(m.has("B")).toBe(false);
  });
});
