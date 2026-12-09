import { NextResponse } from "next/server";
import { execute, paysOurFees } from "@/lib/jupiter";

export const dynamic = "force-dynamic";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Send the wallet-signed swap through our RPC. Only relays transactions that pay our fee wallets. */
export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as { signedTransaction?: unknown } | null;
  const tx = typeof body?.signedTransaction === "string" ? body.signedTransaction : "";
  // A Solana transaction is at most 1232 bytes (~1644 base64 chars).
  if (!BASE64.test(tx) || tx.length > 2000) return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
  try {
    if (!paysOurFees(Buffer.from(tx, "base64"))) return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
  }
  try {
    const r = await execute(tx);
    return NextResponse.json({ ...r, outAmount: null }, { status: r.ok ? 200 : 422 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "The network didn't answer." }, { status: 502 });
  }
}
