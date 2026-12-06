/**
 * Sign-In With Solana. The wallet signs a one-time message; we check the ed25519 signature and set
 * a session cookie. Sessions are stateless (HMAC-signed with SESSION_SECRET): an account is just a
 * wallet address, so nothing is stored server-side. No keys, passwords or emails.
 */
import { base58Decode, fromB64Url, toB64Url } from "@/lib/bytes";
import { isSolanaAddress } from "@/lib/solana";

export const SESSION_COOKIE = "unc_session";
export const CHALLENGE_COOKIE = "unc_siws";
export const SESSION_SECONDS = 30 * 86400;
export const CHALLENGE_SECONDS = 5 * 60;

const enc = new TextEncoder();

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  // Local dev only; production refuses to sign anything without a real secret.
  if (process.env.NODE_ENV !== "production") return "local-dev-session-secret-never-used-in-production";
  throw new Error("SESSION_SECRET is not set (32+ characters)");
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** payload + exp (unix seconds) → "body.mac" */
export async function seal(payload: Record<string, unknown>, seconds: number, now = Date.now()): Promise<string> {
  const body = toB64Url(enc.encode(JSON.stringify({ ...payload, exp: Math.floor(now / 1000) + seconds })));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(body)));
  return `${body}.${toB64Url(mac)}`;
}

/** Returns the payload if the MAC is ours and it hasn't expired, else null. */
export async function unseal<T extends Record<string, unknown>>(token: string | undefined, now = Date.now()): Promise<T | null> {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(), fromB64Url(mac) as BufferSource, enc.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64Url(body))) as T & { exp: number };
    return payload.exp > now / 1000 ? payload : null;
  } catch {
    return null;
  }
}

/** The SIWS message (same shape as Phantom's Sign In With Solana spec), so wallets can show it nicely. */
export function siwsMessage(o: { domain: string; uri: string; address: string; nonce: string; issuedAt: Date }): string {
  const expires = new Date(o.issuedAt.getTime() + CHALLENGE_SECONDS * 1000);
  return [
    `${o.domain} wants you to sign in with your Solana account:`,
    o.address,
    "",
    "Sign in to UpNComing. This only proves you own this wallet: it sends no transaction and costs nothing.",
    "",
    `URI: ${o.uri}`,
    "Version: 1",
    "Chain ID: mainnet",
    `Nonce: ${o.nonce}`,
    `Issued At: ${o.issuedAt.toISOString()}`,
    `Expiration Time: ${expires.toISOString()}`,
  ].join("\n");
}

export async function verifySignature(address: string, message: string, signature: Uint8Array): Promise<boolean> {
  if (!isSolanaAddress(address) || signature.length !== 64) return false;
  try {
    const pub = base58Decode(address);
    if (pub.length !== 32) return false;
    const key = await crypto.subtle.importKey("raw", pub as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature as BufferSource, enc.encode(message));
  } catch {
    return false;
  }
}

/** The signed-in wallet for this request, or null. Server components and route handlers only. */
export async function currentWallet(): Promise<string | null> {
  const { cookies } = await import("next/headers");
  const s = await unseal<{ wallet: string }>((await cookies()).get(SESSION_COOKIE)?.value);
  return s?.wallet ?? null;
}

export const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});
