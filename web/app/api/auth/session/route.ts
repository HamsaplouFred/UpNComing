import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  CHALLENGE_COOKIE,
  SESSION_COOKIE,
  SESSION_SECONDS,
  cookieOptions,
  currentWallet,
  seal,
  unseal,
  verifySignature,
} from "@/lib/auth";
import { fromBase64 } from "@/lib/bytes";

export const dynamic = "force-dynamic";

/** Who is signed in (null when nobody). */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ wallet: await currentWallet() }, { headers: { "cache-control": "no-store" } });
}

/** Step 2 of sign-in: check the wallet's signature over the challenge we issued, then start a session. */
export async function POST(request: Request): Promise<NextResponse> {
  const jar = await cookies();
  const challenge = await unseal<{ address: string; message: string }>(jar.get(CHALLENGE_COOKIE)?.value);
  jar.delete(CHALLENGE_COOKIE); // one try per challenge
  if (!challenge) return NextResponse.json({ error: "Sign-in expired. Try again." }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { signature?: unknown } | null;
  let signature: Uint8Array;
  try {
    signature = fromBase64(typeof body?.signature === "string" ? body.signature : "");
  } catch {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }
  if (!(await verifySignature(challenge.address, challenge.message, signature))) {
    return NextResponse.json({ error: "The signature doesn't match this wallet." }, { status: 401 });
  }
  jar.set(SESSION_COOKIE, await seal({ wallet: challenge.address }, SESSION_SECONDS), cookieOptions(SESSION_SECONDS));
  return NextResponse.json({ wallet: challenge.address });
}

export async function DELETE(): Promise<NextResponse> {
  (await cookies()).delete(SESSION_COOKIE);
  return NextResponse.json({ wallet: null });
}
