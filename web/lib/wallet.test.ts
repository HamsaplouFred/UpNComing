import { describe, expect, test } from "bun:test";
import { seal, siwsMessage, unseal, verifySignature } from "./auth";
import { base58Decode, fromB64Url, fromBase64, toB64Url, toBase64 } from "./bytes";
import { parsePairs } from "./holdings";
import { execute, order } from "./jupiter";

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
  test("order asks Jupiter for SOL → token with our referral fee", async () => {
    let url = "";
    const fake = (async (u: string) => {
      url = u;
      return Response.json({ transaction: "AQID", requestId: "r1", inAmount: "100000000", outAmount: "5" });
    }) as unknown as typeof fetch;
    const o = await order({ mint: "MINT", lamports: 100_000_000, taker: "TAKER" }, fake);
    const q = new URL(url).searchParams;
    expect(q.get("inputMint")).toBe("So11111111111111111111111111111111111111112");
    expect(q.get("outputMint")).toBe("MINT");
    expect(q.get("taker")).toBe("TAKER");
    expect(q.get("amount")).toBe("100000000");
    if (process.env.NEXT_PUBLIC_JUP_REFERRAL_ACCOUNT) {
      expect(q.get("referralAccount")).toBe(process.env.NEXT_PUBLIC_JUP_REFERRAL_ACCOUNT);
      expect(q.get("referralFee")).toBe("100");
    }
    expect(o.requestId).toBe("r1");
  });
  test("Jupiter errors surface as messages", async () => {
    const noRoute = (async () => Response.json({ transaction: null, errorMessage: "No route" })) as unknown as typeof fetch;
    expect(order({ mint: "M", lamports: 1, taker: "T" }, noRoute)).rejects.toThrow("No route");
    const down = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
    expect(execute("AQID", "r1", down)).rejects.toThrow("Jupiter HTTP 500");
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
