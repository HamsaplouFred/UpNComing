import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { CHALLENGE_COOKIE, CHALLENGE_SECONDS, cookieOptions, seal, siwsMessage } from "@/lib/auth";
import { toB64Url } from "@/lib/bytes";
import { isSolanaAddress } from "@/lib/solana";

/** Step 1 of sign-in: we write the message, keep a signed copy in a short cookie, the wallet signs it. */
export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as { address?: unknown } | null;
  const address = typeof body?.address === "string" ? body.address : "";
  if (!isSolanaAddress(address)) return NextResponse.json({ error: "Not a Solana address" }, { status: 400 });
  const url = new URL(request.url);
  const message = siwsMessage({
    domain: url.host,
    uri: url.origin,
    address,
    nonce: toB64Url(crypto.getRandomValues(new Uint8Array(16))),
    issuedAt: new Date(),
  });
  (await cookies()).set(CHALLENGE_COOKIE, await seal({ address, message }, CHALLENGE_SECONDS), cookieOptions(CHALLENGE_SECONDS));
  return NextResponse.json({ message });
}
