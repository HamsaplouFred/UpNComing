import { describe, expect, test } from "bun:test";
import { seal, siwsMessage, unseal, verifySignature } from "./auth";
import { base58Decode, base58Encode, fromB64Url, fromBase64, toB64Url, toBase64 } from "./bytes";
import { jupPrices, parsePairs } from "./holdings";
import { VersionedTransaction } from "@solana/web3.js";
import { execute, feeAccount, order, paysOurFees } from "./jupiter";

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
  const FEE_ACCT = feeAccount().toBase58();
  const build = {
    outAmount: "5",
    swapInstruction: {
      programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
      accounts: [
        { pubkey: TAKER, isSigner: true, isWritable: true },
        { pubkey: FEE_ACCT, isSigner: false, isWritable: true },
      ],
      data: "AQID",
    },
    blockhashWithMetadata: { blockhash: Array(32).fill(1) },
  };
  // Jupiter answers `jupiter`; the RPC says the fee account exists or not and simulates fine.
  const fake = (jupiter: Response, feeAccountExists: boolean, urls: string[] = []) =>
    (async (u: string, init?: RequestInit) => {
      urls.push(u);
      if (u.includes("jup.ag")) return jupiter.clone();
      const m = JSON.parse(String(init?.body)).method;
      const result = m === "getAccountInfo" ? { value: feeAccountExists ? {} : null } : { value: { err: null, unitsConsumed: 100_000 } };
      return Response.json({ result });
    }) as unknown as typeof fetch;

  test("the fee goes to the fund's wrapped-SOL account inside Jupiter's swap, with no transfers of our own", async () => {
    expect(FEE_ACCT).toBe("8g3Lvdj8jeAewxk7oijRn6xLoK4jFbGLrzpY4Xa4Ab1a"); // our wallet's wSOL account
    const urls: string[] = [];
    const o = await order({ mint: "CARSsxWPkpQWvfyRBwfGMGvysJBHdHGfE46X5MNgmeta", lamports: 100_000_000, taker: TAKER }, fake(Response.json(build), true, urls));
    const q = new URL(urls.find((u) => u.includes("/build"))!).searchParams;
    expect([q.get("platformFeeBps"), q.get("feeAccount"), q.get("amount"), q.get("taker")]).toEqual(["500", FEE_ACCT, "100000000", TAKER]);
    const msg = VersionedTransaction.deserialize(Buffer.from(o.transaction, "base64")).message;
    const keys = msg.staticAccountKeys.map((k) => k.toBase58());
    expect(keys[0]).toBe(TAKER); // the buyer pays the network fee and signs
    expect(keys).not.toContain("11111111111111111111111111111111"); // no plain SOL transfers
    expect(paysOurFees(Buffer.from(o.transaction, "base64"))).toBe(true);
  });

  test("the first buy creates the fee account; later buys don't", async () => {
    const first = await order({ mint: "CARSsxWPkpQWvfyRBwfGMGvysJBHdHGfE46X5MNgmeta", lamports: 1e8, taker: TAKER }, fake(Response.json(build), false));
    const keys = VersionedTransaction.deserialize(Buffer.from(first.transaction, "base64")).message.staticAccountKeys.map((k) => k.toBase58());
    expect(keys).toContain("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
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
    const noRoute = fake(Response.json({ errorMessage: "No route" }, { status: 400 }), true);
    expect(order({ mint: "CARSsxWPkpQWvfyRBwfGMGvysJBHdHGfE46X5MNgmeta", lamports: 1_000_000, taker: TAKER }, noRoute)).rejects.toThrow("No route");
  });
});

describe("prices", () => {
  test("Jupiter fallback keeps only real prices", async () => {
    const fake = (async () => Response.json({ A: { usdPrice: 2 }, B: null, C: { usdPrice: 0 } })) as unknown as typeof fetch;
    expect([...(await jupPrices(["A", "B", "C"], fake))]).toEqual([["A", 2]]);
  });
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
